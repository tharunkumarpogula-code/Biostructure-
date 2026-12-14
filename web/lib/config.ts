/**
 * Server-side runtime configuration.
 *
 * Local development can use either Ollama or the embedded llama.cpp engine. A
 * cloud deployment sets LLM_PROVIDER=openai and points LLM_BASE_URL at any
 * OpenAI-compatible endpoint (Groq, Gemini, OpenRouter, Ollama Cloud, ...).
 */

import path from "node:path";

export type LlmProvider = "ollama" | "openai" | "embedded";

const trimUrl = (value: string) => value.trim().replace(/\/+$/, "");

/**
 * Render Blueprints can inject a bare hostname (for example via
 * RENDER_EXTERNAL_HOSTNAME). Normalize it so fetch() and the /renders rewrite
 * always receive an absolute URL.
 */
const normalizeServiceUrl = (value: string, fallback: string) => {
  const trimmed = trimUrl(value);
  if (!trimmed) return fallback;
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
};

function resolveProvider(): LlmProvider {
  const raw = (process.env.LLM_PROVIDER ?? "").trim().toLowerCase();
  if (raw === "ollama") return "ollama";
  if (raw === "embedded" || raw === "local" || raw === "llama") return "embedded";
  if (["openai", "groq", "gemini", "google"].includes(raw)) return "openai";
  // Convenience for cloud deployments that only set the endpoint or key.
  // Detecting either one also lets health report the missing companion value.
  if (process.env.LLM_BASE_URL || process.env.LLM_API_KEY) return "openai";
  // An explicit Ollama setting still selects Ollama. Otherwise the project
  // defaults to the embedded GGUF engine.
  if (process.env.OLLAMA_URL || process.env.OLLAMA_MODEL) return "ollama";
  return "embedded";
}

export const LLM_PROVIDER: LlmProvider = resolveProvider();

export const OLLAMA_URL = trimUrl(process.env.OLLAMA_URL ?? "http://127.0.0.1:11434");
export const OLLAMA_MODEL = (process.env.OLLAMA_MODEL ?? "qwen3.5:4b").trim();

/**
 * Embedded llama.cpp mode: the Next.js server loads a GGUF file directly.
 * The default path is relative to the web/ directory.
 */
export const EMBEDDED_MODEL_PATH = path.resolve(
  /* turbopackIgnore: true */
  process.cwd(),
  process.env.EMBEDDED_MODEL_PATH ?? "../models/qwen3.5-4b.gguf",
);
export const EMBEDDED_MODEL_NAME = (process.env.EMBEDDED_MODEL_NAME ?? "qwen3.5-4b").trim();

export const LLM_BASE_URL = trimUrl(process.env.LLM_BASE_URL ?? "");
export const LLM_API_KEY = (process.env.LLM_API_KEY ?? "").trim();
export const LLM_MODEL = (process.env.LLM_MODEL ?? "").trim();

/** Optional OpenRouter attribution headers (also useful for other gateways). */
export const LLM_HTTP_REFERER = (
  process.env.LLM_HTTP_REFERER ?? "https://biostructure.onrender.com"
).trim();
export const LLM_APP_TITLE = (process.env.LLM_APP_TITLE ?? "BioStructure Agent").trim();

export const DEFAULT_MODEL =
  LLM_PROVIDER === "openai"
    ? LLM_MODEL
    : LLM_PROVIDER === "embedded"
      ? EMBEDDED_MODEL_NAME
      : OLLAMA_MODEL;
export const LLM_LABEL =
  LLM_PROVIDER === "openai" ? "LLM" : LLM_PROVIDER === "embedded" ? "Local" : "Ollama";

export const PYMOL_URL = normalizeServiceUrl(
  process.env.PYMOL_URL ?? "",
  "http://127.0.0.1:8765",
);
export const PYMOL_TOKEN = (process.env.PYMOL_TOKEN ?? "").trim();

/** Keep the free Render demo inside its memory budget. */
export const DEMO_MODE =
  process.env.DEMO_MODE === "true" ||
  process.env.PYMOL_DEMO_MODE === "true" ||
  process.env.PYMOL_DEMO_MODE === "1";

const configuredPymolTimeout = Number(process.env.PYMOL_TIMEOUT_MS ?? 240000);
export const PYMOL_TIMEOUT_MS =
  Number.isFinite(configuredPymolTimeout) && configuredPymolTimeout > 0
    ? configuredPymolTimeout
    : 240000;
