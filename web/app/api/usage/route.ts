import { connection } from "next/server";
import { gatewayConfigSummary } from "@/lib/ai/gateway";
import { usageStore } from "@/lib/ai/usage";
import {
  AI_RATE_LIMIT_PER_MINUTE,
  BIO_CACHE_MAX_ENTRIES,
  BIO_CACHE_TTL_MS,
} from "@/lib/config";

/**
 * Operator-facing, credential-safe usage and configuration summary. It contains
 * model/provider names and counters, never prompts, API keys or client data.
 * Counters are per server process and reset when the instance restarts.
 */
export async function GET() {
  await connection();
  const snapshot = usageStore.snapshot();
  const gateway = gatewayConfigSummary();
  return Response.json({
    ...snapshot,
    config: {
      providerOrder: gateway.order,
      providers: gateway.providers,
      rateLimit: {
        perMinute: AI_RATE_LIMIT_PER_MINUTE,
        scope: "per client IP, in-memory per server process",
      },
      databaseCache: {
        ttlSeconds: Math.round(BIO_CACHE_TTL_MS / 1000),
        maxEntries: BIO_CACHE_MAX_ENTRIES,
      },
    },
  });
}
