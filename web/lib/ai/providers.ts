import {
  AI_MAX_RETRIES,
  AI_PROVIDER_ORDER,
  AI_REQUEST_TIMEOUT_MS,
  GEMINI_API_KEY,
  GEMINI_BASE_URL,
  GEMINI_MODEL,
  GEMINI_NATIVE_BASE_URL,
  GEMINI_REQUEST_TIMEOUT_MS,
  HF_API_KEY,
  HF_BASE_URL,
  HF_MODEL,
  HF_REQUEST_TIMEOUT_MS,
  LLM_API_KEY,
  LLM_APP_TITLE,
  LLM_BASE_URL,
  LLM_HTTP_REFERER,
  LLM_MODEL,
  NVIDIA_API_KEY,
  NVIDIA_BASE_URL,
  NVIDIA_MODEL,
  NVIDIA_REQUEST_TIMEOUT_MS,
  OLLAMA_API_KEY,
  OLLAMA_MODEL,
} from "../config";
import type { GatewayProviderId } from "../config";
import type { LlmChunk, LlmMessage } from "../llm-types";
import type { ModelInfo } from "../types";
import * as ollamaCloud from "../ollama-cloud";
import { streamOpenAiCompatible, providerRequestHeaders } from "./openai-compatible";
import type { OpenAiCompatibleConfig } from "./openai-compatible";
import { probeUrl } from "./probe";

export interface ProviderHealth {
  id: GatewayProviderId;
  label: string;
  configured: boolean;
  ok: boolean;
  model: string;
  detail: string;
  latencyMs: number;
  keyEnv: string;
  modelEnv: string;
  /** True when the read-only probe actually validated the credential. */
  authValidated?: boolean;
}

export interface StreamChatOptions {
  model?: string;
  messages: LlmMessage[];
  tools?: unknown[];
  signal?: AbortSignal;
}

export interface ProviderDefinition {
  id: GatewayProviderId;
  label: string;
  keyEnv: string;
  modelEnv: string;
  model: string;
  configured: boolean;
  streamChat(options: StreamChatOptions): AsyncGenerator<LlmChunk>;
  check(): Promise<ProviderHealth>;
  listModels(): Promise<ModelInfo[]>;
  supportsThinking(model: string): Promise<boolean>;
}

export function selectionId(provider: GatewayProviderId, model: string): string {
  return `${provider}::${model}`;
}

function modelInfo(
  provider: GatewayProviderId,
  providerLabel: string,
  model: string,
  options: { parameterSize?: string; supportsTools?: boolean; verified?: boolean } = {},
): ModelInfo {
  return {
    name: selectionId(provider, model),
    label: `${providerLabel} · ${model}`,
    provider,
    providerLabel,
    model,
    ...(options.parameterSize ? { parameterSize: options.parameterSize } : {}),
    supportsTools: options.supportsTools ?? true,
    ...(options.verified !== undefined ? { verified: options.verified } : {}),
  };
}

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function unconfiguredHealth(
  id: GatewayProviderId,
  label: string,
  keyEnv: string,
  modelEnv: string,
  model: string,
  apiKey: string,
  baseUrl: string,
  baseUrlEnv: string,
): ProviderHealth {
  const missing: string[] = [];
  if (!apiKey) missing.push(keyEnv);
  if (!model) missing.push(modelEnv);
  const detail = missing.length
    ? `Not configured: set ${missing.join(" and ")}`
    : !isValidHttpUrl(baseUrl)
      ? `${baseUrlEnv} is not a valid HTTP(S) URL`
      : "Not configured";
  return {
    id,
    label,
    configured: false,
    ok: false,
    model: model || "unset",
    detail,
    latencyMs: 0,
    keyEnv,
    modelEnv,
  };
}

