import { AI_PROVIDER_ORDER } from "../config";
import type { GatewayProviderId, LlmProvider } from "../config";
import type { LlmChunk, LlmMessage, LlmUsage } from "../llm-types";
import type { ModelInfo } from "../types";
import { AiGatewayError, errorKind, isAbortError, safeErrorMessage } from "./errors";
import {
  configuredProviders,
  getProvider,
  orderedProviders,
  selectionId,
} from "./providers";
import type { ProviderDefinition, ProviderHealth } from "./providers";
import { usageStore } from "./usage";

export const LLM_PROVIDER: LlmProvider = "gateway";
export const LLM_LABEL = "AI Gateway";

export interface LlmHealth {
  ok: boolean;
  provider: "gateway";
  label: string;
  model: string;
  detail?: string;
  providers: ProviderHealth[];
  configuredProviders: number;
  healthyProviders: number;
}

interface ResolvedSelection {
  provider: ProviderDefinition;
  model: string;
}

/** First configured provider/model in gateway order, as a namespaced id. */
export function defaultGatewayModel(): string {
  const first = configuredProviders()[0];
  return first ? selectionId(first.id, first.model) : "";
}

export const DEFAULT_MODEL = defaultGatewayModel();

function findSelection(raw: string): ResolvedSelection | undefined {
  const separator = raw.indexOf("::");
  if (separator > 0) {
    const providerId = raw.slice(0, separator) as GatewayProviderId;
    const model = raw.slice(separator + 2).trim();
    const provider = getProvider(providerId);
    if (!provider || !provider.configured || !model) return undefined;
    return provider.model === model ? { provider, model } : undefined;
  }
  const provider = configuredProviders().find((item) => item.model === raw);
  return provider ? { provider, model: provider.model } : undefined;
}

function resolveCandidates(requested?: string): ResolvedSelection[] {
  const configured = configuredProviders();
  if (configured.length === 0) {
    throw new AiGatewayError(
      "config",
      "No AI providers are configured. Set at least one provider key and model on the server: OLLAMA_API_KEY + OLLAMA_MODEL, NVIDIA_API_KEY + NVIDIA_MODEL, HF_TOKEN + HF_MODEL, or GEMINI_API_KEY + GEMINI_MODEL.",
    );
  }

  const raw = (requested ?? "").trim();
  let selected: ResolvedSelection | undefined;
  if (raw) {
    selected = findSelection(raw);
    if (!selected && raw.includes("::")) {
      const separator = raw.indexOf("::");
      const providerId = raw.slice(0, separator) as GatewayProviderId;
      const model = raw.slice(separator + 2).trim() || "unset";
      const provider = getProvider(providerId);
      if (!provider) {
        throw new AiGatewayError("config", `Unknown AI provider in model selection: "${providerId}".`);
      }
      if (!provider.configured) {
        throw new AiGatewayError(
          "config",
          `${provider.label} is not configured on the server. Set ${provider.keyEnv} and ${provider.modelEnv}.`,
        );
      }
      throw new AiGatewayError(
        "config",
        `Model "${model}" is not configured for ${provider.label}. Use the model picker or update ${provider.modelEnv}.`,
      );
    }
  }

  // Unknown bare model ids may be stale localStorage values. Fall back to the
  // server-configured default rather than forwarding arbitrary model ids.
  if (!selected) selected = { provider: configured[0], model: configured[0].model };

  const candidates: ResolvedSelection[] = [selected];
  for (const provider of configured) {
    if (provider.id !== selected.provider.id) {
      candidates.push({ provider, model: provider.model });
    }
  }
  return candidates;
}

