import type { GatewayProviderId } from "../config";
import type { LlmChunk, LlmMessage, LlmUsage } from "../llm-types";
import { AiGatewayError, isAbortError } from "./errors";
import {
  abortError,
  createAttempt,
  extractErrorDetail,
  redactSecrets,
  retryDelay,
  safeHost,
  sleep,
} from "./http";
import type { AttemptControl } from "./http";

/**
 * Configuration for a provider that speaks the OpenAI Chat Completions API
 * (NVIDIA NIM, Hugging Face router, Gemini OpenAI-compatibility, legacy LLM_*).
 */
export interface OpenAiCompatibleConfig {
  id: GatewayProviderId;
  label: string;
  keyEnv: string;
  modelEnv: string;
  apiKey: string;
  model: string;
  baseUrl: string;
  baseUrlEnv: string;
  timeoutMs: number;
  maxRetries: number;
  extraHeaders?: Record<string, string>;
}

interface OpenAiErrorBody {
  error?: { message?: string; type?: string; code?: string } | string;
  message?: string;
  detail?: string;
}

interface OpenAiStreamChunk {
  choices?: Array<{
    delta?: {
      content?: string | null;
      reasoning_content?: string | null;
      reasoning?: string | null;
      tool_calls?: Array<{
        index?: number;
        id?: string;
        type?: string;
        function?: { name?: string; arguments?: string };
      }>;
    };
    finish_reason?: string | null;
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  } | null;
  error?: { message?: string } | string;
}

interface PendingToolCall {
  name: string;
  arguments: string;
}

interface StreamState {
  sawDone: boolean;
  sawFinish: boolean;
  sawContent: boolean;
  sawThinking: boolean;
  sawToolCalls: boolean;
  usage?: LlmUsage;
  toolCalls: Map<number, PendingToolCall>;
}

export function requireProviderConfig(config: OpenAiCompatibleConfig): void {
  if (!config.apiKey) {
    throw new AiGatewayError(
      "config",
      `${config.keyEnv} is not set on the server.`,
      { provider: config.id },
    );
  }
  if (!config.model) {
    throw new AiGatewayError(
      "config",
      `${config.modelEnv} is not set on the server.`,
      { provider: config.id },
    );
  }
  try {
    const parsed = new URL(config.baseUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new Error("unsupported protocol");
    }
  } catch {
    throw new AiGatewayError(
      "config",
      `${config.baseUrlEnv} is not a valid HTTP(S) URL.`,
      { provider: config.id },
    );
  }
}

export function providerRequestHeaders(
  config: OpenAiCompatibleConfig,
  hasBody: boolean,
): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    Authorization: `Bearer ${config.apiKey}`,
  };
  if (hasBody) headers["Content-Type"] = "application/json";
  return { ...headers, ...(config.extraHeaders ?? {}) };
}

function logFailure(
  config: OpenAiCompatibleConfig,
  event: string,
  details: {
    operation: string;
    model?: string;
    status?: number;
    attempt?: number;
    timeoutMs?: number;
    kind?: string;
    detail?: string;
  },
): void {
  const fields = [
    `provider=${config.id}`,
    `op=${details.operation}`,
    details.model ? `model=${details.model}` : "",
    details.status !== undefined ? `status=${details.status}` : "",
    details.attempt !== undefined ? `attempt=${details.attempt}` : "",
    details.timeoutMs !== undefined ? `timeoutMs=${details.timeoutMs}` : "",
    details.kind ? `kind=${details.kind}` : "",
    details.detail
      ? `detail=${JSON.stringify(redactSecrets(details.detail, [config.apiKey]).slice(0, 200))}`
      : "",
  ].filter(Boolean);
  console.error(`[ai-provider] ${event} ${fields.join(" ")}`);
}

function looksLikeUsageLimit(detail: string): boolean {
  return /(credit|balance|quota|usage limit|billing|subscription|payment required|insufficient|exceeded.*(?:limit|quota)|add .*plan)/i.test(
    detail,
  );
}

function looksLikeModelError(detail: string): boolean {
  return /(model .*(not found|not available|does not exist|unsupported|unknown|not supported)|unknown model|model_not_found|no such model|invalid model)/i.test(
    detail,
  );
}