function detailForProbeFailure(label: string, result: Awaited<ReturnType<typeof probeUrl>>): string {
  if (result.timedOut) return `${label} did not respond (${result.detail})`;
  if (result.networkError) return `${label} is unreachable (${result.detail})`;
  if (result.status === 401 || result.status === 403) {
    return `${label} authentication failed. Check the provider key on the server.`;
  }
  if (result.status === 429) return `${label} rate limit reached. Try again shortly.`;
  if (result.status && result.status >= 500) {
    return `${label} is temporarily unavailable (HTTP ${result.status}).`;
  }
  return `${label} probe failed (HTTP ${result.status ?? "?"}: ${result.detail})`;
}

function modelIdsFromOpenAiList(json: unknown): string[] {
  if (!json || typeof json !== "object") return [];
  const data = (json as { data?: unknown }).data;
  if (!Array.isArray(data)) return [];
  return data
    .map((item) => {
      if (item && typeof item === "object" && "id" in item) {
        const id = (item as { id?: unknown }).id;
        return typeof id === "string" ? id : "";
      }
      return "";
    })
    .filter(Boolean);
}

/** OpenRouter attribution headers are only needed by that legacy gateway. */
const legacyExtraHeaders: Record<string, string> = LLM_BASE_URL.includes("openrouter.ai")
  ? { "HTTP-Referer": LLM_HTTP_REFERER, "X-Title": LLM_APP_TITLE }
  : {};

const nvidiaConfig: OpenAiCompatibleConfig = {
  id: "nvidia",
  label: "NVIDIA NIM",
  keyEnv: "NVIDIA_API_KEY",
  modelEnv: "NVIDIA_MODEL",
  apiKey: NVIDIA_API_KEY,
  model: NVIDIA_MODEL,
  baseUrl: NVIDIA_BASE_URL,
  baseUrlEnv: "NVIDIA_BASE_URL",
  timeoutMs: NVIDIA_REQUEST_TIMEOUT_MS,
  maxRetries: AI_MAX_RETRIES,
};

const huggingFaceConfig: OpenAiCompatibleConfig = {
  id: "huggingface",
  label: "Hugging Face",
  keyEnv: "HF_TOKEN",
  modelEnv: "HF_MODEL",
  apiKey: HF_API_KEY,
  model: HF_MODEL,
  baseUrl: HF_BASE_URL,
  baseUrlEnv: "HF_BASE_URL",
  timeoutMs: HF_REQUEST_TIMEOUT_MS,
  maxRetries: AI_MAX_RETRIES,
};

const googleConfig: OpenAiCompatibleConfig = {
  id: "google",
  label: "Google Gemini",
  keyEnv: "GEMINI_API_KEY",
  modelEnv: "GEMINI_MODEL",
  apiKey: GEMINI_API_KEY,
  model: GEMINI_MODEL,
  baseUrl: GEMINI_BASE_URL,
  baseUrlEnv: "GEMINI_BASE_URL",
  timeoutMs: GEMINI_REQUEST_TIMEOUT_MS,
  maxRetries: AI_MAX_RETRIES,
};

const legacyOpenAiConfig: OpenAiCompatibleConfig = {
  id: "openai",
  label: "OpenAI-compatible",
  keyEnv: "LLM_API_KEY",
  modelEnv: "LLM_MODEL",
  apiKey: LLM_API_KEY,
  model: LLM_MODEL,
  baseUrl: LLM_BASE_URL,
  baseUrlEnv: "LLM_BASE_URL",
  timeoutMs: AI_REQUEST_TIMEOUT_MS,
  maxRetries: AI_MAX_RETRIES,
  extraHeaders: legacyExtraHeaders,
};

