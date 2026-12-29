import {
  LLM_API_KEY,
  LLM_APP_TITLE,
  LLM_BASE_URL,
  LLM_HTTP_REFERER,
  LLM_MODEL,
} from "./config";
import type { LlmChunk, LlmMessage } from "./llm-types";
import type { ModelInfo } from "./types";

interface OpenAIErrorBody {
  error?: { message?: string; type?: string; code?: string } | string;
}

interface OpenAIStreamChunk {
  choices?: Array<{
    delta?: {
      content?: string | null;
      reasoning_content?: string | null;
      tool_calls?: Array<{
        index?: number;
        id?: string;
        type?: string;
        function?: { name?: string; arguments?: string };
      }>;
    };
    finish_reason?: string | null;
  }>;
  error?: { message?: string } | string;
}

function requireConfig() {
  if (!LLM_BASE_URL) throw new Error("LLM_BASE_URL is not set on the server");
  if (!LLM_API_KEY) throw new Error("LLM_API_KEY is not set on the server");
  if (!LLM_MODEL) throw new Error("LLM_MODEL is not set on the server");
  if (LLM_BASE_URL.includes("openrouter.ai") && !LLM_API_KEY.startsWith("sk-or-")) {
    throw new Error(
      "LLM_API_KEY is not an OpenRouter key. OpenRouter keys start with sk-or-; Groq keys start with gsk_ and Gemini keys start with AIza.",
    );
  }
}

export function requestHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${LLM_API_KEY}`,
  };
  // OpenRouter uses these for app attribution and routing analytics.
  if (LLM_BASE_URL.includes("openrouter.ai")) {
    headers["HTTP-Referer"] = LLM_HTTP_REFERER;
    headers["X-Title"] = LLM_APP_TITLE;
  }
  return headers;
}

function errorMessage(status: number, body: string) {
  let detail = body.slice(0, 500).replace(/\s+/g, " ").trim();
  try {
    const parsed = JSON.parse(body) as OpenAIErrorBody;
    if (typeof parsed.error === "string") detail = parsed.error;
    else if (parsed.error?.message) detail = parsed.error.message;
  } catch {
    /* keep the raw snippet */
  }
  return `LLM returned ${status}${detail ? ` — ${detail}` : ""}`;
}

const MAX_RATE_LIMIT_RETRIES = 3;
const MAX_RETRY_DELAY_MS = 30000;

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Free cloud tiers (notably Groq's 8K TPM) can reject an agent round with 429.
 * Wait for the provider's retry-after window and try again instead of losing
 * the whole turn. The chat route keeps the SSE connection alive with
 * heartbeats while this waits.
 */
async function fetchChatCompletion(body: string, signal?: AbortSignal): Promise<Response> {
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetch(`${LLM_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: requestHeaders(),
      body,
      signal,
    });

    if (response.status !== 429) return response;

    const detail = await response.text().catch(() => "");
    if (attempt >= MAX_RATE_LIMIT_RETRIES) {
      throw new Error(
        `${errorMessage(429, detail)} — rate limit reached. Wait about a minute and try again, or use a provider with a larger free-tier token budget.`,
      );
    }

    const retryAfter = Number(response.headers.get("retry-after"));
    const delayMs =
      Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.min(retryAfter * 1000, MAX_RETRY_DELAY_MS)
        : Math.min(5000 * 2 ** attempt, MAX_RETRY_DELAY_MS);

    await sleep(delayMs, signal);
  }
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

export async function* streamChat(options: {
  model: string;
  messages: LlmMessage[];
  tools?: unknown[];
  signal?: AbortSignal;
}): AsyncGenerator<LlmChunk> {
  requireConfig();
  const model = options.model || LLM_MODEL;

  const response = await fetchChatCompletion(
    JSON.stringify({
      model,
      messages: toOpenAiMessages(options.messages),
      tools: options.tools?.length ? options.tools : undefined,
      tool_choice: options.tools?.length ? "auto" : undefined,
      stream: true,
      temperature: 0.15,
      top_p: 0.9,
      max_tokens: 1024,
      // GPT-OSS models can spend a lot of tokens on hidden reasoning.
      // Low effort keeps the free/cheap tiers usable for tool calling.
      ...(/gpt-oss/i.test(model) ? { reasoning_effort: "low" } : {}),
    }),
    options.signal,
  );

  if (!response.ok || !response.body) {
    const detail = await response.text().catch(() => "");
    throw new Error(errorMessage(response.status, detail));
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finished = false;
  const toolCalls = new Map<number, { name: string; arguments: string }>();
  let sawToolCalls = false;

  while (!finished) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || !trimmed.startsWith("data:")) continue;
      const data = trimmed.slice(5).trim();
      if (!data) continue;
      if (data === "[DONE]") {
        finished = true;
        break;
      }

      let chunk: OpenAIStreamChunk;
      try {
        chunk = JSON.parse(data) as OpenAIStreamChunk;
      } catch {
        continue;
      }

      if (chunk.error) {
        const message =
          typeof chunk.error === "string" ? chunk.error : chunk.error.message ?? "LLM error";
        throw new Error(message);
      }

      const choice = chunk.choices?.[0];
      const delta = choice?.delta;
      if (!delta) continue;

      if (delta.content) {
        yield { message: { content: delta.content } };
      }
      if (delta.reasoning_content) {
        yield { message: { thinking: delta.reasoning_content } };
      }

      for (const call of delta.tool_calls ?? []) {
        const index = call.index ?? 0;
        const previous = toolCalls.get(index) ?? { name: "", arguments: "" };
        sawToolCalls = true;
        if (call.function?.name) previous.name += call.function.name;
        if (call.function?.arguments) previous.arguments += call.function.arguments;
        toolCalls.set(index, previous);
      }

      if (choice?.finish_reason === "tool_calls") {
        finished = true;
      }
    }
  }

  if (sawToolCalls) {
    yield {
      message: {
        role: "assistant",
        tool_calls: Array.from(toolCalls.entries())
          .sort(([a], [b]) => a - b)
          .map(([, call]) => ({
            function: {
              name: call.name,
              arguments: call.arguments || "{}",
            },
          })),
      },
      done: true,
    };
  } else {
    yield { done: true };
  }
}

/**
 * The cloud provider list can be huge and not every model supports tools.
 * For the demo we expose the one model configured in Render.
 */
export async function listModels(): Promise<{ models: ModelInfo[]; defaultModel: string }> {
  requireConfig();
  return {
    models: [{ name: LLM_MODEL, supportsTools: true }],
    defaultModel: LLM_MODEL,
  };
}

export async function supportsThinking(): Promise<boolean> {
  return false;
}