function looksLikeAuthError(status: number, detail: string): boolean {
  if (status === 401 || status === 403) return true;
  return /(invalid api key|api key not valid|api_key_invalid|incorrect api key|invalid credentials|authentication failed|unauthorized)/i.test(
    detail,
  );
}

function classifyHttpError(
  config: OpenAiCompatibleConfig,
  status: number,
  body: string,
  model: string,
): AiGatewayError {
  const detail = extractErrorDetail(body, [config.apiKey]);
  const lower = detail.toLowerCase();
  const options = { status, provider: config.id };

  if (looksLikeAuthError(status, detail)) {
    return new AiGatewayError(
      "auth",
      `${config.label} authentication failed. Check ${config.keyEnv} on the server.`,
      options,
    );
  }
  if (status === 402) {
    return new AiGatewayError(
      "usage",
      `${config.label} cannot run inference for this account (HTTP 402). ${
        detail || "Add credits or switch to an active plan for this provider, then try again."
      }`,
      options,
    );
  }
  if (status === 429) {
    if (looksLikeUsageLimit(detail)) {
      return new AiGatewayError(
        "usage",
        `${config.label} usage limit or quota reached (HTTP 429). ${
          detail || "Wait for the limit to reset or check your provider plan."
        }`,
        options,
      );
    }
    return new AiGatewayError(
      "rate_limit",
      `${config.label} rate limit reached (HTTP 429). Wait a moment and try again.`,
      options,
    );
  }
  if (status === 404 || looksLikeModelError(detail)) {
    return new AiGatewayError(
      "model",
      `${config.label} model "${model}" is unavailable. Check ${config.modelEnv} and the models available to your account.`,
      options,
    );
  }
  if (status >= 500) {
    return new AiGatewayError(
      "server",
      `${config.label} is temporarily unavailable (HTTP ${status}). Try again shortly.`,
      options,
    );
  }
  if (looksLikeUsageLimit(detail)) {
    return new AiGatewayError(
      "usage",
      `${config.label} usage limit or insufficient balance. ${detail}`,
      options,
    );
  }
  if (lower.includes("tool") && (lower.includes("support") || lower.includes("not support"))) {
    return new AiGatewayError(
      "model",
      `${config.label} model "${model}" does not support the requested tool-calling workflow. Choose a tool-capable model for ${config.modelEnv}.`,
      options,
    );
  }
  return new AiGatewayError(
    "request",
    `${config.label} rejected the request (HTTP ${status})${detail ? `: ${detail}` : "."}`,
    options,
  );
}

function classifyStreamError(
  config: OpenAiCompatibleConfig,
  message: string,
  model: string,
): AiGatewayError {
  const detail = redactSecrets(message, [config.apiKey]).replace(/\s+/g, " ").trim().slice(0, 400);
  const lower = detail.toLowerCase();
  const options = { provider: config.id };

  if (looksLikeUsageLimit(detail)) {
    return new AiGatewayError("usage", `${config.label} usage limit or insufficient balance. ${detail}`, options);
  }
  if (looksLikeModelError(detail)) {
    return new AiGatewayError(
      "model",
      `${config.label} model "${model}" is unavailable. Check ${config.modelEnv} and the models available to your account.`,
      options,
    );
  }
  if (lower.includes("rate") && lower.includes("limit")) {
    return new AiGatewayError("rate_limit", `${config.label} rate limit reached. Wait a moment and try again.`, options);
  }
  if (lower.includes("unauthorized") || lower.includes("api key") || lower.includes("forbidden")) {
    return new AiGatewayError(
      "auth",
      `${config.label} authentication failed. Check ${config.keyEnv} on the server.`,
      options,
    );
  }
  if (lower.includes("tool") && lower.includes("support")) {
    return new AiGatewayError(
      "model",
      `${config.label} model "${model}" does not support the requested tool-calling workflow. Choose a tool-capable model for ${config.modelEnv}.`,
      options,
    );
  }
  return new AiGatewayError(
    "server",
    `${config.label} stream failed${detail ? `: ${detail}` : "."}`,
    options,
  );
}

