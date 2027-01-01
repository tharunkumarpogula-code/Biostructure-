import { usageStore } from "../ai/usage";
import { BIO_CACHE_MAX_ENTRIES, BIO_CACHE_TTL_MS, NCBI_MIN_INTERVAL_MS } from "../config";
import type { Artifact, EvidenceRecord } from "../types";

export interface ToolResult {
  /** One-line human readable description shown in the agent trace. */
  summary: string;
  /** Structured payload returned to the model (will be JSON encoded). */
  content: unknown;
  /** Visual payloads pushed to the studio panel. */
  artifacts?: Artifact[];
}

/** Snapshot of what the live workbench currently has mounted. */
export interface ViewportContext {
  source?: string;
  label?: string;
  stage?: "original" | "modified";
}

export interface ToolContext {
  viewports?: { A?: ViewportContext; B?: ViewportContext };
  activeKey?: "A" | "B";
  activeSource?: string;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  run: (args: Record<string, unknown>, context?: ToolContext) => Promise<ToolResult>;
}

interface CacheEntry {
  expiresAt: number;
  value: unknown;
}

const CACHEABLE_HOST_SUFFIXES = [
  "uniprot.org",
  "rcsb.org",
  "ebi.ac.uk",
  "ncbi.nlm.nih.gov",
];

const globalCache = globalThis as typeof globalThis & {
  __bioStructureJsonCache?: Map<string, CacheEntry>;
};
const jsonCache = globalCache.__bioStructureJsonCache ?? new Map<string, CacheEntry>();
globalCache.__bioStructureJsonCache = jsonCache;

function hostOf(url: string): string {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return "";
  }
}

function isCacheable(url: string, method: string): boolean {
  if (BIO_CACHE_TTL_MS <= 0) return false;
  const host = hostOf(url);
  if (!host) return false;
  const trusted = CACHEABLE_HOST_SUFFIXES.some(
    (suffix) => host === suffix || host.endsWith(`.${suffix}`),
  );
  if (!trusted) return false;
  if (method === "GET") return true;
  // RCSB search (query API) and GraphQL use POST with deterministic JSON bodies.
  return method === "POST" && (host === "search.rcsb.org" || host === "data.rcsb.org");
}

function evictCacheIfNeeded() {
  const now = Date.now();
  for (const [key, entry] of jsonCache) {
    if (entry.expiresAt <= now) jsonCache.delete(key);
  }
  while (jsonCache.size >= BIO_CACHE_MAX_ENTRIES) {
    const oldest = jsonCache.keys().next().value;
    if (oldest === undefined) break;
    jsonCache.delete(oldest);
  }
  usageStore.setCacheEntries(jsonCache.size);
}

let ncbiQueue: Promise<void> = Promise.resolve();
let lastNcbiRequestAt = 0;

/** Serialize NCBI E-utilities calls to <= 2.5 requests/sec (no API key). */
async function throttleNcbi(): Promise<void> {
  if (NCBI_MIN_INTERVAL_MS <= 0) return;
  const previous = ncbiQueue;
  let release!: () => void;
  ncbiQueue = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    const wait = lastNcbiRequestAt + NCBI_MIN_INTERVAL_MS - Date.now();
    if (wait > 0) await new Promise<void>((resolve) => setTimeout(resolve, wait));
    lastNcbiRequestAt = Date.now();
  } finally {
    release();
  }
}

async function prepareRequest(url: string, rest: RequestInit): Promise<void> {
  if (hostOf(url) === "eutils.ncbi.nlm.nih.gov") {
    await throttleNcbi();
  }
  if (rest.signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }
}

export async function fetchJson<T>(
  url: string,
  init: RequestInit & { timeout?: number; cacheTtlMs?: number } = {},
): Promise<T> {
  const { timeout = 20000, cacheTtlMs = BIO_CACHE_TTL_MS, ...rest } = init;
  const method = (rest.method ?? "GET").toUpperCase();
  const host = hostOf(url) || "upstream";
  const cacheable = cacheTtlMs > 0 && isCacheable(url, method);
  const cacheKey = cacheable
    ? `${method} ${url} ${typeof rest.body === "string" ? rest.body : ""}`
    : "";

  if (cacheable) {
    const cached = jsonCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      jsonCache.delete(cacheKey);
      jsonCache.set(cacheKey, cached);
      usageStore.recordCache(true);
      usageStore.setCacheEntries(jsonCache.size);
      return structuredClone(cached.value) as T;
    }
    if (cached) jsonCache.delete(cacheKey);
    usageStore.recordCache(false);
  }

  await prepareRequest(url, rest);
  const response = await fetch(url, {
    ...rest,
    headers: {
      Accept: "application/json",
      "User-Agent": "BioStructure/1.0 (scientific research agent)",
      ...(rest.body ? { "Content-Type": "application/json" } : {}),
      ...(rest.headers ?? {}),
    },
    cache: "no-store",
    signal: AbortSignal.timeout(timeout),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    const hint = body ? ` — ${body.slice(0, 220).replace(/\s+/g, " ")}` : "";
    throw new Error(`${host} responded ${response.status}${hint}`);
  }

  const data = (await response.json()) as T;
  if (cacheable) {
    evictCacheIfNeeded();
    jsonCache.set(cacheKey, {
      expiresAt: Date.now() + cacheTtlMs,
      value: structuredClone(data),
    });
    usageStore.setCacheEntries(jsonCache.size);
  }
  return data;
}

export async function fetchText(
  url: string,
  init: RequestInit & { timeout?: number } = {},
): Promise<string> {
  const { timeout = 30000, ...rest } = init;
  const host = hostOf(url) || "upstream";
  await prepareRequest(url, rest);
  const response = await fetch(url, {
    ...rest,
    headers: {
      Accept: "text/plain, */*",
      "User-Agent": "BioStructure/1.0 (scientific research agent)",
      ...(rest.body ? { "Content-Type": "application/json" } : {}),
      ...(rest.headers ?? {}),
    },
    cache: "no-store",
    signal: AbortSignal.timeout(timeout),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    const hint = body ? ` — ${body.slice(0, 220).replace(/\s+/g, " ")}` : "";
    throw new Error(`${host} responded ${response.status}${hint}`);
  }
  return response.text();
}

export function evidence(record: EvidenceRecord): Artifact {
  return {
    kind: "evidence",
    id: `ev-${record.database.toLowerCase().replace(/\s+/g, "-")}-${record.id}`,
    record,
  };
}

export function str(value: unknown, fallback = ""): string {
  if (value === null || value === undefined) return fallback;
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return fallback;
}

export function num(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && !Number.isNaN(Number(value))) {
    return Number(value);
  }
  return undefined;
}

export function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1)}…`;
}

export function errMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
