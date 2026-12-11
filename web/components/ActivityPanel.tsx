"use client";

import {
  Activity,
  Boxes,
  Check,
  CircleDashed,
  Dna,
  Eye,
  ImageIcon,
  Layers,
  Loader2,
  Sparkles,
  TriangleAlert,
} from "lucide-react";
import type { ToolTrace } from "@/lib/types";

const ICONS: Record<string, React.ElementType> = {
  search_proteins: Dna,
  get_protein: Dna,
  search_genes: Dna,
  search_structures: Boxes,
  get_structure: Boxes,
  get_alphafold_model: Sparkles,
  get_domains: Layers,
  focus_structure: Eye,
  render_structure: ImageIcon,
};

interface Props {
  steps: ToolTrace[];
  thinking: string;
  busy: boolean;
}

export default function ActivityPanel({ steps, thinking, busy }: Props) {
  const hasContent = steps.length > 0 || thinking.length > 0;

  if (!hasContent) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
        <div className="flex size-14 items-center justify-center border border-rule-strong bg-card">
          <Activity className="size-6 text-ink-faint" strokeWidth={1.4} />
        </div>
        <p className="font-serif text-base text-ink">Procedure log empty</p>
        <p className="max-w-xs text-[11.5px] leading-relaxed text-ink-faint">
          {busy
            ? "Reasoning about your question…"
            : "A live timeline of every database query, structure mount and PyMOL exposure appears here."}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2 p-3">
      <div className="flex items-center justify-between border-b border-rule px-1 pb-1.5">
        <span className="lab-label">Procedure log</span>
        <span className="font-mono text-[9px] uppercase tracking-[0.1em] text-ink-faint">
          {steps.filter((s) => s.status === "ok").length}/{steps.length} complete
        </span>
      </div>

      {thinking && (
        <details className="border border-rule bg-card">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 transition hover:bg-paper-2/60">
            <Sparkles className="size-3.5 text-brass" />
            <span className="lab-label-strong lab-label flex-1">Scratchpad</span>
            <span className="font-mono text-[8.5px] uppercase tracking-[0.08em] text-ink-faint">
              {thinking.length.toLocaleString()} chars
            </span>
          </summary>
          <p className="max-h-56 overflow-y-auto border-t border-rule bg-paper-2/40 px-3 py-2 font-serif text-[11.5px] italic leading-relaxed whitespace-pre-wrap text-ink-soft">
            {thinking}
          </p>
        </details>
      )}

      <ol className="relative ml-1 space-y-2 border-l border-rule pl-3">
        {steps.map((step, index) => {
          const Icon = ICONS[step.name] ?? CircleDashed;
          return (
            <li key={step.id} className="relative">
              <span
                className={`absolute -left-[17px] top-2.5 size-2 border border-paper-2 ${
                  step.status === "running"
                    ? "bg-brass"
                    : step.status === "ok"
                      ? "bg-lab-green"
                      : "bg-oxblood"
                }`}
              />
              <div className="border border-rule bg-card px-2.5 py-2">
                <div className="flex items-center gap-2">
                  <span className="w-4 shrink-0 font-mono text-[8.5px] text-ink-faint">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <Icon className="size-3.5 shrink-0 text-ink-faint" />
                  <span className="min-w-0 flex-1 truncate text-[11.5px] text-ink-soft">
                    {step.title}
                  </span>
                  {step.status === "running" ? (
                    <Loader2 className="size-3 animate-spin text-brass" />
                  ) : step.status === "ok" ? (
                    <Check className="size-3 text-lab-green" />
                  ) : (
                    <TriangleAlert className="size-3 text-oxblood" />
                  )}
                </div>
                <div className="mt-1 flex items-center gap-2 pl-6">
                  <p
                    className={`min-w-0 flex-1 truncate font-mono text-[9.5px] ${
                      step.status === "error" ? "text-oxblood" : "text-ink-faint"
                    }`}
                  >
                    {step.summary ?? "running…"}
                  </p>
                  {typeof step.durationMs === "number" && (
                    <span className="shrink-0 font-mono text-[9px] text-ink-faint">
                      {step.durationMs < 1000
                        ? `${step.durationMs}ms`
                        : `${(step.durationMs / 1000).toFixed(1)}s`}
                    </span>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
