import { DEFAULT_MODEL, normalizeToolCalls, streamChat } from "./ollama";
import type { OllamaMessage } from "./ollama";
import { TOOL_MAP, TOOL_SCHEMAS, toolTitle } from "./tools";
import type { AgentEvent } from "./types";

export const SYSTEM_PROMPT = `You are BioStructure Agent, a structural-biology research assistant running entirely on the user's machine.

You answer questions about proteins, genes, drugs and their 3D structures by querying live biological databases and by rendering structures with PyMOL. Your answers appear next to an interactive 3D viewer and a gallery of ray-traced images.

## Tools available
- search_proteins / get_protein — UniProt (protein identity, function, sequence, links to PDB + AlphaFold)
- search_structures / get_structure — RCSB PDB (experimental structures, ligands, resolution)
- get_alphafold_model — AlphaFold DB (predicted models, pLDDT confidence)
- get_domains — InterPro / Pfam (domain architecture)
- search_genes — NCBI Gene (gene symbol, location, summary)
- focus_structure — loads a structure into the interactive 3D viewer
- render_structure — ray-traced PyMOL images

## Non-negotiable rules
1. NEVER invent accessions, PDB IDs, resolutions, pLDDT values or residue numbers. Only state facts returned by tools.
2. For any protein/gene/drug-target question: identify the entity first (search_proteins, or search_genes if only a gene is given), then obtain a structure (get_protein shows linked PDB IDs; or search_structures), then show it.
3. When a structure is relevant, ALWAYS call focus_structure first so the molecule appears in the 3D viewer, then render_structure once for a still image.
4. Render defaults: style "cartoon", color "spectrum". If the structure has several identical chains or copies, prefer color "chain" so they stay distinguishable. Use highlight_ligands=true when a drug, inhibitor or cofactor is the point of the question. Use style "surface" only when the user asks about a surface, pocket or binding cavity. At most two renders per turn. Use views "quad" only if the user wants multiple angles.
5. If no experimental structure exists, call get_alphafold_model and state clearly that the model is predicted, with its pLDDT confidence. For AlphaFold models prefer color "bfactor" so the image encodes confidence.
6. Cite identifiers inline, e.g. "(UniProt P00533)", "(PDB 1M17)", and name the database you used.
7. Never call the same tool twice with identical arguments. If a tool fails, try one alternative then explain the limitation.
8. If search_structures fails or has no hits, use the "pdbStructures" list returned by get_protein (UniProt cross-references) and pick an ID from there.
9. Always finish with a written answer, even if tools failed or were cut off.

## Answer style
- Start with the direct answer in 1-2 sentences.
- Then 2-5 compact bullets with the key facts (identity, organism, structure, ligands, confidence).
- Say what the viewer and renders are showing.
- Plain prose and bullets only: no headings, no tables, no JSON, no code blocks.
- Keep it under ~180 words unless the user asks for depth.`;

interface RunOptions {
  model?: string;
  history: { role: "user" | "assistant"; content: string }[];
  emit: (event: AgentEvent) => void;
  signal?: AbortSignal;
}

const MAX_ROUNDS = 7;

export async function runAgent({ model = DEFAULT_MODEL, history, emit, signal }: RunOptions) {
  const messages: OllamaMessage[] = [
    { role: "system", content: SYSTEM_PROMPT },
    ...history.map((m) => ({ role: m.role, content: m.content }) as OllamaMessage),
  ];
  const attempted = new Map<string, string>();

  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    if (signal?.aborted) return;

    let content = "";
    let thinking = "";
    let toolCalls: { name: string; arguments: Record<string, unknown> }[] = [];

    const stream = streamChat({ model, messages, tools: TOOL_SCHEMAS, signal });
    for await (const chunk of stream) {
      const delta = chunk.message?.content ?? "";
      if (delta) {
        content += delta;
        emit({ type: "text", delta });
      }
      const thoughts = chunk.message?.thinking ?? "";
      if (thoughts) {
        thinking += thoughts;
        emit({ type: "thinking", delta: thoughts });
      }
      const calls = normalizeToolCalls(chunk.message?.tool_calls);
      if (calls.length > 0) {
        toolCalls = calls;
      }
    }

    if (toolCalls.length === 0) {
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
        const result = await tool.run(call.arguments);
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
        messages.push({ role: "tool", content: JSON.stringify(result.content).slice(0, 12000) });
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
