import type {
  ChatHistoryItem,
  ChatSessionModelFunction,
  LlamaChatSession,
  LlamaContext,
} from "node-llama-cpp";
import { EMBEDDED_MODEL_NAME } from "./config";
import { getEmbeddedEngine } from "./embedded";
import { SYSTEM_PROMPT } from "./prompt";
import { TOOLS, TOOL_MAP, toolTitle } from "./tools";
import type { AgentEvent } from "./types";

/**
 * Embedded mode: llama.cpp runs inside the Next.js server process. Unlike the
 * Ollama/OpenAI paths, function calling is handled by node-llama-cpp itself, so
 * the tool loop lives here rather than in agent.ts.
 *
 * The model is Qwen3.5, which uses ChatML and the <tool_call> format. Its
 * wrapper learns the tool schemas from our OpenAI-style JSON schemas and uses
 * a grammar to keep generated arguments valid.
 */
export async function runEmbeddedAgent({
  history,
  emit,
  signal,
}: {
  model?: string;
  history: { role: "user" | "assistant"; content: string }[];
  emit: (event: AgentEvent) => void;
  signal?: AbortSignal;
}): Promise<void> {
  const latest = history[history.length - 1];
  if (!latest || latest.role !== "user") {
    emit({ type: "error", message: "The last message must be from the user." });
    emit({ type: "done" });
    return;
  }

  let context: LlamaContext | undefined;
  let session: LlamaChatSession | undefined;
  try {
    const [{ model }, llama] = await Promise.all([
      getEmbeddedEngine(),
      import("node-llama-cpp"),
    ]);

    if (signal?.aborted) return;

    context = await model.createContext({ contextSize: 16384 });

    const chatWrapper = new llama.QwenChatWrapper({
      variation: /qwen(?:3[._-]?5|35)/i.test(EMBEDDED_MODEL_NAME) ? "3.5" : "3",
      thoughts: "discourage",
    });

    const prior = history.slice(0, -1);
    const chatHistory: ChatHistoryItem[] = [
      { type: "system", text: SYSTEM_PROMPT },
      ...prior.map((message): ChatHistoryItem =>
        message.role === "user"
          ? { type: "user", text: message.content }
          : { type: "model", response: [message.content] },
      ),
    ];
    session = new llama.LlamaChatSession({
      contextSequence: context.getSequence(),
      chatWrapper,
    });
    session.setChatHistory(chatHistory);

    const attempted = new Map<string, string>();
    const duplicateCounts = new Map<string, number>();
    let called = 0;
    let attempts = 0;
    let lastFocusedSource: string | undefined;
    let lastBuiltColor: string | undefined;
    let rendered = false;
    const functions: Record<string, ChatSessionModelFunction> = {};
    // Tool schemas are plain JSON Schema objects. Narrow the generic helper
    // signature so the dynamic schema does not force a union parameter type.
    const defineFunction = llama.defineChatSessionFunction as unknown as (
      definition: {
        description?: string;
        params?: Record<string, unknown>;
        handler: (params: unknown) => unknown | Promise<unknown>;
      },
    ) => ChatSessionModelFunction;

    for (const tool of TOOLS) {
      functions[tool.name] = defineFunction({
        description: tool.description,
        params: tool.parameters,
        handler: async (params: unknown) => {
          attempts += 1;
          // Hard stop for small models that get trapped in a tool loop. Each
          // attempt counts, including duplicates and rejected calls.
          if (attempts > 12) {
            throw new Error(
              "The agent tried too many tool calls in one turn. Stopping before it loops. Please ask a narrower question.",
            );
          }

          const args = (params ?? {}) as Record<string, unknown>;
          const id = `call-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
          const title = toolTitle(tool.name, args);
          const signature = `${tool.name}:${JSON.stringify(args)}`;

          if (attempted.has(signature)) {
            const repeats = (duplicateCounts.get(signature) ?? 0) + 1;
            duplicateCounts.set(signature, repeats);
            if (repeats >= 2) {
              throw new Error(
                `The agent repeated ${tool.name} with identical arguments. Stopped to avoid an endless loop; try a more specific prompt.`,
              );
            }
            emit({ type: "tool_start", id, name: tool.name, title, args });
            emit({
              type: "tool_end",
              id,
              name: tool.name,
              ok: false,
              summary: "Skipped duplicate call — use a different approach",
              durationMs: 0,
            });
            return JSON.stringify({
              error: `You already called ${tool.name} with these exact arguments. Previous result: ${attempted.get(signature)}. Do not repeat it: use a different query, a different tool, or answer with the data you already have.`,
            });
          }

          if (called >= 8) {
            throw new Error(
              "Tool-call budget exhausted. Answer with the data you already have or narrow the request.",
            );
          }
          called += 1;

          if (signal?.aborted) return JSON.stringify({ error: "The user stopped this request." });

          emit({ type: "tool_start", id, name: tool.name, title, args });
          const started = Date.now();
          try {
            const result = await tool.run(args);
            const durationMs = Date.now() - started;
            attempted.set(signature, result.summary);
            if (tool.name === "focus_structure") {
              const content = result.content as { source?: unknown };
              if (typeof content.source === "string") lastFocusedSource = content.source;
            } else if (tool.name === "build_structure") {
              const content = result.content as { source?: unknown; recommendedColor?: unknown };
              if (typeof content.source === "string") lastFocusedSource = content.source;
              if (typeof content.recommendedColor === "string") lastBuiltColor = content.recommendedColor;
            } else if (tool.name === "render_structure") {
              rendered = true;
            }
            emit({
              type: "tool_end",
              id,
              name: tool.name,
              ok: true,
              summary: result.summary,
              durationMs,
            });
            for (const artifact of result.artifacts ?? []) {
              emit({ type: "artifact", artifact });
            }
            return JSON.stringify(result.content).slice(0, 6000);
          } catch (error) {
            const durationMs = Date.now() - started;
            const message = error instanceof Error ? error.message : String(error);
            attempted.set(signature, `failed: ${message}`);
            emit({
              type: "tool_end",
              id,
              name: tool.name,
              ok: false,
              summary: message,
              durationMs,
            });
            return JSON.stringify({ error: message });
          }
        },
      });
    }

    await session.prompt(latest.content, {
      functions,
      documentFunctionParams: true,
      maxParallelFunctionCalls: 1,
      maxTokens: 1200,
      temperature: 0.2,
      topP: 0.9,
      signal,
      stopOnAbortSignal: true,
      onTextChunk: (delta) => {
        if (delta && !signal?.aborted) emit({ type: "text", delta });
      },
    });

    // Small models occasionally load a structure and forget the final render.
    // If the user explicitly asked for an image, build or visualization, make
    // sure one exists.
    const wantsImage =
      /\b(render|image|picture|visuali[sz]e|show|display|build|built|construct|create|generate|make|model)\b/i.test(
        latest.content,
      );
    if (!rendered && lastFocusedSource && wantsImage && !signal?.aborted) {
      const renderTool = TOOL_MAP.get("render_structure");
      if (renderTool) {
        const allowedColors = ["spectrum", "chain", "secondary", "bfactor", "grey", "rainbow"];
        const autoColor =
          lastBuiltColor && allowedColors.includes(lastBuiltColor)
            ? lastBuiltColor
            : lastFocusedSource.startsWith("alphafold:")
              ? "bfactor"
              : "spectrum";
        const args = {
          source: lastFocusedSource,
          style: /\bsurface\b/i.test(latest.content) ? "surface" : "cartoon",
          color: autoColor,
          views: /\b(quad|four angles|multiple angles)\b/i.test(latest.content) ? "quad" : "front",
          background: "white",
          highlight_ligands: /\b(ligand|drug|inhibitor|bound|complex)\b/i.test(latest.content),
        };
        const id = `auto-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        emit({
          type: "tool_start",
          id,
          name: "render_structure",
          title: toolTitle("render_structure", args),
          args,
        });
        const started = Date.now();
        try {
          const result = await renderTool.run(args);
          emit({
            type: "tool_end",
            id,
            name: "render_structure",
            ok: true,
            summary: result.summary,
            durationMs: Date.now() - started,
          });
          for (const artifact of result.artifacts ?? []) {
            emit({ type: "artifact", artifact });
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          emit({
            type: "tool_end",
            id,
            name: "render_structure",
            ok: false,
            summary: message,
            durationMs: Date.now() - started,
          });
        }
      }
    }

    if (!signal?.aborted) emit({ type: "done" });
  } catch (error) {
    if (signal?.aborted) return;
    const message = error instanceof Error ? error.message : String(error);
    emit({ type: "error", message });
    emit({ type: "done" });
  } finally {
    if (session) {
      try {
        session.dispose();
      } catch {
        /* already disposed */
      }
    }
    if (context) {
      try {
        await context.dispose();
      } catch {
        /* already disposed */
      }
    }
  }
}
