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
        <div className="flex size-14 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.03]">
          <Activity className="size-6 text-slate-500" />
        </div>
        <p className="text-sm font-medium text-slate-300">Agent activity</p>
        <p className="max-w-xs text-xs leading-relaxed text-slate-500">
          {busy
            ? "Reasoning about your question…"
            : "A live timeline of every database query, structure load and PyMOL render appears here."}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-1.5 p-3">
      <div className="mb-2 flex items-center justify-between px-1">
        <span className="text-[11px] font-medium uppercase tracking-[0.14em] text-slate-500">
          Run timeline
        </span>
        <span className="font-mono text-[11px] text-slate-600">
          {steps.filter((s) => s.status === "ok").length}/{steps.length} ok
        </span>
      </div>

      {thinking && (
        <details className="card group overflow-hidden">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-xs text-slate-400 transition hover:text-slate-200">
            <Sparkles className="size-3.5 text-violet-300/80" />
            <span className="flex-1">Reasoning</span>
            <span className="text-[10px] text-slate-600">
              {thinking.length.toLocaleString()} chars
            </span>
          </summary>
          <p className="max-h-56 overflow-y-auto border-t border-white/5 px-3 py-2 text-[11px] leading-relaxed whitespace-pre-wrap text-slate-500 italic">
            {thinking}
          </p>
        </details>
      )}

      <ol className="relative space-y-1.5 pl-3">
        <span className="absolute bottom-2 left-[5px] top-2 w-px bg-white/8" />
        {steps.map((step) => {
          const Icon = ICONS[step.name] ?? CircleDashed;
          return (
            <li key={step.id} className="relative">
              <span
                className={`absolute -left-3 top-3 size-[7px] rounded-full ring-4 ring-[#05080d] ${
                  step.status === "running"
                    ? "bg-cyan-400 animate-pulse"
                    : step.status === "ok"
                      ? "bg-emerald-400"
                      : "bg-rose-400"
                }`}
              />
              <div className="card px-2.5 py-2">
                <div className="flex items-center gap-2">
                  <Icon className="size-3.5 shrink-0 text-slate-500" />
                  <span className="min-w-0 flex-1 truncate text-xs text-slate-200">
                    {step.title}
                  </span>
                  {step.status === "running" ? (
                    <Loader2 className="size-3 animate-spin text-cyan-300" />
                  ) : step.status === "ok" ? (
                    <Check className="size-3 text-emerald-400" />
                  ) : (
                    <TriangleAlert className="size-3 text-rose-400" />
                  )}
                </div>
                <div className="mt-1 flex items-center gap-2 pl-5.5">
                  <p
                    className={`min-w-0 flex-1 truncate text-[11px] ${
                      step.status === "error" ? "text-rose-300/90" : "text-slate-500"
                    }`}
                  >
                    {step.summary ?? "running…"}
                  </p>
                  {typeof step.durationMs === "number" && (
                    <span className="shrink-0 font-mono text-[10px] text-slate-600">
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
