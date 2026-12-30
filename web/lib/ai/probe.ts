import { extractErrorDetail, redactSecrets } from "./http";

export interface ProbeResult {
  ok: boolean;
  status?: number;
  json?: unknown;
  text?: string;
  detail: string;
  latencyMs: number;
  timedOut?: boolean;
  networkError?: boolean;
}

/**
 * Read-only availability probe for provider health checks. Uses a single
 * attempt with a hard timeout and never logs or returns credentials.
 */
export async function probeUrl(
  url: string,
  options: { headers?: Record<string, string>; timeoutMs?: number; secrets?: string[] } = {},
): Promise<ProbeResult> {
  const started = Date.now();
  const timeoutMs = options.timeoutMs ?? 10000;
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        ...(options.headers ?? {}),
      },
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text().catch(() => "");
    const latencyMs = Date.now() - started;
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        detail: extractErrorDetail(text, options.secrets) || `HTTP ${response.status}`,
        latencyMs,
      };
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      /* caller can inspect text if the endpoint is not JSON */
    }
    return {
      ok: true,
      status: response.status,
      json,
      text: redactSecrets(text, options.secrets).slice(0, 400),
      detail: `HTTP ${response.status}`,
      latencyMs,
    };
  } catch (error) {
    const latencyMs = Date.now() - started;
    const name = error instanceof Error ? error.name : "";
    const timedOut = name === "TimeoutError" || name === "AbortError";
    return {
      ok: false,
      timedOut,
      networkError: !timedOut,
      detail: timedOut
        ? `no response within ${Math.max(1, Math.round(timeoutMs / 1000))}s`
        : redactSecrets(error instanceof Error ? error.message : String(error), options.secrets),
      latencyMs,
    };
  }
}
