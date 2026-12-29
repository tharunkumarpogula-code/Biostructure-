import {
  OLLAMA_API_KEY,
  OLLAMA_BASE_URL,
  OLLAMA_MODEL,
  OLLAMA_REQUEST_TIMEOUT_MS,
  OLLAMA_THINK,
} from "./config";
import type { LlmChunk, LlmMessage, LlmToolCall } from "./llm-types";
import type { ModelInfo } from "./types";

export type OllamaCloudErrorKind =
  | "config"
  | "auth"
  | "model"
  | "usage"
  | "rate_limit"
  | "timeout"
  | "network"
  | "bad_response"
  | "server"
  | "request";

export class OllamaCloudError extends Error {
  readonly kind: OllamaCloudErrorKind;
  readonly status?: number;

  constructor(kind: OllamaCloudErrorKind, message: string, status?: number) {
    super(message);
    this.name = "OllamaCloudError";
    this.kind = kind;
    this.status = status;
  }
}

export interface NormalizedToolCall {
  name: string;
  arguments: Record<string, unknown>;
  argumentError?: string;
}

interface OllamaCloudErrorBody {
  error?: string | { message?: string };
}

interface OllamaShowResponse {
  capabilities?: string[];
  details?: { parameter_size?: string };
}

interface OllamaStreamChunk {
  error?: string | { message?: string };
  message?: {
    role?: string;
    content?: string;
    thinking?: string;
    tool_calls?: Array<{
      index?: number;
      function?: {
        name?: string;
        arguments?: Record<string, unknown> | string;
      };
    }>;
  };
  done?: boolean;
  done_reason?: string;
}

const MAX_RETRIES = 2;
const MAX_RETRY_DELAY_MS = 15000;
const HEALTH_TIMEOUT_MS = 10000;
const SHOW_TIMEOUT_MS = 15000;

const thinkingCache = new Map<string, boolean>();

function requireConfig() {
  const missing: string[] = [];
  if (!OLLAMA_API_KEY) missing.push("OLLAMA_API_KEY");
  if (!OLLAMA_MODEL) missing.push("OLLAMA_MODEL");
  if (missing.length > 0) {
    throw new OllamaCloudError(
      "config",
      `Ollama Cloud is not configured. Set ${missing.join(" and ")} on the server.`,
    );
  }
  try {
    const parsed = new URL(OLLAMA_BASE_URL);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new Error("unsupported protocol");
    }
  } catch {
    throw new OllamaCloudError(
      "config",
      "OLLAMA_BASE_URL is not a valid HTTP(S) URL. Use https://ollama.com/api.",
    );
  }
}

function endpoint(path: string) {
  return `${OLLAMA_BASE_URL}${path}`;
}

function requestHeaders(hasBody: boolean): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    Authorization: `Bearer ${OLLAMA_API_KEY}`,
  };
  if (hasBody) headers["Content-Type"] = "application/json";
  return headers;
}

function redactSecrets(value: string): string {
  let output = value;
  if (OLLAMA_API_KEY) {
    output = output.split(OLLAMA_API_KEY).join("[redacted]");
  }
  return output.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]");
}

function extractDetail(body: string): string {
  let detail = body.trim();
  try {
    const parsed = JSON.parse(body) as OllamaCloudErrorBody;
    const error = parsed.error;
    if (typeof error === "string") detail = error;
    else if (error && typeof error.message === "string") detail = error.message;
  } catch {
    /* keep the raw snippet */
  }
  return redactSecrets(detail).replace(/\s+/g, " ").trim().slice(0, 400);
}

function looksLikeUsageLimit(detail: string): boolean {
  return /(credit|balance|quota|usage limit|billing|subscription|payment required|add .*plan|ollama\.com\/plans)/i.test(
    detail,
  );
}

function looksLikeModelError(detail: string): boolean {
  return /(model .*(not found|not available|does not exist|unsupported|unknown)|unknown model|model_not_found|no such model)/i.test(
    detail,
  );
}

