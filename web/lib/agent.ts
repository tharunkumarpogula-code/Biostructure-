import { DEFAULT_MODEL, normalizeToolCalls, streamChat } from "./llm";
import { buildClarificationFor } from "./build-intent";
import { SYSTEM_PROMPT } from "./prompt";
import type { LlmMessage } from "./llm";
import type { NormalizedToolCall } from "./ollama-cloud";
import { TOOL_MAP, TOOL_SCHEMAS, toolTitle } from "./tools";
import type { ToolContext } from "./tools/shared";
import type { AgentEvent } from "./types";

export { SYSTEM_PROMPT };

interface RunOptions {
  model?: string;
  history: { role: "user" | "assistant"; content: string }[];
  emit: (event: AgentEvent) => void;
  context?: ToolContext;
  signal?: AbortSignal;
}

const MAX_ROUNDS = 7;

/**
 * Describes the live workbench state to the model so phrases like "this
 * molecule" or "the current structure" resolve to the mounted viewport source.
 */
function workspaceStateNote(context?: ToolContext): string | null {
  const viewports = context?.viewports;
  if (!viewports) return null;
  const lines: string[] = [];
  for (const key of ["A", "B"] as const) {
    const item = viewports[key];
    if (!item?.source) {
      lines.push(`- Viewport ${key}: empty`);
      continue;
    }
    const stage =
      item.stage === "original"
        ? " — Stage 1 original"
        : item.stage === "modified"
          ? " — Stage 2 modified"
          : "";
    lines.push(
      `- Viewport ${key}${stage}: ${item.source}${item.label ? ` (${item.label})` : ""}`,
    );
  }
  const activeKey = context?.activeKey ?? "A";
  const activeSource =
    context?.activeSource || viewports[activeKey]?.source || viewports.A?.source || viewports.B?.source;
  return [
    "## Current workspace state (live from the UI)",
    ...lines,
    `Active viewport: ${activeKey}${activeSource ? ` (${activeSource})` : ""}.`,
    'Interpret "this molecule", "the current structure", "the displayed protein" as the active viewport source.',
    "After an edit_structure call, Viewport A holds the Stage 1 original and Viewport B holds the Stage 2 modified source (edited:<id>); the active viewport is Stage 2. Further edit requests apply to the active source, so a second edit builds on the already modified model. If the user names a different structure or the original, pass source explicitly.",
  ].join("\n");
}

export async function runAgent({ model = DEFAULT_MODEL, history, emit, context, signal }: RunOptions) {
  const latestUser = [...history].reverse().find((message) => message.role === "user");
  const clarification = latestUser ? buildClarificationFor(latestUser.content) : undefined;
  if (clarification) {
    emit({
      type: "text",
      delta:
        "I can build that. Tell me what you want specifically and I will show the 3D model clearly.",
    });
    emit({ type: "clarify", clarification });
    emit({ type: "done" });
    return;
  }

  const stateNote = workspaceStateNote(context);
  const messages: LlmMessage[] = [
    { role: "system", content: SYSTEM_PROMPT },
    ...(stateNote ? [{ role: "system" as const, content: stateNote }] : []),
    ...history.map((m) => ({ role: m.role, content: m.content }) as LlmMessage),
  ];
  const attempted = new Map<string, string>();

  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    if (signal?.aborted) return;

    let content = "";
    let toolCalls: NormalizedToolCall[] = [];

    const stream = streamChat({ model, messages, tools: TOOL_SCHEMAS, signal });
    for await (const chunk of stream) {
      const delta = chunk.message?.content ?? "";
      if (delta) {
        content += delta;
        emit({ type: "text", delta });
      }
      const thoughts = chunk.message?.thinking ?? "";
      if (thoughts) {
        emit({ type: "thinking", delta: thoughts });
      }
      const calls = normalizeToolCalls(chunk.message?.tool_calls);
      if (calls.length > 0) {
        toolCalls = calls;
      }
    }

    if (toolCalls.length === 0) {
      if (!content.trim()) {
        emit({
          type: "error",
          message:
            "The model returned an empty response. Try again, rephrase the request, or choose another configured model.",
        });
      }
      emit({ type: "done" });
      return;
    }

    messages.push({
      role: "assistant",
      content,
      tool_calls: toolCalls.map((call) => ({
        function: { name: call.name, arguments: call.arguments },
      })),
    });

    for (const call of toolCalls) {
      if (signal?.aborted) return;
      const id = `call-${round}-${call.name}-${Math.random().toString(36).slice(2, 7)}`;
      const title = toolTitle(call.name, call.arguments);
      const signature = `${call.name}:${JSON.stringify(call.arguments)}`;

      if (call.argumentError) {
        emit({ type: "tool_start", id, name: call.name, title, args: call.arguments });
        emit({
          type: "tool_end",
          id,
          name: call.name,
          ok: false,
          summary: call.argumentError,
          durationMs: 0,
        });
        messages.push({
          role: "tool",
          content: JSON.stringify({
            error: `${call.argumentError} The ${call.name} tool was not run; retry with a valid JSON object for its arguments.`,
          }),
        });
        continue;
      }

      if (attempted.has(signature)) {
        const previous = attempted.get(signature);
        emit({ type: "tool_start", id, name: call.name, title, args: call.arguments });
        emit({
          type: "tool_end",
          id,
          name: call.name,
          ok: false,
          summary: "Skipped duplicate call — use a different approach",
          durationMs: 0,
        });
        messages.push({
          role: "tool",
          content: JSON.stringify({
            error: `You already called ${call.name} with these exact arguments. Previous result: ${previous}. Do not repeat it: use a different query, a different tool, or answer with the data you already have.`,
          }),
        });
        continue;
      }

      emit({ type: "tool_start", id, name: call.name, title, args: call.arguments });

      const started = Date.now();
      const tool = TOOL_MAP.get(call.name);
      if (!tool) {
        emit({
          type: "tool_end",
          id,
          name: call.name,
          ok: false,
          summary: `Unknown tool "${call.name}"`,
          durationMs: 0,
        });
        messages.push({
          role: "tool",
          content: JSON.stringify({ error: `Unknown tool ${call.name}` }),
        });
        continue;
      }

      try {
        const result = await tool.run(call.arguments, context);
        const durationMs = Date.now() - started;
        attempted.set(signature, result.summary);
        emit({
          type: "tool_end",
          id,
          name: call.name,
          ok: true,
          summary: result.summary,
          durationMs,
        });
        for (const artifact of result.artifacts ?? []) {
          emit({ type: "artifact", artifact });
        }
        messages.push({ role: "tool", content: JSON.stringify(result.content).slice(0, 10000) });
      } catch (error) {
        const durationMs = Date.now() - started;
        const message = error instanceof Error ? error.message : String(error);
        attempted.set(signature, `failed: ${message}`);
        emit({ type: "tool_end", id, name: call.name, ok: false, summary: message, durationMs });
        messages.push({ role: "tool", content: JSON.stringify({ error: message }) });
      }
    }
  }

  emit({
    type: "text",
    delta: "\n\n_I reached the tool-call limit for this turn. Ask me to continue if needed._",
  });
  emit({ type: "done" });
}