const ollamaProvider: ProviderDefinition = {
  id: "ollama-cloud",
  label: "Ollama Cloud",
  keyEnv: "OLLAMA_API_KEY",
  modelEnv: "OLLAMA_MODEL",
  model: OLLAMA_MODEL,
  configured: Boolean(OLLAMA_API_KEY && OLLAMA_MODEL),
  streamChat(options) {
    return ollamaCloud.streamChat({
      model: options.model || OLLAMA_MODEL,
      messages: options.messages,
      tools: options.tools,
      signal: options.signal,
    });
  },
  async check() {
    const started = Date.now();
    if (!OLLAMA_API_KEY || !OLLAMA_MODEL) {
      return unconfiguredHealth(
        "ollama-cloud",
        "Ollama Cloud",
        "OLLAMA_API_KEY",
        "OLLAMA_MODEL",
        OLLAMA_MODEL,
        OLLAMA_API_KEY,
        "https://ollama.com/api",
        "OLLAMA_BASE_URL",
      );
    }
    const health = await ollamaCloud.checkOllamaCloud();
    return {
      id: "ollama-cloud" as const,
      label: "Ollama Cloud",
      configured: true,
      ok: health.ok,
      model: health.model || OLLAMA_MODEL,
      detail: health.detail,
      latencyMs: Date.now() - started,
      keyEnv: "OLLAMA_API_KEY",
      modelEnv: "OLLAMA_MODEL",
      ...(health.ok ? { authValidated: true } : {}),
    };
  },
  async listModels() {
    const result = await ollamaCloud.listModels();
    return result.models.map((item) =>
      modelInfo("ollama-cloud", "Ollama Cloud", item.name, {
        parameterSize: item.parameterSize,
        supportsTools: item.supportsTools,
        verified: true,
      }),
    );
  },
  supportsThinking(model) {
    return ollamaCloud.supportsThinking(model);
  },
};

const nvidiaProvider: ProviderDefinition = {
  id: "nvidia",
  label: "NVIDIA NIM",
  keyEnv: "NVIDIA_API_KEY",
  modelEnv: "NVIDIA_MODEL",
  model: NVIDIA_MODEL,
  configured: Boolean(NVIDIA_API_KEY && NVIDIA_MODEL && isValidHttpUrl(NVIDIA_BASE_URL)),
  streamChat(options) {
    return streamOpenAiCompatible(nvidiaConfig, options);
  },
  async check() {
    const started = Date.now();
    if (!NVIDIA_API_KEY || !NVIDIA_MODEL) {
      return unconfiguredHealth(
        "nvidia",
        "NVIDIA NIM",
        "NVIDIA_API_KEY",
        "NVIDIA_MODEL",
        NVIDIA_MODEL,
        NVIDIA_API_KEY,
        NVIDIA_BASE_URL,
        "NVIDIA_BASE_URL",
      );
    }
    if (!isValidHttpUrl(NVIDIA_BASE_URL)) {
      return unconfiguredHealth(
        "nvidia",
        "NVIDIA NIM",
        "NVIDIA_API_KEY",
        "NVIDIA_MODEL",
        NVIDIA_MODEL,
        NVIDIA_API_KEY,
        NVIDIA_BASE_URL,
        "NVIDIA_BASE_URL",
      );
    }
    const result = await probeUrl(`${NVIDIA_BASE_URL}/models`, {
      headers: providerRequestHeaders(nvidiaConfig, false),
      timeoutMs: 10000,
      secrets: [NVIDIA_API_KEY],
    });
    const latencyMs = Date.now() - started;
    if (!result.ok) {
      return {
        id: "nvidia",
        label: "NVIDIA NIM",
        configured: true,
        ok: false,
        model: NVIDIA_MODEL,
        detail: detailForProbeFailure("NVIDIA model catalog", result),
        latencyMs,
        keyEnv: "NVIDIA_API_KEY",
        modelEnv: "NVIDIA_MODEL",
      };
    }
    const ids = modelIdsFromOpenAiList(result.json);
    if (ids.length === 0) {
      return {
        id: "nvidia",
        label: "NVIDIA NIM",
        configured: true,
        ok: false,
        model: NVIDIA_MODEL,
        detail: "NVIDIA model catalog returned an unexpected response",
        latencyMs,
        keyEnv: "NVIDIA_API_KEY",
        modelEnv: "NVIDIA_MODEL",
      };
    }
    if (!ids.includes(NVIDIA_MODEL)) {
      return {
        id: "nvidia",
        label: "NVIDIA NIM",
        configured: true,
        ok: false,
        model: NVIDIA_MODEL,
        detail: `Model "${NVIDIA_MODEL}" is not listed in the NVIDIA catalog. Check NVIDIA_MODEL.`,
        latencyMs,
        keyEnv: "NVIDIA_API_KEY",
        modelEnv: "NVIDIA_MODEL",
        authValidated: false,
      };
    }
    // /v1/models on integrate.api.nvidia.com is public. Availability is
    // verified here; the key itself is validated on the first inference call.
    return {
      id: "nvidia",
      label: "NVIDIA NIM",
      configured: true,
      ok: true,
      model: NVIDIA_MODEL,
      detail: `${NVIDIA_MODEL} listed · key checked on first call`,
      latencyMs,
      keyEnv: "NVIDIA_API_KEY",
      modelEnv: "NVIDIA_MODEL",
      authValidated: false,
    };
  },
  async listModels() {
    return [modelInfo("nvidia", "NVIDIA NIM", NVIDIA_MODEL, { verified: false })];
  },
  async supportsThinking() {
    return false;
  },
};