function mergeUsage(previous: LlmUsage | undefined, next: LlmUsage): LlmUsage {
  const promptTokens = next.promptTokens ?? previous?.promptTokens;
  const completionTokens = next.completionTokens ?? previous?.completionTokens;
  const totalTokens = next.totalTokens ?? previous?.totalTokens;
  return {
    ...(promptTokens !== undefined ? { promptTokens } : {}),
    ...(completionTokens !== undefined ? { completionTokens } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
  };
}

/**
 * Stream from the selected provider. If a provider fails before emitting any
 * output, the gateway transparently tries the remaining configured providers
 * in `AI_PROVIDER_ORDER`. Once text/tool output has been emitted, errors are
 * surfaced instead of retrying to avoid duplicating partial answers.
 */
export async function* streamChat(options: {
  model?: string;
  messages: LlmMessage[];
  tools?: unknown[];
  signal?: AbortSignal;
}): AsyncGenerator<LlmChunk> {
  const candidates = resolveCandidates(options.model);
  const failures: Array<{ provider: string; kind: string; message: string }> = [];

  for (let index = 0; index < candidates.length; index += 1) {
    const { provider, model } = candidates[index];
    const fallback = index > 0;
    const startedAt = Date.now();
    let emitted = false;
    let usage: LlmUsage | undefined;

    try {
      const stream = provider.streamChat({
        model,
        messages: options.messages,
        tools: options.tools,
        signal: options.signal,
      });

      for await (const chunk of stream) {
        if (chunk.usage) usage = mergeUsage(usage, chunk.usage);
        if (chunk.error) {
          throw new AiGatewayError("bad_response", chunk.error, { provider: provider.id });
        }
        const meaningful = Boolean(
          chunk.message?.content ||
            chunk.message?.thinking ||
            chunk.message?.tool_calls?.length,
        );
        if (!emitted) {
          // Hold back done-only chunks until we know the provider produced
          // actual content or tool calls, so empty replies can fall back.
          if (!meaningful) continue;
          emitted = true;
        }
        yield chunk;
      }

      if (!emitted) {
        throw new AiGatewayError(
          "bad_response",
          `${provider.label} returned an empty response.`,
          { provider: provider.id },
        );
      }

      usageStore.recordCall({
        provider: provider.id,
        model,
        ok: true,
        durationMs: Date.now() - startedAt,
        fallback,
        usage,
      });
      return;
    } catch (error) {
      if (options.signal?.aborted || isAbortError(error)) {
        if (isAbortError(error)) throw error;
        throw new DOMException("Aborted", "AbortError");
      }

      const kind = errorKind(error);
      const message = safeErrorMessage(error, `${provider.label} failed.`);
      usageStore.recordCall({
        provider: provider.id,
        model,
        ok: false,
        kind,
        error: message,
        durationMs: Date.now() - startedAt,
        fallback,
      });
      console.error(
        `[ai-gateway] provider failed provider=${provider.id} kind=${kind} model=${model}`,
      );

      if (emitted) throw error;

      failures.push({ provider: provider.label, kind, message });
      const next = candidates[index + 1];
      if (!next) {
        if (candidates.length === 1) throw error;
        const summary = failures
          .map((failure) => `${failure.provider}: ${failure.message}`)
          .join("; ")
          .slice(0, 700);
        throw new AiGatewayError(
          "unavailable",
          `All configured AI providers failed. ${summary}`,
          { provider: provider.id },
        );
      }

      usageStore.recordFallbackAttempt();
      console.error(`[ai-gateway] falling back from=${provider.id} to=${next.provider.id} kind=${kind}`);
    }
  }
}

export async function listModels(): Promise<{
  models: ModelInfo[];
  defaultModel: string;
  warnings?: string[];
}> {
  const providers = configuredProviders();
  if (providers.length === 0) {
    throw new AiGatewayError(
      "config",
      "No AI providers are configured. Set at least one provider key and model on the server.",
    );
  }

  const models: ModelInfo[] = [];
  const warnings: string[] = [];
  for (const provider of providers) {
    try {
      const list = await provider.listModels();
      if (list.length > 0) models.push(...list);
      else warnings.push(`${provider.label}: no model reported`);
    } catch (error) {
      warnings.push(`${provider.label}: ${safeErrorMessage(error)}`);
    }
  }

  if (models.length === 0) {
    throw new AiGatewayError(
      "config",
      warnings.join("; ") || "No AI models are configured on the server.",
    );
  }

  return {
    models,
    defaultModel: models[0].name,
    ...(warnings.length ? { warnings } : {}),
  };
}

export async function supportsThinking(selection: string): Promise<boolean> {
  const selected = findSelection(selection.trim());
  if (!selected) return false;
  return selected.provider.supportsThinking(selected.model);
}

/** Lightweight health probe used by the header lamps and /api/health. */
export async function checkLlm(): Promise<LlmHealth> {
  const providers = orderedProviders();
  const checks = await Promise.all(
    providers.map(async (provider): Promise<ProviderHealth> => {
      try {
        return await provider.check();
      } catch (error) {
        return {
          id: provider.id,
          label: provider.label,
          configured: provider.configured,
          ok: false,
          model: provider.model || "unset",
          detail: safeErrorMessage(error, `${provider.label} health check failed.`),
          latencyMs: 0,
          keyEnv: provider.keyEnv,
          modelEnv: provider.modelEnv,
        };
      }
    }),
  );

  const configured = checks.filter((item) => item.configured);
  const healthy = configured.filter((item) => item.ok);
  const ok = healthy.length > 0;
  const model = healthy[0]
    ? selectionId(healthy[0].id, healthy[0].model)
    : defaultGatewayModel() || "unset";

  let detail: string;
  if (configured.length === 0) {
    detail =
      "No AI providers configured. Set OLLAMA_API_KEY + OLLAMA_MODEL, NVIDIA_API_KEY + NVIDIA_MODEL, HF_TOKEN + HF_MODEL, or GEMINI_API_KEY + GEMINI_MODEL.";
  } else if (ok) {
    const unavailable = configured
      .filter((item) => !item.ok)
      .map((item) => `${item.label} unavailable`);
    detail = `${healthy.length}/${configured.length} provider${configured.length === 1 ? "" : "s"} ready${
      unavailable.length ? ` (${unavailable.join(", ")})` : ""
    }`;
  } else {
    detail = `All configured providers unavailable: ${configured
      .map((item) => `${item.label}: ${item.detail}`)
      .join("; ")}`;
  }

  return {
    ok,
    provider: "gateway",
    label: LLM_LABEL,
    model,
    detail: detail.slice(0, 700),
    providers: checks,
    configuredProviders: configured.length,
    healthyProviders: healthy.length,
  };
}

/** Non-secret configuration summary for /api/usage and diagnostics. */
export function gatewayConfigSummary() {
  return {
    order: [...AI_PROVIDER_ORDER],
    providers: orderedProviders().map((provider) => ({
      id: provider.id,
      label: provider.label,
      configured: provider.configured,
      model: provider.model || "unset",
      keyEnv: provider.keyEnv,
      modelEnv: provider.modelEnv,
    })),
  };
}
