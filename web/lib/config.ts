/**
 * Server-side runtime configuration.
 *
 * BioStructure now uses a provider-independent AI gateway. Ollama Cloud remains
 * the default provider, while NVIDIA NIM, Hugging Face Inference Providers and
 * Google Gemini are optional providers enabled by their environment variables.
 * A legacy OpenAI-compatible provider remains available when LLM_* is set.
 *
 * All credentials stay on the server and are never exposed to the browser.
 */

export type GatewayProviderId =
  | "ollama-cloud"
  | "nvidia"
  | "huggingface"
  | "google"
  | "openai";

export type LlmProvider = "gateway" | GatewayProviderId;

const trimUrl = (value: string) => value.trim().replace(/\/+$/, "");

function positiveInt(raw: string | undefined, fallback: number): number {
  const value = Number(raw ?? fallback);
  return Number.isFinite(value) && value > 0 ? Math.round(value) : fallback;
}

function nonNegativeInt(raw: string | undefined, fallback: number, max = Number.MAX_SAFE_INTEGER): number {
  const value = Number(raw ?? fallback);
  if (!Number.isFinite(value) || value < 0) return fallback;
  return Math.min(Math.round(value), max);
}

function booleanValue(raw: string | undefined, fallback: boolean): boolean {
  const value = (raw ?? "").trim().toLowerCase();
  if (!value) return fallback;
  if (["1", "true", "yes", "on"].includes(value)) return true;
  if (["0", "false", "no", "off"].includes(value)) return false;
  return fallback;
}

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

function normalizeProviderId(raw: string | undefined): GatewayProviderId | undefined {
  switch ((raw ?? "").trim().toLowerCase()) {
    case "ollama":
    case "ollama-cloud":
    case "cloud":
      return "ollama-cloud";
    case "nvidia":
    case "nim":
    case "nvidia-nim":
      return "nvidia";
    case "huggingface":
    case "hugging-face":
    case "hf":
      return "huggingface";
    case "google":
    case "gemini":
      return "google";
    case "openai":
    case "legacy-openai":
    case "openai-compatible":
      return "openai";
    default:
      return undefined;
  }
}

const DEFAULT_PROVIDER_ORDER: GatewayProviderId[] = [
  "ollama-cloud",
  "nvidia",
  "huggingface",
  "google",
];

/**
 * Legacy single-provider variables are still honoured as the preferred route
 * when AI_PROVIDER_ORDER is not set. Recognised providers are tried first and
 * the remaining providers act as fallbacks when configured.
 */
export const PREFERRED_PROVIDER = normalizeProviderId(process.env.LLM_PROVIDER);

function hasLegacyOpenAiConfig(): boolean {
  return Boolean(
    trimUrl(process.env.LLM_BASE_URL ?? "") &&
      (process.env.LLM_API_KEY ?? "").trim() &&
      (process.env.LLM_MODEL ?? "").trim(),
  );
}

function resolveProviderOrder(): GatewayProviderId[] {
  const explicit = (process.env.AI_PROVIDER_ORDER ?? "")
    .split(",")
    .map((item) => normalizeProviderId(item))
    .filter((item): item is GatewayProviderId => Boolean(item));
  if (explicit.length > 0) return Array.from(new Set(explicit));

  const order: GatewayProviderId[] = [];
  if (PREFERRED_PROVIDER) order.push(PREFERRED_PROVIDER);
  for (const id of DEFAULT_PROVIDER_ORDER) {
    if (!order.includes(id)) order.push(id);
  }
  if (hasLegacyOpenAiConfig() && !order.includes("openai")) order.push("openai");
  return order;
}

export const AI_PROVIDER_ORDER: GatewayProviderId[] = resolveProviderOrder();

export const LLM_BASE_URL = trimUrl(process.env.LLM_BASE_URL ?? "");
export const LLM_API_KEY = (process.env.LLM_API_KEY ?? "").trim();
export const LLM_MODEL = (process.env.LLM_MODEL ?? "").trim();

/** Optional OpenRouter attribution headers (also useful for other gateways). */
export const LLM_HTTP_REFERER = (
  process.env.LLM_HTTP_REFERER ?? "https://biostructure.onrender.com"
).trim();
export const LLM_APP_TITLE = (process.env.LLM_APP_TITLE ?? "BioStructure Agent").trim();

// ---------------------------------------------------------------------------
// Gateway tuning
// ---------------------------------------------------------------------------

export const AI_REQUEST_TIMEOUT_MS = positiveInt(process.env.AI_REQUEST_TIMEOUT_MS, 120000);
export const AI_MAX_RETRIES = nonNegativeInt(process.env.AI_MAX_RETRIES, 2, 4);
export const AI_RATE_LIMIT_PER_MINUTE = nonNegativeInt(process.env.AI_RATE_LIMIT_PER_MINUTE, 20, 10000);

// ---------------------------------------------------------------------------
// Ollama Cloud (default provider)
// ---------------------------------------------------------------------------