const huggingFaceProvider: ProviderDefinition = {
  id: "huggingface",
  label: "Hugging Face",
  keyEnv: "HF_TOKEN",
  modelEnv: "HF_MODEL",
  model: HF_MODEL,
  configured: Boolean(HF_API_KEY && HF_MODEL && isValidHttpUrl(HF_BASE_URL)),
  streamChat(options) {
    return streamOpenAiCompatible(huggingFaceConfig, options);
  },
  async check() {
    const started = Date.now();
    if (!HF_API_KEY || !HF_MODEL) {
      return unconfiguredHealth(
        "huggingface",
        "Hugging Face",
        "HF_TOKEN (or HUGGINGFACE_API_KEY)",
        "HF_MODEL",
        HF_MODEL,
        HF_API_KEY,
        HF_BASE_URL,
        "HF_BASE_URL",
      );
    }
    if (!isValidHttpUrl(HF_BASE_URL)) {
      return unconfiguredHealth(
        "huggingface",
        "Hugging Face",
        "HF_TOKEN (or HUGGINGFACE_API_KEY)",
        "HF_MODEL",
        HF_MODEL,
        HF_API_KEY,
        HF_BASE_URL,
        "HF_BASE_URL",
      );
    }

    const whoami = await probeUrl("https://huggingface.co/api/whoami-v2", {
      headers: { Authorization: `Bearer ${HF_API_KEY}` },
      timeoutMs: 10000,
      secrets: [HF_API_KEY],
    });
    if (!whoami.ok) {
      let detail = detailForProbeFailure("Hugging Face token check", whoami);
      if (whoami.status === 401 || whoami.status === 403) {
        detail = "Hugging Face authentication failed. Check HF_TOKEN on the server.";
      }
      return {
        id: "huggingface",
        label: "Hugging Face",
        configured: true,
        ok: false,
        model: HF_MODEL,
        detail,
        latencyMs: Date.now() - started,
        keyEnv: "HF_TOKEN",
        modelEnv: "HF_MODEL",
        authValidated: false,
      };
    }

    const catalog = await probeUrl(`${HF_BASE_URL}/models`, {
      headers: { Authorization: `Bearer ${HF_API_KEY}` },
      timeoutMs: 10000,
      secrets: [HF_API_KEY],
    });
    if (!catalog.ok) {
      return {
        id: "huggingface",
        label: "Hugging Face",
        configured: true,
        ok: false,
        model: HF_MODEL,
        detail: detailForProbeFailure("Hugging Face router catalog", catalog),
        latencyMs: Date.now() - started,
        keyEnv: "HF_TOKEN",
        modelEnv: "HF_MODEL",
        authValidated: true,
      };
    }
    const ids = modelIdsFromOpenAiList(catalog.json);
    const baseModel = HF_MODEL.includes(":") ? HF_MODEL.slice(0, HF_MODEL.indexOf(":")) : HF_MODEL;
    const listed =
      ids.includes(HF_MODEL) ||
      ids.includes(baseModel) ||
      ids.some((id) => id.startsWith(`${baseModel}:`));
    if (!listed) {
      return {
        id: "huggingface",
        label: "Hugging Face",
        configured: true,
        ok: false,
        model: HF_MODEL,
        detail: `Model "${HF_MODEL}" is not listed by the Hugging Face router. Check HF_MODEL.`,
        latencyMs: Date.now() - started,
        keyEnv: "HF_TOKEN",
        modelEnv: "HF_MODEL",
        authValidated: true,
      };
    }
    return {
      id: "huggingface",
      label: "Hugging Face",
      configured: true,
      ok: true,
      model: HF_MODEL,
      detail: `${HF_MODEL} listed · token verified`,
      latencyMs: Date.now() - started,
      keyEnv: "HF_TOKEN",
      modelEnv: "HF_MODEL",
      authValidated: true,
    };
  },
  async listModels() {
    return [modelInfo("huggingface", "Hugging Face", HF_MODEL, { verified: false })];
  },
  async supportsThinking() {
    return false;
  },
};

