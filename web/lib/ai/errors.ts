export type AiErrorKind =
  | "config"
  | "auth"
  | "model"
  | "usage"
  | "rate_limit"
  | "timeout"
  | "network"
  | "bad_response"
  | "server"
  | "request"
  | "unavailable";

export class AiGatewayError extends Error {
  readonly kind: AiErrorKind;
  readonly status?: number;
  readonly provider?: string;

  constructor(
    kind: AiErrorKind,
    message: string,
    options: { status?: number; provider?: string } = {},
  ) {
    super(message);
    this.name = "AiGatewayError";
    this.kind = kind;
    this.status = options.status;
    this.provider = options.provider;
  }
}

/** Errors from provider adapters carry a `kind`; treat unknown errors as bad responses. */
export function errorKind(error: unknown): string {
  if (error && typeof error === "object" && "kind" in error) {
    const value = (error as { kind?: unknown }).kind;
    if (typeof value === "string" && value) return value;
  }
  return "bad_response";
}

export function safeErrorMessage(error: unknown, fallback = "The AI provider failed."): string {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  const redacted = raw
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .replace(/([?&](?:key|api_key|token)=)[^&\s]+/gi, "$1[redacted]")
    .replace(/\s+/g, " ")
    .trim();
  return (redacted || fallback).slice(0, 320);
}

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}