export const OLLAMA_BASE_URL = normalizeOllamaBaseUrl(process.env.OLLAMA_BASE_URL);
export const OLLAMA_API_KEY = (process.env.OLLAMA_API_KEY ?? "").trim();
export const OLLAMA_MODEL = (process.env.OLLAMA_MODEL ?? "").trim();
export const OLLAMA_THINK = booleanValue(process.env.OLLAMA_THINK, false);
export const OLLAMA_REQUEST_TIMEOUT_MS = positiveInt(
  process.env.OLLAMA_REQUEST_TIMEOUT_MS,
  AI_REQUEST_TIMEOUT_MS,
);

// ---------------------------------------------------------------------------
// NVIDIA NIM / API Catalog
// ---------------------------------------------------------------------------

export const NVIDIA_API_KEY = (process.env.NVIDIA_API_KEY ?? "").trim();
export const NVIDIA_BASE_URL = normalizeServiceUrl(
  process.env.NVIDIA_BASE_URL ?? "",
  "https://integrate.api.nvidia.com/v1",
);
export const NVIDIA_MODEL = (process.env.NVIDIA_MODEL ?? "").trim();
export const NVIDIA_REQUEST_TIMEOUT_MS = positiveInt(
  process.env.NVIDIA_REQUEST_TIMEOUT_MS,
  AI_REQUEST_TIMEOUT_MS,
);

// Hosted BioNeMo NIM endpoints (optional, enabled by NVIDIA_API_KEY).
export const NVIDIA_BIOLOGY_BASE_URL = normalizeServiceUrl(
  process.env.NVIDIA_BIOLOGY_BASE_URL ?? "",
  "https://health.api.nvidia.com/v1",
);
export const NVIDIA_BIOLOGY_TOOLS =
  Boolean(NVIDIA_API_KEY) && booleanValue(process.env.NVIDIA_BIOLOGY_TOOLS, true);
export const NVIDIA_BIOLOGY_TIMEOUT_MS = positiveInt(
  process.env.NVIDIA_BIOLOGY_TIMEOUT_MS,
  180000,
);

// ---------------------------------------------------------------------------
// Hugging Face Inference Providers (optional)
// ---------------------------------------------------------------------------

export const HF_API_KEY = (
  process.env.HF_TOKEN ??
  process.env.HUGGINGFACE_API_KEY ??
  ""
).trim();
export const HF_BASE_URL = normalizeServiceUrl(
  process.env.HF_BASE_URL ?? "",
  "https://router.huggingface.co/v1",
);
export const HF_MODEL = (process.env.HF_MODEL ?? "").trim();
export const HF_REQUEST_TIMEOUT_MS = positiveInt(
  process.env.HF_REQUEST_TIMEOUT_MS,
  AI_REQUEST_TIMEOUT_MS,
);

// ---------------------------------------------------------------------------
// Google Gemini (optional, via the official OpenAI-compatible endpoint)
// ---------------------------------------------------------------------------

export const GEMINI_API_KEY = (
  process.env.GEMINI_API_KEY ??
  process.env.GOOGLE_API_KEY ??
  ""
).trim();
export const GEMINI_BASE_URL = normalizeServiceUrl(
  process.env.GEMINI_BASE_URL ?? "",
  "https://generativelanguage.googleapis.com/v1beta/openai",
);
export const GEMINI_NATIVE_BASE_URL = normalizeServiceUrl(
  process.env.GEMINI_NATIVE_BASE_URL ?? "",
  "https://generativelanguage.googleapis.com/v1beta",
);
export const GEMINI_MODEL = (process.env.GEMINI_MODEL ?? "").trim();
export const GEMINI_REQUEST_TIMEOUT_MS = positiveInt(
  process.env.GEMINI_REQUEST_TIMEOUT_MS,
  AI_REQUEST_TIMEOUT_MS,
);

// ---------------------------------------------------------------------------
// Biological database caching / politeness
// ---------------------------------------------------------------------------

/** Default cache lifetime for reusable database lookups (0 disables caching). */
export const BIO_CACHE_TTL_MS =
  nonNegativeInt(process.env.BIO_CACHE_TTL_SECONDS, 3600, 86400) * 1000;
export const BIO_CACHE_MAX_ENTRIES = positiveInt(process.env.BIO_CACHE_MAX_ENTRIES, 200);
export const NCBI_MIN_INTERVAL_MS = nonNegativeInt(process.env.NCBI_MIN_INTERVAL_MS, 400, 5000);

// ---------------------------------------------------------------------------
// PyMOL renderer
// ---------------------------------------------------------------------------

export const PYMOL_URL = normalizeServiceUrl(
  process.env.PYMOL_URL ?? "",
  "http://127.0.0.1:8765",
);
export const PYMOL_TOKEN = (process.env.PYMOL_TOKEN ?? "").trim();

/** Keep the free Render demo inside its memory budget. */
export const DEMO_MODE = booleanValue(
  process.env.DEMO_MODE ?? process.env.PYMOL_DEMO_MODE,
  false,
);

export const PYMOL_TIMEOUT_MS = positiveInt(process.env.PYMOL_TIMEOUT_MS, 240000);