function shouldRetryStatus(status: number, body: string, config: OpenAiCompatibleConfig): boolean {
  if (status === 429) return !looksLikeUsageLimit(extractErrorDetail(body, [config.apiKey]));
  return status === 408 || status === 425 || (status >= 500 && status <= 599);
}

function timeoutError(config: OpenAiCompatibleConfig, timeoutMs: number): AiGatewayError {
  const seconds = Math.max(1, Math.round(timeoutMs / 1000));
  const wait = seconds === 1 ? "1 second" : `${seconds} seconds`;
  return new AiGatewayError(
    "timeout",
    `${config.label} did not respond within ${wait}. Try again or check the service status.`,
    { provider: config.id },
  );
}

function networkError(config: OpenAiCompatibleConfig): AiGatewayError {
  return new AiGatewayError(
    "network",
    `Could not reach ${config.label} at ${safeHost(config.baseUrl)}. Check the network connection and ${config.baseUrlEnv}.`,
    { provider: config.id },
  );
}

/**
 * OpenAI-style assistant messages need a tool_call_id on every tool result.
 * The agent stores tool calls without ids (the native Ollama Cloud protocol
 * does not require them), so assign stable ids for this compatibility path.
 */
function toOpenAiMessages(messages: LlmMessage[]): Record<string, unknown>[] {
  const output: Record<string, unknown>[] = [];
  let pendingToolIds: string[] = [];

  messages.forEach((message, messageIndex) => {
    if (message.role === "assistant" && message.tool_calls?.length) {
      pendingToolIds = message.tool_calls.map(
        (_call, toolIndex) => `call_${messageIndex}_${toolIndex}`,
      );
      output.push({
        role: "assistant",
        content: message.content || null,
        tool_calls: message.tool_calls.map((call, toolIndex) => ({
          id: pendingToolIds[toolIndex],
          type: "function",
          function: {
            name: call.function.name,
            arguments:
              typeof call.function.arguments === "string"
                ? call.function.arguments
                : JSON.stringify(call.function.arguments),
          },
        })),
      });
      return;
    }

    if (message.role === "tool") {
      output.push({
        role: "tool",
        tool_call_id: pendingToolIds.shift() ?? "call_unknown",
        content: message.content,
      });
      return;
    }

    output.push({ role: message.role, content: message.content });
  });

  return output;
}

function normalizeUsage(raw: OpenAiStreamChunk["usage"]): LlmUsage | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const prompt = typeof raw.prompt_tokens === "number" ? raw.prompt_tokens : undefined;
  const completion = typeof raw.completion_tokens === "number" ? raw.completion_tokens : undefined;
  const total = typeof raw.total_tokens === "number" ? raw.total_tokens : undefined;
  if (prompt === undefined && completion === undefined && total === undefined) return undefined;
  return {
    ...(prompt !== undefined ? { promptTokens: prompt } : {}),
    ...(completion !== undefined ? { completionTokens: completion } : {}),
    ...(total !== undefined ? { totalTokens: total } : {}),
  };
}

function mergeName(previous: string, next: string): string {
  if (!next) return previous;
  if (!previous || next === previous) return next;
  if (next.startsWith(previous)) return next;
  return previous + next;
}

function mergeArguments(previous: string, next: string): string {
  if (!next) return previous;
  if (!previous || next === previous) return next;
  if (next.startsWith(previous)) return next;
  return previous + next;
}

