import { AI_RATE_LIMIT_PER_MINUTE } from "../config";

const WINDOW_MS = 60_000;
const MAX_TRACKED_CLIENTS = 5000;

const globalBuckets = globalThis as typeof globalThis & {
  __bioStructureRateLimit?: Map<string, number[]>;
};
const buckets = globalBuckets.__bioStructureRateLimit ?? new Map<string, number[]>();
globalBuckets.__bioStructureRateLimit = buckets;

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
  resetAt: number;
}

/** Fixed-window per-client limiter. Set AI_RATE_LIMIT_PER_MINUTE=0 to disable. */
export function checkRateLimit(clientKey: string, now = Date.now()): RateLimitResult {
  const limit = AI_RATE_LIMIT_PER_MINUTE;
  if (limit <= 0) {
    return { allowed: true, limit: 0, remaining: 0, retryAfterSeconds: 0, resetAt: now + WINDOW_MS };
  }

  let hits = buckets.get(clientKey);
  if (!hits) {
    if (buckets.size >= MAX_TRACKED_CLIENTS) {
      const oldest = buckets.keys().next().value;
      if (oldest !== undefined) buckets.delete(oldest);
    }
    hits = [];
    buckets.set(clientKey, hits);
  }

  const cutoff = now - WINDOW_MS;
  while (hits.length > 0 && hits[0] <= cutoff) hits.shift();

  if (hits.length >= limit) {
    const resetAt = hits[0] + WINDOW_MS;
    return {
      allowed: false,
      limit,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((resetAt - now) / 1000)),
      resetAt,
    };
  }

  hits.push(now);
  return {
    allowed: true,
    limit,
    remaining: Math.max(0, limit - hits.length),
    retryAfterSeconds: 0,
    resetAt: hits[0] + WINDOW_MS,
  };
}

export function clientKeyFromRequest(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first.slice(0, 80);
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp.slice(0, 80);
  return "anonymous";
}
