"use client";

import {
  Atom,
  Check,
  CircleDot,
  Cpu,
  MessageSquare,
  PanelRight,
  Plus,
  TriangleAlert,
} from "lucide-react";
import type { ModelInfo } from "@/lib/types";

interface Props {
  models: ModelInfo[];
  model: string;
  onModel: (model: string) => void;
  health: { ollama: boolean; pymol: boolean } | null;
  pymolVersion?: string;
  onNewChat: () => void;
  mobile: "chat" | "studio";
  onMobile: (value: "chat" | "studio") => void;
}

export default function TopBar({
  models,
  model,
  onModel,
  health,
  pymolVersion,
  onNewChat,
  mobile,
  onMobile,
}: Props) {
  return (
    <header className="z-30 flex h-14 shrink-0 items-center gap-3 border-b border-white/8 bg-[#05080d]/80 px-3 backdrop-blur-xl">
      <div className="flex items-center gap-2.5">
        <div className="flex size-8 items-center justify-center rounded-xl border border-cyan-400/30 bg-gradient-to-br from-cyan-400/25 to-violet-500/20">
          <Atom className="size-4.5 text-cyan-300" />
        </div>
        <div className="leading-tight">
          <div className="flex items-center gap-1.5">
            <span className="text-[13.5px] font-semibold tracking-tight text-slate-100">
              BioStructure Agent
            </span>
            <span className="rounded border border-emerald-400/25 bg-emerald-400/10 px-1 py-px text-[9px] font-semibold uppercase tracking-wider text-emerald-300">
              local
            </span>
          </div>
          <span className="text-[10.5px] text-slate-500">
            structural biology copilot · PyMOL
          </span>
        </div>
      </div>

      <div className="ml-auto flex items-center gap-2">
        <div className="hidden items-center gap-1.5 sm:flex">
          <StatusPill
            label="Ollama"
            state={health === null ? "checking" : health.ollama ? "ok" : "down"}
            detail={health === null ? "checking…" : health.ollama ? "connected" : "offline"}
          />
          <StatusPill
            label="PyMOL"
            state={health === null ? "checking" : health.pymol ? "ok" : "down"}
            detail={
              health === null
                ? "checking…"
                : pymolVersion
                  ? `v${pymolVersion}`
                  : health.pymol
                    ? "ready"
                    : "offline"
            }
          />
        </div>

        <div className="relative flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1.5">
          <Cpu className="size-3.5 text-slate-500" />
          <select
            value={model}
            onChange={(e) => onModel(e.target.value)}
            className="max-w-[150px] appearance-none bg-transparent pr-3 text-[11.5px] font-medium text-slate-200 outline-none"
          >
            {models.length === 0 && (
              <option value="" className="bg-slate-900">
                detecting models…
              </option>
            )}
            {model && !models.some((m) => m.name === model) && (
              <option value={model} className="bg-slate-900">
                {model}
              </option>
            )}
            {models.map((m) => (
              <option key={m.name} value={m.name} className="bg-slate-900">
                {m.name}
                {m.supportsTools ? "" : " (no tools)"}
              </option>
            ))}
          </select>
          <span
            className={`absolute right-2 size-1.5 rounded-full ${
              models.find((m) => m.name === model)?.supportsTools === false
                ? "bg-amber-400"
                : "bg-emerald-400"
            }`}
            title={
              models.find((m) => m.name === model)?.supportsTools === false
                ? "This model does not advertise tool calling"
                : "Tool calling supported"
            }
          />
        </div>

        <button
          onClick={onNewChat}
          className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-[11.5px] font-medium text-slate-300 transition hover:bg-white/[0.08]"
        >
          <Plus className="size-3.5" />
          <span className="max-sm:hidden">New</span>
        </button>

        <div className="flex rounded-lg border border-white/10 bg-white/[0.04] p-0.5 lg:hidden">
          <button
            onClick={() => onMobile("chat")}
            className={`rounded-md p-1.5 ${mobile === "chat" ? "bg-white/10 text-cyan-300" : "text-slate-500"}`}
            aria-label="Chat"
          >
            <MessageSquare className="size-3.5" />
          </button>
          <button
            onClick={() => onMobile("studio")}
            className={`rounded-md p-1.5 ${mobile === "studio" ? "bg-white/10 text-cyan-300" : "text-slate-500"}`}
            aria-label="Structure studio"
          >
            <PanelRight className="size-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
}

function StatusPill({
  label,
  state,
  detail,
}: {
  label: string;
  state: "ok" | "down" | "checking";
  detail: string;
}) {
  const tone =
    state === "ok" ? "text-emerald-400" : state === "down" ? "text-rose-400" : "text-amber-400";
  return (
    <div
      className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-2 py-1.5"
      title={`${label}: ${detail}`}
    >
      {state === "ok" ? (
        <Check className="size-3 text-emerald-400" />
      ) : state === "down" ? (
        <TriangleAlert className="size-3 text-rose-400" />
      ) : (
        <CircleDot className="size-3 animate-pulse text-amber-400" />
      )}
      <span className="text-[11px] text-slate-400">{label}</span>
      <span className={`size-1.5 rounded-full ${tone.replace("text-", "bg-")}`} />
    </div>
  );
}
