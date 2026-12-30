export type { LlmChunk, LlmMessage, LlmToolCall } from "./llm-types";
export { PYMOL_URL } from "./config";
export { normalizeToolCalls } from "./ollama-cloud";
export {
  DEFAULT_MODEL,
  LLM_LABEL,
  LLM_PROVIDER,
  checkLlm,
  listModels,
  streamChat,
  supportsThinking,
} from "./ai/gateway";
export type { LlmHealth } from "./ai/gateway";

/**
 * Uniform backend exports for the AI gateway. Callers pass messages, optional
 * tool schemas and an optional namespaced model selection; the gateway handles
 * provider routing, streaming, retries and fallback.
 */