function classifyHttpError(status: number, body: string, model: string): OllamaCloudError {
  const detail = extractDetail(body);
  const lower = detail.toLowerCase();

  if (status === 401 || status === 403) {
    return new OllamaCloudError(
      "auth",
      "Ollama Cloud authentication failed. Check OLLAMA_API_KEY on the server.",
      status,
    );
  }
  if (status === 402) {
    return new OllamaCloudError(
      "usage",
      `Ollama Cloud cannot run inference for this account (HTTP 402). ${
        detail || "Add usage credits or switch to an active plan on Ollama Cloud, then try again."
      }`,
      status,
    );
  }
  if (status === 429) {
    if (looksLikeUsageLimit(detail)) {
      return new OllamaCloudError(
        "usage",
        `Ollama Cloud usage limit or quota reached (HTTP 429). ${
          detail || "Wait for the limit to reset or check your Ollama Cloud plan."
        }`,
        status,
      );
    }
    return new OllamaCloudError(
      "rate_limit",
      `Ollama Cloud rate limit reached (HTTP 429). Wait a moment and try again.`,
      status,
    );
  }
  if (status === 404 || (status >= 400 && status < 500 && looksLikeModelError(detail))) {
    return new OllamaCloudError(
      "model",
      `Ollama Cloud model "${model}" is unavailable. Check OLLAMA_MODEL and the models available to your account.`,
      status,
    );
  }
  if (status >= 500) {
    return new OllamaCloudError(
      "server",
      `Ollama Cloud is temporarily unavailable (HTTP ${status}). Try again shortly.`,
      status,
    );
  }
  if (looksLikeUsageLimit(detail)) {
    return new OllamaCloudError(
      "usage",
      `Ollama Cloud usage limit or insufficient balance. ${detail}`,
      status,
    );
  }
  if (lower.includes("tool") && lower.includes("support")) {
    return new OllamaCloudError(
      "model",
      `Ollama Cloud model "${model}" does not support the requested tool-calling workflow. Choose a tool-capable model with OLLAMA_MODEL.`,
      status,
    );
  }
  return new OllamaCloudError(
    "request",
    `Ollama Cloud rejected the request (HTTP ${status})${detail ? `: ${detail}` : "."}`,
    status,
  );
}

function classifyStreamError(message: string, model: string): OllamaCloudError {
  const detail = redactSecrets(message).replace(/\s+/g, " ").trim().slice(0, 400);
  const lower = detail.toLowerCase();
  if (looksLikeUsageLimit(detail)) {
    return new OllamaCloudError(
      "usage",
      `Ollama Cloud usage limit or insufficient balance. ${detail}`,
    );
  }
  if (looksLikeModelError(detail)) {
    return new OllamaCloudError(
      "model",
      `Ollama Cloud model "${model}" is unavailable. Check OLLAMA_MODEL and the models available to your account.`,
    );
  }
  if (lower.includes("rate") && lower.includes("limit")) {
    return new OllamaCloudError(
      "rate_limit",
      "Ollama Cloud rate limit reached. Wait a moment and try again.",
    );
  }
  if (lower.includes("unauthorized") || lower.includes("api key") || lower.includes("forbidden")) {
    return new OllamaCloudError(
      "auth",
      "Ollama Cloud authentication failed. Check OLLAMA_API_KEY on the server.",
    );
  }
  return new OllamaCloudError(
    "server",
    `Ollama Cloud stream failed${detail ? `: ${detail}` : "."}`,
  );
}

function logFailure(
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
) {
  const fields = [
    `op=${details.operation}`,
    details.model ? `model=${details.model}` : "",
    details.status !== undefined ? `status=${details.status}` : "",
    details.attempt !== undefined ? `attempt=${details.attempt}` : "",
    details.timeoutMs !== undefined ? `timeoutMs=${details.timeoutMs}` : "",
    details.kind ? `kind=${details.kind}` : "",
    details.detail ? `detail=${JSON.stringify(details.detail.slice(0, 200))}` : "",
  ].filter(Boolean);
  console.error(`[ollama-cloud] ${event} ${fields.join(" ")}`);
}

function safeHost(): string {
  try {
    return new URL(OLLAMA_BASE_URL).host;
  } catch {
    return "the configured endpoint";
  }
}

function abortError(signal?: AbortSignal): Error {
  if (signal?.reason instanceof Error) return signal.reason;
  return new DOMException("Aborted", "AbortError");
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError(signal));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError(signal));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

