export interface AttemptControl {
  signal: AbortSignal;
  timedOut: () => boolean;
  cleanup: () => void;
}

export function abortError(signal?: AbortSignal): Error {
  if (signal?.reason instanceof Error) return signal.reason;
  return new DOMException("Aborted", "AbortError");
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError(signal));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError(signal));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function createAttempt(
  externalSignal: AbortSignal | undefined,
  timeoutMs: number,
  label: string,
): AttemptControl {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort(externalSignal.reason);
    else externalSignal.addEventListener("abort", onExternalAbort, { once: true });
  }

  const timeoutSeconds = Math.max(1, Math.round(timeoutMs / 1000));
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(
      new DOMException(`${label} request timed out after ${timeoutSeconds}s`, "TimeoutError"),
    );
  }, timeoutMs);

  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    },
  };
}

export function retryDelay(
  attempt: number,
  retryAfter: string | null,
  baseDelayMs = 1000,
  maxDelayMs = 15000,
): number {
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(seconds * 1000, maxDelayMs);
    }
    const date = Date.parse(retryAfter);
    if (Number.isFinite(date)) {
      return Math.min(Math.max(0, date - Date.now()), maxDelayMs);
    }
  }
  return Math.min(baseDelayMs * 2 ** attempt, maxDelayMs);
}

export function redactSecrets(value: string, secrets: string[] = []): string {
  let output = value;
  for (const secret of secrets) {
    if (secret) output = output.split(secret).join("[redacted]");
  }
  return output
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .replace(/([?&](?:key|api_key|token)=)[^&\s]+/gi, "$1[redacted]");
}

interface ErrorPayload {
  error?: string | { message?: string; code?: string; type?: string };
  message?: string;
  detail?: string;
}

export function extractErrorDetail(body: string, secrets: string[] = []): string {
  let detail = body.trim();
  try {
    const parsed = JSON.parse(body) as ErrorPayload;
    if (typeof parsed.error === "string") detail = parsed.error;
    else if (parsed.error && typeof parsed.error.message === "string") detail = parsed.error.message;
    else if (typeof parsed.detail === "string") detail = parsed.detail;
    else if (typeof parsed.message === "string") detail = parsed.message;
  } catch {
    /* keep the raw snippet */
  }
  return redactSecrets(detail, secrets).replace(/\s+/g, " ").trim().slice(0, 400);
}

export function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "the configured endpoint";
  }
}
