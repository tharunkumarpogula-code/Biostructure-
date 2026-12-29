import {
  LLM_API_KEY,
  LLM_BASE_URL,
  LLM_MODEL,
  LLM_PROVIDER,
  LLM_LABEL,
  OLLAMA_MODEL,
} from "./config";
import * as ollamaCloud from "./ollama-cloud";
import * as openai from "./openai";
import type { LlmChunk, LlmMessage } from "./llm-types";

export type { LlmChunk, LlmMessage, LlmToolCall } from "./llm-types";
export { DEFAULT_MODEL, LLM_LABEL, LLM_PROVIDER, PYMOL_URL } from "./config";
export { normalizeToolCalls } from "./ollama-cloud";

export interface LlmHealth {
  ok: boolean;
  provider: "ollama-cloud" | "openai";
  label: string;
  model: string;
  detail?: string;
}

/**
 * Uniform chat interface. Ollama Cloud speaks the native JSON-lines protocol;
 * the optional OpenAI-compatible provider uses SSE.
 */
export async function* streamChat(options: {
  model: string;
  messages: LlmMessage[];
  tools?: unknown[];
  signal?: AbortSignal;
}): AsyncGenerator<LlmChunk> {
  if (LLM_PROVIDER === "openai") {
    yield* openai.streamChat(options);
    return;
  }
  yield* ollamaCloud.streamChat(options);
}

export async function listModels(): Promise<{
  models: import("./types").ModelInfo[];
  defaultModel: string;
}> {
  if (LLM_PROVIDER === "openai") return openai.listModels();
  return ollamaCloud.listModels();
}

export async function supportsThinking(model: string): Promise<boolean> {
  if (LLM_PROVIDER === "openai") return false;
  return ollamaCloud.supportsThinking(model);
}

/** Lightweight health probe used by the header lamps. */
export async function checkLlm(): Promise<LlmHealth> {
  if (LLM_PROVIDER === "openai") {
    if (!LLM_BASE_URL) {
      return {
        ok: false,
        provider: "openai",
        label: LLM_LABEL,
        model: LLM_MODEL || "unset",
        detail: "LLM_BASE_URL is not set",
      };
    }
    if (!LLM_API_KEY) {
      return {
        ok: false,
        provider: "openai",
        label: LLM_LABEL,
        model: LLM_MODEL || "unset",
        detail: "LLM_API_KEY is not set",
      };
    }
    if (!LLM_MODEL) {
      return {
        ok: false,
        provider: "openai",
        label: LLM_LABEL,
        model: "unset",
        detail: "LLM_MODEL is not set",
      };
    }
    if (LLM_BASE_URL.includes("openrouter.ai") && !LLM_API_KEY.startsWith("sk-or-")) {
      return {
        ok: false,
        provider: "openai",
        label: LLM_LABEL,
        model: LLM_MODEL,
        detail: "LLM_API_KEY is not an OpenRouter key (expected sk-or-...)",
      };
    }
    try {
      // OpenRouter's public /models list does not validate the key, so use the
      // authenticated /auth/key endpoint for the health lamp.
      const healthUrl = LLM_BASE_URL.includes("openrouter.ai")
        ? `${LLM_BASE_URL}/auth/key`
        : `${LLM_BASE_URL}/models`;
      const response = await fetch(healthUrl, {
        headers: openai.requestHeaders(),
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) {
        const body = await response.text().catch(() => "");
        let detail = `HTTP ${response.status}`;
        try {
          const parsed = JSON.parse(body) as { error?: { message?: string } };
          if (parsed.error?.message) detail = `${response.status}: ${parsed.error.message}`;
        } catch {
          /* keep the status code */
        }
        return {
          ok: false,
          provider: "openai",
          label: LLM_LABEL,
          model: LLM_MODEL,
          detail,
        };
      }
      return {
        ok: true,
        provider: "openai",
        label: LLM_LABEL,
        model: LLM_MODEL,
        detail: LLM_MODEL,
      };
    } catch (error) {
      return {
        ok: false,
        provider: "openai",
        label: LLM_LABEL,
        model: LLM_MODEL,
        detail: error instanceof Error ? error.message : "unreachable",
      };
    }
  }

  const health = await ollamaCloud.checkOllamaCloud();
  return {
    ok: health.ok,
    provider: "ollama-cloud",
    label: LLM_LABEL,
    model: health.model || OLLAMA_MODEL || "unset",
    detail: health.detail,
  };
}