interface AttemptControl {
  signal: AbortSignal;
  timedOut: () => boolean;
  cleanup: () => void;
}

function createAttempt(externalSignal: AbortSignal | undefined, timeoutMs: number): AttemptControl {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort(externalSignal.reason);
    else externalSignal.addEventListener("abort", onExternalAbort, { once: true });
  }

  const timeoutSeconds = Math.max(1, Math.round(timeoutMs / 1000));
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(
      new DOMException(`Ollama Cloud request timed out after ${timeoutSeconds}s`, "TimeoutError"),
    );
  }, timeoutMs);

  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    },
  };
}

function retryDelay(attempt: number, retryAfter: string | null): number {
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(seconds * 1000, MAX_RETRY_DELAY_MS);
    }
    const date = Date.parse(retryAfter);
    if (Number.isFinite(date)) {
      return Math.min(Math.max(0, date - Date.now()), MAX_RETRY_DELAY_MS);
    }
  }
  return Math.min(1000 * 2 ** attempt, MAX_RETRY_DELAY_MS);
}

function shouldRetryStatus(status: number, body: string): boolean {
  if (status === 429) return !looksLikeUsageLimit(extractDetail(body));
  return status === 500 || status === 502 || status === 503 || status === 504;
}

function timeoutError(timeoutMs: number): OllamaCloudError {
  const seconds = Math.max(1, Math.round(timeoutMs / 1000));
  const wait = seconds === 1 ? "1 second" : `${seconds} seconds`;
  return new OllamaCloudError(
    "timeout",
    `Ollama Cloud did not respond within ${wait}. Try again or check the service status.`,
  );
}

function networkError(): OllamaCloudError {
  return new OllamaCloudError(
    "network",
    `Could not reach Ollama Cloud at ${safeHost()}. Check the network connection and OLLAMA_BASE_URL.`,
  );
}

async function requestJson<T>(options: {
  path: string;
  payload?: unknown;
  operation: string;
  model?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<T> {
  requireConfig();
  const model = options.model || OLLAMA_MODEL || "unset";
  const timeoutMs = options.timeoutMs ?? OLLAMA_REQUEST_TIMEOUT_MS;
  const hasBody = options.payload !== undefined;
  const body = hasBody ? JSON.stringify(options.payload) : undefined;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    if (options.signal?.aborted) throw abortError(options.signal);
    const attemptCtl = createAttempt(options.signal, timeoutMs);
    try {
      const response = await fetch(endpoint(options.path), {
        method: hasBody ? "POST" : "GET",
        headers: requestHeaders(hasBody),
        body,
        cache: "no-store",
        signal: attemptCtl.signal,
      });

      if (!response.ok) {
        const errorBody = await response.text().catch(() => "");
        const error = classifyHttpError(response.status, errorBody, model);
        if (attempt < MAX_RETRIES && shouldRetryStatus(response.status, errorBody)) {
          const delay = retryDelay(attempt, response.headers.get("retry-after"));
          logFailure("retrying", {
            operation: options.operation,
            model,
            status: response.status,
            attempt: attempt + 1,
            kind: error.kind,
            detail: extractDetail(errorBody),
          });
          attemptCtl.cleanup();
          await sleep(delay, options.signal);
          continue;
        }
        logFailure("request failed", {
          operation: options.operation,
          model,
          status: response.status,
          kind: error.kind,
          detail: extractDetail(errorBody),
        });
        throw error;
      }

      const text = await response.text();
      if (!text.trim()) {
        throw new OllamaCloudError(
          "bad_response",
          `Ollama Cloud returned an empty response for ${options.operation}.`,
        );
      }
      try {
        return JSON.parse(text) as T;
      } catch {
        throw new OllamaCloudError(
          "bad_response",
          `Ollama Cloud returned malformed JSON for ${options.operation}.`,
        );
      }
    } catch (error) {
      if (error instanceof OllamaCloudError) {
        if (error.kind === "bad_response") {
          logFailure("invalid response", {
            operation: options.operation,
            model,
            kind: error.kind,
            detail: error.message,
          });
        }
        throw error;
      }
      if (options.signal?.aborted) throw abortError(options.signal);
      if (attemptCtl.timedOut()) {
        logFailure("timeout", {
          operation: options.operation,
          model,
          timeoutMs,
          kind: "timeout",
        });
        throw timeoutError(timeoutMs);
      }
      if (attempt < MAX_RETRIES) {
        const delay = retryDelay(attempt, null);
        logFailure("network retry", {
          operation: options.operation,
          model,
          attempt: attempt + 1,
          kind: "network",
        });
        attemptCtl.cleanup();
        await sleep(delay, options.signal);
        continue;
      }
      logFailure("network failure", {
        operation: options.operation,
        model,
        kind: "network",
      });
      throw networkError();
    } finally {
      attemptCtl.cleanup();
    }
  }

  throw networkError();
}

function parseArguments(
  raw: Record<string, unknown> | string | undefined,
): { arguments: Record<string, unknown>; argumentError?: string } {
  if (raw === undefined || raw === null) return { arguments: {} };
  if (typeof raw === "string") {
    if (!raw.trim()) return { arguments: {} };
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return { arguments: parsed as Record<string, unknown> };
      }
      return { arguments: {}, argumentError: "Tool arguments were not a JSON object." };
    } catch {
      return { arguments: {}, argumentError: "Tool arguments were not valid JSON." };
    }
  }
  if (typeof raw === "object" && !Array.isArray(raw)) {
    return { arguments: raw };
  }
  return { arguments: {}, argumentError: "Tool arguments were not a JSON object." };
}

