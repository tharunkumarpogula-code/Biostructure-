import type { LlmUsage } from "../llm-types";

export interface ProviderUsageStats {
  attempts: number;
  successes: number;
  failures: number;
  /** Successful answers produced while this provider was used as a fallback. */
  fallbacks: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  totalLatencyMs: number;
  errorsByKind: Record<string, number>;
  lastError?: { kind: string; message: string; at: string };
  lastUsedAt?: string;
}

export interface UsageEvent {
  at: string;
  provider: string;
  model: string;
  ok: boolean;
  kind?: string;
  latencyMs: number;
  fallback: boolean;
  error?: string;
}

export interface UsageTotals {
  attempts: number;
  successes: number;
  failures: number;
  fallbacks: number;
  fallbackAttempts: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  totalLatencyMs: number;
}

export interface UsageSnapshot {
  startedAt: string;
  uptimeSeconds: number;
  totals: UsageTotals;
  providers: Record<string, ProviderUsageStats>;
  recent: UsageEvent[];
  cache: { hits: number; misses: number; entries: number };
}

interface UsageStore {
  startedAt: number;
  totals: UsageTotals;
  providers: Record<string, ProviderUsageStats>;
  recent: UsageEvent[];
  cache: { hits: number; misses: number; entries: number };
}

function emptyProviderStats(): ProviderUsageStats {
  return {
    attempts: 0,
    successes: 0,
    failures: 0,
    fallbacks: 0,
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    totalLatencyMs: 0,
    errorsByKind: {},
  };
}

function createStore(): UsageStore {
  return {
    startedAt: Date.now(),
    totals: {
      attempts: 0,
      successes: 0,
      failures: 0,
      fallbacks: 0,
      fallbackAttempts: 0,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      totalLatencyMs: 0,
    },
    providers: {},
    recent: [],
    cache: { hits: 0, misses: 0, entries: 0 },
  };
}

const globalStore = globalThis as typeof globalThis & {
  __bioStructureAiUsage?: UsageStore;
};
const store = globalStore.__bioStructureAiUsage ?? createStore();
globalStore.__bioStructureAiUsage = store;

function providerStats(provider: string): ProviderUsageStats {
  store.providers[provider] ??= emptyProviderStats();
  return store.providers[provider];
}

function addTokens(target: { promptTokens: number; completionTokens: number; totalTokens: number }, usage?: LlmUsage) {
  if (!usage) return;
  const prompt = Math.max(0, usage.promptTokens ?? 0);
  const completion = Math.max(0, usage.completionTokens ?? 0);
  const total = Math.max(0, usage.totalTokens ?? prompt + completion);
  target.promptTokens += prompt;
  target.completionTokens += completion;
  target.totalTokens += total;
}

export interface RecordCallInput {
  provider: string;
  model: string;
  ok: boolean;
  kind?: string;
  error?: string;
  durationMs: number;
  fallback?: boolean;
  usage?: LlmUsage;
}

export const usageStore = {
  recordCall(input: RecordCallInput): void {
    const at = new Date().toISOString();
    const latency = Math.max(0, Math.round(input.durationMs));
    const stats = providerStats(input.provider);

    stats.attempts += 1;
    stats.totalLatencyMs += latency;
    stats.lastUsedAt = at;
    store.totals.attempts += 1;
    store.totals.totalLatencyMs += latency;

    if (input.ok) {
      stats.successes += 1;
      store.totals.successes += 1;
      if (input.fallback) {
        stats.fallbacks += 1;
        store.totals.fallbacks += 1;
      }
      addTokens(stats, input.usage);
      addTokens(store.totals, input.usage);
    } else {
      const kind = input.kind ?? "bad_response";
      const message = (input.error ?? "Provider call failed").slice(0, 240);
      stats.failures += 1;
      store.totals.failures += 1;
      stats.errorsByKind[kind] = (stats.errorsByKind[kind] ?? 0) + 1;
      stats.lastError = { kind, message, at };
    }

    store.recent.push({
      at,
      provider: input.provider,
      model: input.model,
      ok: input.ok,
      ...(input.kind ? { kind: input.kind } : {}),
      latencyMs: latency,
      fallback: Boolean(input.fallback),
      ...(input.ok ? {} : { error: (input.error ?? "Provider call failed").slice(0, 200) }),
    });
    if (store.recent.length > 25) store.recent.splice(0, store.recent.length - 25);
  },

  recordFallbackAttempt(): void {
    store.totals.fallbackAttempts += 1;
  },

  recordCache(hit: boolean): void {
    if (hit) store.cache.hits += 1;
    else store.cache.misses += 1;
  },

  setCacheEntries(count: number): void {
    store.cache.entries = Math.max(0, count);
  },

  snapshot(): UsageSnapshot {
    const providers: Record<string, ProviderUsageStats> = {};
    for (const [id, stats] of Object.entries(store.providers)) {
      providers[id] = {
        ...stats,
        errorsByKind: { ...stats.errorsByKind },
        ...(stats.lastError ? { lastError: { ...stats.lastError } } : {}),
      };
    }
    return {
      startedAt: new Date(store.startedAt).toISOString(),
      uptimeSeconds: Math.round((Date.now() - store.startedAt) / 1000),
      totals: { ...store.totals },
      providers,
      recent: store.recent.map((event) => ({ ...event })),
      cache: { ...store.cache },
    };
  },

  resetForTests(): void {
    store.startedAt = Date.now();
    store.totals = {
      attempts: 0,
      successes: 0,
      failures: 0,
      fallbacks: 0,
      fallbackAttempts: 0,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      totalLatencyMs: 0,
    };
    store.providers = {};
    store.recent = [];
    store.cache = { hits: 0, misses: 0, entries: 0 };
  },
};
