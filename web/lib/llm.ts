import {
  DEFAULT_MODEL,
  EMBEDDED_MODEL_NAME,
  LLM_API_KEY,
  LLM_BASE_URL,
  LLM_MODEL,
  LLM_PROVIDER,
  OLLAMA_URL,
} from "./config";
import { checkEmbeddedModel, getEmbeddedModelInfo } from "./embedded";
import * as ollama from "./ollama";
import * as openai from "./openai";
import type { LlmChunk, LlmMessage } from "./llm-types";

export type { LlmChunk, LlmMessage, LlmToolCall } from "./llm-types";
export { DEFAULT_MODEL, LLM_LABEL, LLM_PROVIDER, OLLAMA_URL, PYMOL_URL } from "./config";
export { normalizeToolCalls } from "./ollama";

export interface LlmHealth {
  ok: boolean;
  provider: "ollama" | "openai" | "embedded";
  model: string;
  detail?: string;
}

/**
 * Uniform chat interface. Ollama speaks its own JSON-lines protocol; Groq,
 * Gemini and other cloud providers use the OpenAI-compatible SSE protocol.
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
  if (LLM_PROVIDER === "embedded") {
    throw new Error("Embedded mode is handled by runEmbeddedAgent.");
  }
  yield* ollama.streamChat(options);
}

export async function listModels(): Promise<{ models: import("./types").ModelInfo[]; defaultModel: string }> {
  if (LLM_PROVIDER === "openai") return openai.listModels();
  if (LLM_PROVIDER === "embedded") {
    return { models: [await getEmbeddedModelInfo()], defaultModel: DEFAULT_MODEL };
  }
  return ollama.listModels();
}

export async function supportsThinking(model: string): Promise<boolean> {
  if (LLM_PROVIDER === "openai" || LLM_PROVIDER === "embedded") return false;
  return ollama.supportsThinking(model);
}

/** Lightweight health probe used by the header lamps. */
export async function checkLlm(): Promise<LlmHealth> {
  if (LLM_PROVIDER === "embedded") {
    const { ok, detail } = await checkEmbeddedModel();
    return {
      ok,
      provider: "embedded",
      model: EMBEDDED_MODEL_NAME,
      detail,
    };
  }

  if (LLM_PROVIDER === "openai") {
    if (!LLM_BASE_URL) {
      return {
        ok: false,
        provider: "openai",
        model: LLM_MODEL || "unset",
        detail: "LLM_BASE_URL is not set",
      };
    }
    if (!LLM_API_KEY) {
      return {
        ok: false,
        provider: "openai",
        model: LLM_MODEL || "unset",
        detail: "LLM_API_KEY is not set",
      };
    }
    if (!LLM_MODEL) {
      return {
        ok: false,
        provider: "openai",
        model: "unset",
        detail: "LLM_MODEL is not set",
      };
    }
    if (LLM_BASE_URL.includes("openrouter.ai") && !LLM_API_KEY.startsWith("sk-or-")) {
      return {
        ok: false,
        provider: "openai",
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
          model: LLM_MODEL,
          detail,
        };
      }
      return { ok: true, provider: "openai", model: LLM_MODEL, detail: LLM_MODEL };
    } catch (error) {
      return {
        ok: false,
        provider: "openai",
        model: LLM_MODEL,
        detail: error instanceof Error ? error.message : "unreachable",
      };
    }
  }

  try {
    const response = await fetch(`${OLLAMA_URL}/api/tags`, {
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      return { ok: false, provider: "ollama", model: DEFAULT_MODEL, detail: `HTTP ${response.status}` };
    }
    return { ok: true, provider: "ollama", model: DEFAULT_MODEL, detail: DEFAULT_MODEL };
  } catch (error) {
    return {
      ok: false,
      provider: "ollama",
      model: DEFAULT_MODEL,
      detail: error instanceof Error ? error.message : "unreachable",
    };
  }
}