export function normalizeToolCalls(raw: LlmToolCall[] | undefined): NormalizedToolCall[] {
  if (!raw?.length) return [];
  return raw
    .map((call) => {
      const parsed = parseArguments(call.function?.arguments);
      return {
        name: call.function?.name?.trim() || "unknown",
        arguments: parsed.arguments,
        ...(parsed.argumentError ? { argumentError: parsed.argumentError } : {}),
      };
    })
    .filter((call) => call.name && call.name !== "unknown");
}

export async function supportsThinking(model: string): Promise<boolean> {
  if (!model) return false;
  const cached = thinkingCache.get(model);
  if (cached !== undefined) return cached;
  try {
    const info = await requestJson<OllamaShowResponse>({
      path: "/show",
      payload: { model },
      operation: "show",
      model,
      timeoutMs: Math.min(OLLAMA_REQUEST_TIMEOUT_MS, SHOW_TIMEOUT_MS),
    });
    const value = (info.capabilities ?? []).includes("thinking");
    thinkingCache.set(model, value);
    return value;
  } catch {
    return false;
  }
}

function parseStreamLine(line: string): OllamaStreamChunk {
  try {
    const parsed = JSON.parse(line) as unknown;
    if (!parsed || typeof parsed !== "object") {
      throw new Error("not an object");
    }
    return parsed as OllamaStreamChunk;
  } catch {
    throw new OllamaCloudError(
      "bad_response",
      "Ollama Cloud returned a malformed streaming response.",
    );
  }
}