function handleDataLine(
  config: OpenAiCompatibleConfig,
  model: string,
  data: string,
  state: StreamState,
): LlmChunk[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    throw new AiGatewayError(
      "bad_response",
      `${config.label} returned a malformed streaming response.`,
      { provider: config.id },
    );
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new AiGatewayError(
      "bad_response",
      `${config.label} returned a malformed streaming response.`,
      { provider: config.id },
    );
  }

  const chunk = parsed as OpenAiStreamChunk;
  if (chunk.error) {
    const message =
      typeof chunk.error === "string" ? chunk.error : chunk.error.message ?? `${config.label} error`;
    throw classifyStreamError(config, message, model);
  }

  const usage = normalizeUsage(chunk.usage);
  if (usage) state.usage = usage;

  const outputs: LlmChunk[] = [];
  const choice = chunk.choices?.[0];
  const delta = choice?.delta;
  if (delta) {
    if (typeof delta.content === "string" && delta.content) {
      state.sawContent = true;
      outputs.push({ message: { content: delta.content } });
    }
    const reasoning =
      typeof delta.reasoning_content === "string"
        ? delta.reasoning_content
        : typeof delta.reasoning === "string"
          ? delta.reasoning
          : "";
    if (reasoning) {
      state.sawThinking = true;
      outputs.push({ message: { thinking: reasoning } });
    }
    for (const call of delta.tool_calls ?? []) {
      const index = typeof call.index === "number" ? call.index : 0;
      const previous = state.toolCalls.get(index) ?? { name: "", arguments: "" };
      state.sawToolCalls = true;
      previous.name = mergeName(previous.name, call.function?.name ?? "");
      previous.arguments = mergeArguments(previous.arguments, call.function?.arguments ?? "");
      state.toolCalls.set(index, previous);
    }
  }

  if (choice?.finish_reason) {
    if (choice.finish_reason === "error") {
      throw new AiGatewayError(
        "bad_response",
        `${config.label} stopped the response with an error.`,
        { provider: config.id },
      );
    }
    state.sawFinish = true;
  }
  return outputs;
}