const googleProvider: ProviderDefinition = {
  id: "google",
  label: "Google Gemini",
  keyEnv: "GEMINI_API_KEY",
  modelEnv: "GEMINI_MODEL",
  model: GEMINI_MODEL,
  configured: Boolean(GEMINI_API_KEY && GEMINI_MODEL && isValidHttpUrl(GEMINI_BASE_URL)),
  streamChat(options) {
    return streamOpenAiCompatible(googleConfig, options);
  },
  async check() {
    const started = Date.now();
    if (!GEMINI_API_KEY || !GEMINI_MODEL) {
      return unconfiguredHealth(
        "google",
        "Google Gemini",
        "GEMINI_API_KEY (or GOOGLE_API_KEY)",
        "GEMINI_MODEL",
        GEMINI_MODEL,
        GEMINI_API_KEY,
        GEMINI_BASE_URL,
        "GEMINI_BASE_URL",
      );
    }
    if (!isValidHttpUrl(GEMINI_BASE_URL) || !isValidHttpUrl(GEMINI_NATIVE_BASE_URL)) {
      return unconfiguredHealth(
        "google",
        "Google Gemini",
        "GEMINI_API_KEY (or GOOGLE_API_KEY)",
        "GEMINI_MODEL",
        GEMINI_MODEL,
        GEMINI_API_KEY,
        GEMINI_BASE_URL,
        "GEMINI_BASE_URL",
      );
    }

    const result = await probeUrl(`${GEMINI_NATIVE_BASE_URL}/models?pageSize=1000`, {
      headers: { "x-goog-api-key": GEMINI_API_KEY },
      timeoutMs: 10000,
      secrets: [GEMINI_API_KEY],
    });
    const latencyMs = Date.now() - started;
    if (!result.ok) {
      let detail = detailForProbeFailure("Gemini model catalog", result);
      if (result.status === 400 || result.status === 401 || result.status === 403) {
        detail = "Gemini authentication failed. Check GEMINI_API_KEY on the server.";
      }
      return {
        id: "google",
        label: "Google Gemini",
        configured: true,
        ok: false,
        model: GEMINI_MODEL,
        detail,
        latencyMs,
        keyEnv: "GEMINI_API_KEY",
        modelEnv: "GEMINI_MODEL",
        authValidated: false,
      };
    }

    const json = result.json as { models?: Array<{ name?: string }> } | undefined;
    const names = (json?.models ?? [])
      .map((item) => (typeof item?.name === "string" ? item.name.replace(/^models\//, "") : ""))
      .filter(Boolean);
    const configured = GEMINI_MODEL.replace(/^models\//, "");
    if (names.length === 0) {
      return {
        id: "google",
        label: "Google Gemini",
        configured: true,
        ok: false,
        model: GEMINI_MODEL,
        detail: "Gemini model catalog returned an unexpected response",
        latencyMs,
        keyEnv: "GEMINI_API_KEY",
        modelEnv: "GEMINI_MODEL",
        authValidated: true,
      };
    }
    if (!names.includes(configured)) {
      return {
        id: "google",
        label: "Google Gemini",
        configured: true,
        ok: false,
        model: GEMINI_MODEL,
        detail: `Model "${GEMINI_MODEL}" is not listed for this Gemini API key. Check GEMINI_MODEL.`,
        latencyMs,
        keyEnv: "GEMINI_API_KEY",
        modelEnv: "GEMINI_MODEL",
        authValidated: true,
      };
    }
    return {
      id: "google",
      label: "Google Gemini",
      configured: true,
      ok: true,
      model: GEMINI_MODEL,
      detail: `${GEMINI_MODEL} listed · key verified`,
      latencyMs,
      keyEnv: "GEMINI_API_KEY",
      modelEnv: "GEMINI_MODEL",
      authValidated: true,
    };
  },
  async listModels() {
    return [modelInfo("google", "Google Gemini", GEMINI_MODEL, { verified: false })];
  },
  async supportsThinking() {
    return false;
  },
};

const legacyOpenAiProvider: ProviderDefinition = {
  id: "openai",
  label: "OpenAI-compatible",
  keyEnv: "LLM_API_KEY",
  modelEnv: "LLM_MODEL",
  model: LLM_MODEL,
  configured: Boolean(LLM_API_KEY && LLM_MODEL && isValidHttpUrl(LLM_BASE_URL)),
  streamChat(options) {
    return streamOpenAiCompatible(legacyOpenAiConfig, options);
  },
  async check() {
    const started = Date.now();
    if (!LLM_API_KEY || !LLM_MODEL || !isValidHttpUrl(LLM_BASE_URL)) {
      return unconfiguredHealth(
        "openai",
        "OpenAI-compatible",
        "LLM_API_KEY",
        "LLM_MODEL",
        LLM_MODEL,
        LLM_API_KEY,
        LLM_BASE_URL,
        "LLM_BASE_URL",
      );
    }
    const openRouter = LLM_BASE_URL.includes("openrouter.ai");
    const url = openRouter ? `${LLM_BASE_URL}/auth/key` : `${LLM_BASE_URL}/models`;
    const result = await probeUrl(url, {
      headers: providerRequestHeaders(legacyOpenAiConfig, false),
      timeoutMs: 10000,
      secrets: [LLM_API_KEY],
    });
    const latencyMs = Date.now() - started;
    if (!result.ok) {
      return {
        id: "openai",
        label: "OpenAI-compatible",
        configured: true,
        ok: false,
        model: LLM_MODEL,
        detail: detailForProbeFailure("OpenAI-compatible endpoint", result),
        latencyMs,
        keyEnv: "LLM_API_KEY",
        modelEnv: "LLM_MODEL",
        authValidated: false,
      };
    }
    return {
      id: "openai",
      label: "OpenAI-compatible",
      configured: true,
      ok: true,
      model: LLM_MODEL,
      detail: openRouter ? `${LLM_MODEL} · key verified` : `${LLM_MODEL} listed`,
      latencyMs,
      keyEnv: "LLM_API_KEY",
      modelEnv: "LLM_MODEL",
      ...(openRouter ? { authValidated: true } : { authValidated: false }),
    };
  },
  async listModels() {
    return [modelInfo("openai", "OpenAI-compatible", LLM_MODEL, { verified: false })];
  },
  async supportsThinking() {
    return false;
  },
};

const PROVIDERS: Record<GatewayProviderId, ProviderDefinition> = {
  "ollama-cloud": ollamaProvider,
  nvidia: nvidiaProvider,
  huggingface: huggingFaceProvider,
  google: googleProvider,
  openai: legacyOpenAiProvider,
};

export function getProvider(id: GatewayProviderId): ProviderDefinition | undefined {
  return PROVIDERS[id];
}

/** Providers in configured gateway order (includes unconfigured entries for health). */
export function orderedProviders(): ProviderDefinition[] {
  return AI_PROVIDER_ORDER.map((id) => PROVIDERS[id]).filter(Boolean);
}

export function configuredProviders(): ProviderDefinition[] {
  return orderedProviders().filter((provider) => provider.configured);
}