/** Stream a native /api/chat completion from Ollama Cloud. */
export async function* streamChat(options: {
  model: string;
  messages: LlmMessage[];
  tools?: unknown[];
  signal?: AbortSignal;
}): AsyncGenerator<LlmChunk> {
  requireConfig();
  const model = options.model || OLLAMA_MODEL;
  if (!model) {
    throw new OllamaCloudError(
      "config",
      "No Ollama Cloud model is selected. Set OLLAMA_MODEL on the server.",
    );
  }

  const thinking = await supportsThinking(model);
  const body = JSON.stringify({
    model,
    messages: options.messages,
    ...(options.tools?.length ? { tools: options.tools } : {}),
    stream: true,
    ...(thinking ? { think: OLLAMA_THINK } : {}),
    options: { temperature: 0.15, top_p: 0.9 },
  });

  let response: Response | undefined;
  let attemptCtl: AttemptControl | undefined;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    if (options.signal?.aborted) throw abortError(options.signal);
    const control = createAttempt(options.signal, OLLAMA_REQUEST_TIMEOUT_MS);
    attemptCtl = control;
    try {
      response = await fetch(endpoint("/chat"), {
        method: "POST",
        headers: requestHeaders(true),
        body,
        cache: "no-store",
        signal: control.signal,
      });
    } catch {
      control.cleanup();
      attemptCtl = undefined;
      if (options.signal?.aborted) throw abortError(options.signal);
      if (control.timedOut()) {
        logFailure("timeout", { operation: "chat", model, timeoutMs: OLLAMA_REQUEST_TIMEOUT_MS, kind: "timeout" });
        throw timeoutError(OLLAMA_REQUEST_TIMEOUT_MS);
      }
      if (attempt < MAX_RETRIES) {
        const delay = retryDelay(attempt, null);
        logFailure("network retry", { operation: "chat", model, attempt: attempt + 1, kind: "network" });
        await sleep(delay, options.signal);
        continue;
      }
      logFailure("network failure", { operation: "chat", model, kind: "network" });
      throw networkError();
    }

    if (response.ok && response.body) break;

    if (response.ok && !response.body) {
      control.cleanup();
      throw new OllamaCloudError("bad_response", "Ollama Cloud returned an empty chat stream.");
    }

    const errorBody = await response.text().catch(() => "");
    const error = classifyHttpError(response.status, errorBody, model);
    control.cleanup();
    attemptCtl = undefined;
    if (attempt < MAX_RETRIES && shouldRetryStatus(response.status, errorBody)) {
      const delay = retryDelay(attempt, response.headers.get("retry-after"));
      logFailure("retrying", {
        operation: "chat",
        model,
        status: response.status,
        attempt: attempt + 1,
        kind: error.kind,
        detail: extractDetail(errorBody),
      });
      await sleep(delay, options.signal);
      continue;
    }
    logFailure("request failed", {
      operation: "chat",
      model,
      status: response.status,
      kind: error.kind,
      detail: extractDetail(errorBody),
    });
    throw error;
  }

  if (!response?.body || !attemptCtl) {
    throw networkError();
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const pendingCalls = new Map<
    number,
    { name: string; argumentsText: string; sawObjectArgs: boolean }
  >();
  let buffer = "";
  let streamEnded = false;

  const handleChunk = (chunk: OllamaStreamChunk): LlmChunk[] => {
    const outputs: LlmChunk[] = [];
    if (chunk.error) {
      const message =
        typeof chunk.error === "string" ? chunk.error : chunk.error.message ?? "Ollama Cloud error";
      throw classifyStreamError(message, model);
    }

    const message = chunk.message;
    if (message?.content) {
      outputs.push({ message: { content: message.content } });
    }
    if (message?.thinking) {
      outputs.push({ message: { thinking: message.thinking } });
    }

    const calls = message?.tool_calls;
    if (calls?.length) {
      calls.forEach((call, callIndex) => {
        const index = typeof call.index === "number" ? call.index : callIndex;
        const previous = pendingCalls.get(index) ?? {
          name: "",
          argumentsText: "",
          sawObjectArgs: false,
        };
        const name = call.function?.name ?? "";
        if (name) previous.name = name;

        const rawArgs = call.function?.arguments;
        if (rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)) {
          previous.argumentsText = JSON.stringify(rawArgs);
          previous.sawObjectArgs = true;
        } else if (typeof rawArgs === "string" && rawArgs) {
          if (previous.sawObjectArgs) {
            previous.argumentsText = rawArgs;
            previous.sawObjectArgs = false;
          } else if (
            previous.argumentsText &&
            rawArgs.startsWith(previous.argumentsText)
          ) {
            previous.argumentsText = rawArgs;
          } else {
            previous.argumentsText += rawArgs;
          }
        }
        pendingCalls.set(index, previous);
      });
    }

    if (chunk.done) streamEnded = true;
    return outputs;
  };

  try {
    while (!streamEnded) {
      let read: ReadableStreamReadResult<Uint8Array>;
      try {
        read = await reader.read();
      } catch {
        if (options.signal?.aborted) throw abortError(options.signal);
        if (attemptCtl.timedOut()) {
          logFailure("timeout", {
            operation: "chat",
            model,
            timeoutMs: OLLAMA_REQUEST_TIMEOUT_MS,
            kind: "timeout",
          });
          throw timeoutError(OLLAMA_REQUEST_TIMEOUT_MS);
        }
        throw new OllamaCloudError(
          "network",
          "The Ollama Cloud response stream was interrupted. Try again.",
        );
      }

      if (read.done) break;
      buffer += decoder.decode(read.value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const chunk = parseStreamLine(trimmed);
        for (const output of handleChunk(chunk)) {
          yield output;
        }
        if (streamEnded) break;
      }
    }

    if (!streamEnded && buffer.trim()) {
      const chunk = parseStreamLine(buffer.trim());
      for (const output of handleChunk(chunk)) {
        yield output;
      }
    }

    if (!streamEnded) {
      throw new OllamaCloudError(
        "network",
        "The Ollama Cloud response stream ended unexpectedly. Try again.",
      );
    }
  } catch (error) {
    if (error instanceof OllamaCloudError) {
      logFailure("stream failure", {
        operation: "chat",
        model,
        kind: error.kind,
        detail: error.message,
      });
    }
    throw error;
  } finally {
    attemptCtl.cleanup();
    try {
      await reader.cancel();
    } catch {
      /* stream already closed */
    }
  }

  if (pendingCalls.size > 0) {
    const toolCalls = Array.from(pendingCalls.entries())
      .sort(([a], [b]) => a - b)
      .map(([, call]) => ({
        function: {
          name: call.name || "unknown",
          arguments: call.argumentsText || "{}",
        },
      }));
    yield { message: { role: "assistant", tool_calls: toolCalls }, done: true };
  } else {
    yield { done: true };
  }
}

