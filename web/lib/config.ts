/**
 * Server-side runtime configuration.
 *
 * Ollama Cloud is the default and recommended LLM provider. A legacy
 * OpenAI-compatible cloud provider is still available when LLM_PROVIDER=openai
 * is set explicitly. All credentials stay on the server.
 */

export type LlmProvider = "ollama-cloud" | "openai";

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

/**
 * The documented Ollama Cloud API base URL is https://ollama.com/api. If the
 * operator supplies only the host, add the /api path so requests still work.
 */
const normalizeOllamaBaseUrl = (value: string | undefined) => {
  const trimmed = trimUrl(value ?? "");
  if (!trimmed) return "https://ollama.com/api";
  try {
    const parsed = new URL(trimmed);
    if (parsed.pathname === "/" || parsed.pathname === "") {
      return `${trimmed}/api`;
    }
  } catch {
    /* keep the configured value and let the request report it */
  }
  return trimmed;
};

function resolveProvider(): LlmProvider {
  const raw = (process.env.LLM_PROVIDER ?? "").trim().toLowerCase();
  if (["openai", "groq", "gemini", "google"].includes(raw)) return "openai";
  // "ollama" is kept as an alias for Ollama Cloud. Removed local modes
  // (embedded/local/llama) intentionally fall through to Ollama Cloud instead
  // of loading weights on this machine.
  if (["ollama-cloud", "ollama", "cloud"].includes(raw)) return "ollama-cloud";
  if (raw) return "ollama-cloud";

  if (process.env.OLLAMA_API_KEY || process.env.OLLAMA_BASE_URL || process.env.OLLAMA_MODEL) {
    return "ollama-cloud";
  }
  if (process.env.LLM_BASE_URL || process.env.LLM_API_KEY) return "openai";
  return "ollama-cloud";
}

export const LLM_PROVIDER: LlmProvider = resolveProvider();

export const OLLAMA_BASE_URL = normalizeOllamaBaseUrl(process.env.OLLAMA_BASE_URL);
export const OLLAMA_API_KEY = (process.env.OLLAMA_API_KEY ?? "").trim();
export const OLLAMA_MODEL = (process.env.OLLAMA_MODEL ?? "").trim();
export const OLLAMA_THINK = (process.env.OLLAMA_THINK ?? "false").trim().toLowerCase() === "true";

const configuredOllamaTimeout = Number(process.env.OLLAMA_REQUEST_TIMEOUT_MS ?? 120000);
export const OLLAMA_REQUEST_TIMEOUT_MS =
  Number.isFinite(configuredOllamaTimeout) && configuredOllamaTimeout > 0
    ? configuredOllamaTimeout
    : 120000;

export const LLM_BASE_URL = trimUrl(process.env.LLM_BASE_URL ?? "");
export const LLM_API_KEY = (process.env.LLM_API_KEY ?? "").trim();
export const LLM_MODEL = (process.env.LLM_MODEL ?? "").trim();

/** Optional OpenRouter attribution headers (also useful for other gateways). */
export const LLM_HTTP_REFERER = (
  process.env.LLM_HTTP_REFERER ?? "https://biostructure.onrender.com"
).trim();
export const LLM_APP_TITLE = (process.env.LLM_APP_TITLE ?? "BioStructure Agent").trim();

export const DEFAULT_MODEL = LLM_PROVIDER === "openai" ? LLM_MODEL : OLLAMA_MODEL;
export const LLM_LABEL = LLM_PROVIDER === "openai" ? "LLM" : "Ollama Cloud";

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
