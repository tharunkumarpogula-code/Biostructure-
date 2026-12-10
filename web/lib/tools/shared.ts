import type { Artifact, EvidenceRecord } from "../types";

export interface ToolResult {
  /** One-line human readable description shown in the agent trace. */
  summary: string;
  /** Structured payload returned to the model (will be JSON encoded). */
  content: unknown;
  /** Visual payloads pushed to the studio panel. */
  artifacts?: Artifact[];
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  run: (args: Record<string, unknown>) => Promise<ToolResult>;
}

export async function fetchJson<T>(
  url: string,
  init: RequestInit & { timeout?: number } = {},
): Promise<T> {
  const { timeout = 20000, ...rest } = init;
  const response = await fetch(url, {
    ...rest,
    headers: {
      Accept: "application/json",
      "User-Agent": "BioAgent/1.0",
      ...(rest.body ? { "Content-Type": "application/json" } : {}),
      ...(rest.headers ?? {}),
    },
    cache: "no-store",
    signal: AbortSignal.timeout(timeout),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    const hint = body ? ` — ${body.slice(0, 220).replace(/\s+/g, " ")}` : "";
    throw new Error(`${new URL(url).host} responded ${response.status}${hint}`);
  }
  return (await response.json()) as T;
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