/** Stream a chat completion from any configured OpenAI-compatible provider. */
export async function* streamOpenAiCompatible(
  config: OpenAiCompatibleConfig,
  options: {
    model?: string;
    messages: LlmMessage[];
    tools?: unknown[];
    signal?: AbortSignal;
  },
): AsyncGenerator<LlmChunk> {
  requireProviderConfig(config);
  const model = (options.model || config.model).trim();
  if (!model) {
    throw new AiGatewayError(
      "config",
      `${config.modelEnv} is not set on the server.`,
      { provider: config.id },
    );
  }

  const payload: Record<string, unknown> = {
    model,
    messages: toOpenAiMessages(options.messages),
    stream: true,
    temperature: 0.15,
    top_p: 0.9,
    max_tokens: 1536,
    ...(/gpt-oss/i.test(model) ? { reasoning_effort: "low" } : {}),
  };
  if (options.tools?.length) {
    payload.tools = options.tools;
    payload.tool_choice = "auto";
  }
  const body = JSON.stringify(payload);

  let response: Response | undefined;
  let attemptCtl: AttemptControl | undefined;

  for (let attempt = 0; attempt <= config.maxRetries; attempt += 1) {
    if (options.signal?.aborted) throw abortError(options.signal);
    const control = createAttempt(options.signal, config.timeoutMs, config.label);
    attemptCtl = control;

    try {
      response = await fetch(`${config.baseUrl}/chat/completions`, {
        method: "POST",
        headers: providerRequestHeaders(config, true),
        body,
        cache: "no-store",
        signal: control.signal,
      });
    } catch {
      control.cleanup();
      attemptCtl = undefined;
      if (options.signal?.aborted) throw abortError(options.signal);
      if (control.timedOut()) {
        logFailure(config, "timeout", {
          operation: "chat",
          model,
          timeoutMs: config.timeoutMs,
          kind: "timeout",
        });
        throw timeoutError(config, config.timeoutMs);
      }
      if (attempt < config.maxRetries) {
        logFailure(config, "network retry", {
          operation: "chat",
          model,
          attempt: attempt + 1,
          kind: "network",
        });
        await sleep(retryDelay(attempt, null), options.signal);
        continue;
      }
      logFailure(config, "network failure", { operation: "chat", model, kind: "network" });
      throw networkError(config);
    }

    if (response.ok && response.body) break;
    if (response.ok && !response.body) {
      control.cleanup();
      throw new AiGatewayError("bad_response", `${config.label} returned an empty chat stream.`, {
        provider: config.id,
      });
    }

    const errorBody = await response.text().catch(() => "");
    const error = classifyHttpError(config, response.status, errorBody, model);
    control.cleanup();
    attemptCtl = undefined;

    if (attempt < config.maxRetries && shouldRetryStatus(response.status, errorBody, config)) {
      const delay = retryDelay(attempt, response.headers.get("retry-after"));
      logFailure(config, "retrying", {
        operation: "chat",
        model,
        status: response.status,
        attempt: attempt + 1,
        kind: error.kind,
        detail: extractErrorDetail(errorBody, [config.apiKey]),
      });
      await sleep(delay, options.signal);
      continue;
    }
    logFailure(config, "request failed", {
      operation: "chat",
      model,
      status: response.status,
      kind: error.kind,
      detail: extractErrorDetail(errorBody, [config.apiKey]),
    });
    throw error;
  }

  if (!response?.body || !attemptCtl) throw networkError(config);

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let terminated = false;
  const state: StreamState = {
    sawDone: false,
    sawFinish: false,
    sawContent: false,
    sawThinking: false,
    sawToolCalls: false,
    toolCalls: new Map(),
  };

  try {
    while (!terminated) {
      let read: ReadableStreamReadResult<Uint8Array>;
      try {
        read = await reader.read();
      } catch {
        if (options.signal?.aborted) throw abortError(options.signal);
        if (attemptCtl.timedOut()) {
          logFailure(config, "timeout", {
            operation: "chat",
            model,
            timeoutMs: config.timeoutMs,
            kind: "timeout",
          });
          throw timeoutError(config, config.timeoutMs);
        }
        throw new AiGatewayError(
          "network",
          `${config.label} response stream was interrupted. Try again.`,
          { provider: config.id },
        );
      }

      if (read.done) {
        buffer += decoder.decode();
        const tail = buffer.trim();
        buffer = "";
        if (tail) {
          for (const line of tail.split(/\r?\n/)) {
            const trimmed = line.trim();
            if (!trimmed.startsWith("data:")) continue;
            const data = trimmed.slice(5).trim();
            if (!data) continue;
            if (data === "[DONE]") {
              state.sawDone = true;
              break;
            }
            for (const output of handleDataLine(config, model, data, state)) yield output;
            if (state.sawFinish) break;
          }
        }
        break;
      }

      buffer += decoder.decode(read.value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith("data:")) continue;
        const data = trimmed.slice(5).trim();
        if (!data) continue;
        if (data === "[DONE]") {
          state.sawDone = true;
          terminated = true;
          break;
        }
        for (const output of handleDataLine(config, model, data, state)) yield output;
        if (state.sawFinish) {
          terminated = true;
          break;
        }
      }
    }

    if (!state.sawDone && !state.sawFinish) {
      throw new AiGatewayError(
        "network",
        `${config.label} response stream ended unexpectedly. Try again.`,
        { provider: config.id },
      );
    }

    if (!state.sawContent && !state.sawThinking && !state.sawToolCalls) {
      throw new AiGatewayError("bad_response", `${config.label} returned an empty response.`, {
        provider: config.id,
      });
    }

    if (state.sawToolCalls) {
      const toolCalls = Array.from(state.toolCalls.entries())
        .sort(([a], [b]) => a - b)
        .map(([, call]) => ({
          function: {
            name: call.name || "unknown",
            arguments: call.arguments || "{}",
          },
        }));
      yield {
        message: { role: "assistant", tool_calls: toolCalls },
        done: true,
        ...(state.usage ? { usage: state.usage } : {}),
      };
    } else {
      yield { done: true, ...(state.usage ? { usage: state.usage } : {}) };
    }
  } catch (error) {
    if (options.signal?.aborted) throw abortError(options.signal);
    if (error instanceof AiGatewayError) {
      if (!isAbortError(error)) {
        logFailure(config, "stream failure", {
          operation: "chat",
          model,
          kind: error.kind,
          detail: error.message,
        });
      }
      throw error;
    }
    if (attemptCtl.timedOut()) {
      logFailure(config, "timeout", {
        operation: "chat",
        model,
        timeoutMs: config.timeoutMs,
        kind: "timeout",
      });
      throw timeoutError(config, config.timeoutMs);
    }
    logFailure(config, "stream failure", {
      operation: "chat",
      model,
      kind: "network",
      detail: error instanceof Error ? error.message : String(error),
    });
    throw new AiGatewayError(
      "network",
      `${config.label} response stream was interrupted. Try again.`,
      { provider: config.id },
    );
  } finally {
    attemptCtl.cleanup();
    try {
      await reader.cancel();
    } catch {
      /* stream already closed */
    }
  }
}

export type { OpenAiErrorBody };
