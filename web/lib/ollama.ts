import type { ModelInfo } from "./types";

export const OLLAMA_URL = (process.env.OLLAMA_URL ?? "http://127.0.0.1:11434").replace(/\/$/, "");
export const DEFAULT_MODEL = process.env.OLLAMA_MODEL ?? "qwen3.5:4b";
export const PYMOL_URL = (process.env.PYMOL_URL ?? "http://127.0.0.1:8765").replace(/\/$/, "");

export interface OllamaToolCall {
  function: { name: string; arguments: Record<string, unknown> | string };
}

export interface OllamaMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_calls?: OllamaToolCall[];
}

export interface OllamaChunk {
  message?: {
    role?: string;
    content?: string;
    thinking?: string;
    tool_calls?: OllamaToolCall[];
  };
  done?: boolean;
  error?: string;
}

export function normalizeToolCalls(
  raw: OllamaToolCall[] | undefined,
): { name: string; arguments: Record<string, unknown> }[] {
  if (!raw?.length) return [];
  return raw.map((call) => {
    let args: Record<string, unknown> = {};
    const value = call.function?.arguments ?? {};
    if (typeof value === "string") {
      try {
        args = JSON.parse(value);
      } catch {
        args = {};
      }
    } else {
      args = value as Record<string, unknown>;
    }
    return { name: call.function?.name ?? "unknown", arguments: args ?? {} };
  });
}

const thinkingCache = new Map<string, boolean>();

/** Cached capability probe so we can disable slow reasoning on tool-capable models. */
export async function supportsThinking(model: string): Promise<boolean> {
  const cached = thinkingCache.get(model);
  if (cached !== undefined) return cached;
  try {
    const response = await fetch(`${OLLAMA_URL}/api/show`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model }),
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) throw new Error("show failed");
    const info = (await response.json()) as { capabilities?: string[] };
    const value = (info.capabilities ?? []).includes("thinking");
    thinkingCache.set(model, value);
    return value;
  } catch {
    thinkingCache.set(model, false);
    return false;
  }
}

/** Stream a /api/chat completion from a local Ollama instance. */
export async function* streamChat(options: {
  model: string;
  messages: OllamaMessage[];
  tools?: unknown[];
  signal?: AbortSignal;
}): AsyncGenerator<OllamaChunk> {
  const thinking = await supportsThinking(options.model);
  const response = await fetch(`${OLLAMA_URL}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: options.model,
      messages: options.messages,
      tools: options.tools,
      stream: true,
      keep_alive: "30m",
      ...(thinking ? { think: process.env.OLLAMA_THINK === "true" } : {}),
      options: { temperature: 0.15, top_p: 0.9, num_ctx: 16384 },
    }),
    signal: options.signal,
  });

  if (!response.ok || !response.body) {
    const detail = await response.text().catch(() => "");
    throw new Error(
      `Ollama returned ${response.status}. ${detail.slice(0, 300) || "Is the model pulled?"}`,
    );
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const chunk = JSON.parse(trimmed) as OllamaChunk;
        if (chunk.error) throw new Error(chunk.error);
        yield chunk;
      } catch (error) {
        if (error instanceof SyntaxError) continue;
        throw error;
      }
    }
  }
  if (buffer.trim()) {
    try {
      yield JSON.parse(buffer) as OllamaChunk;
    } catch {
      /* ignore trailing partial line */
    }
  }
}

interface OllamaTag {
  name: string;
  size?: number;
  details?: { parameter_size?: string };
}

/** List local models, flagging which ones advertise tool support. */
export async function listModels(): Promise<{ models: ModelInfo[]; defaultModel: string }> {
  const response = await fetch(`${OLLAMA_URL}/api/tags`, { cache: "no-store" });
  if (!response.ok) throw new Error(`Ollama unreachable (${response.status})`);
  const data = (await response.json()) as { models?: OllamaTag[] };
  const tags = data.models ?? [];

  const models = await Promise.all(
    tags.map(async (tag): Promise<ModelInfo> => {
      let supportsTools = false;
      try {
        const show = await fetch(`${OLLAMA_URL}/api/show`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model: tag.name }),
          cache: "no-store",
          signal: AbortSignal.timeout(4000),
        });
        if (show.ok) {
          const info = (await show.json()) as { capabilities?: string[] };
          supportsTools = (info.capabilities ?? []).includes("tools");
        }
      } catch {
        /* older Ollama builds do not return capabilities */
      }
      return {
        name: tag.name,
        parameterSize: tag.details?.parameter_size,
        size: tag.size,
        supportsTools,
      };
    }),
  );

  models.sort((a, b) => Number(b.supportsTools) - Number(a.supportsTools));
  const preferred =
    models.find((m) => m.name === DEFAULT_MODEL) ??
    models.find((m) => m.supportsTools && !m.name.includes("cloud")) ??
    models[0];

  return { models, defaultModel: preferred?.name ?? DEFAULT_MODEL };
}