async function showModel(model: string, timeoutMs = SHOW_TIMEOUT_MS): Promise<OllamaShowResponse> {
  return requestJson<OllamaShowResponse>({
    path: "/show",
    payload: { model },
    operation: "show",
    model,
    timeoutMs: Math.min(OLLAMA_REQUEST_TIMEOUT_MS, timeoutMs),
  });
}

/**
 * /show and /tags are public metadata endpoints, so they cannot tell us whether
 * OLLAMA_API_KEY is valid. /usage is authenticated and read-only (no tokens
 * consumed), which makes it suitable for health and model-list validation.
 */
async function verifyApiKey(timeoutMs = HEALTH_TIMEOUT_MS): Promise<void> {
  await requestJson<unknown>({
    path: "/usage",
    operation: "usage",
    timeoutMs: Math.min(OLLAMA_REQUEST_TIMEOUT_MS, timeoutMs),
  });
}

/**
 * The model picker intentionally exposes the server-configured cloud model.
 * Changing OLLAMA_MODEL and redeploying/restarting is the supported way to
 * switch models, so we do not fan out capability probes to every cloud model.
 */
export async function listModels(): Promise<{ models: ModelInfo[]; defaultModel: string }> {
  requireConfig();
  await verifyApiKey();
  const info = await showModel(OLLAMA_MODEL);
  const capabilities = info.capabilities ?? [];
  return {
    models: [
      {
        name: OLLAMA_MODEL,
        parameterSize: info.details?.parameter_size,
        supportsTools: capabilities.includes("tools"),
      },
    ],
    defaultModel: OLLAMA_MODEL,
  };
}

export async function checkOllamaCloud(): Promise<{
  ok: boolean;
  model: string;
  detail: string;
}> {
  if (!OLLAMA_API_KEY) {
    return { ok: false, model: OLLAMA_MODEL || "unset", detail: "OLLAMA_API_KEY is not set" };
  }
  if (!OLLAMA_MODEL) {
    return { ok: false, model: "unset", detail: "OLLAMA_MODEL is not set" };
  }
  try {
    await verifyApiKey();
    const info = await showModel(OLLAMA_MODEL, HEALTH_TIMEOUT_MS);
    const capabilities = info.capabilities ?? [];
    if (!capabilities.includes("tools")) {
      return {
        ok: false,
        model: OLLAMA_MODEL,
        detail: `${OLLAMA_MODEL} · tool calling not advertised`,
      };
    }
    return { ok: true, model: OLLAMA_MODEL, detail: OLLAMA_MODEL };
  } catch (error) {
    return {
      ok: false,
      model: OLLAMA_MODEL,
      detail: error instanceof Error ? error.message : "unreachable",
    };
  }
}
