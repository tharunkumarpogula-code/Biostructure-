"use client";

import {
  Atom,
  ChevronDown,
  Cpu,
  MessageSquare,
  PanelRight,
  Plus,
} from "lucide-react";
import type { ModelInfo } from "@/lib/types";

interface Props {
  models: ModelInfo[];
  model: string;
  onModel: (model: string) => void;
  health: {
    llm: boolean;
    pymol: boolean;
    llmLabel?: string;
    cloud?: boolean;
  } | null;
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
  const selected = models.find((m) => m.name === model);
  const modelState =
    health === null
      ? "led-warn"
      : !health.llm
        ? "led-down"
        : models.length === 0
          ? "led-warn"
          : selected?.supportsTools === false
            ? "led-warn"
            : "led-ok";
  const modelTitle =
    health === null
      ? "Checking the model service"
      : !health.llm
        ? "Model service offline"
        : models.length === 0
          ? "No model reported"
          : selected?.supportsTools === false
            ? "This model does not advertise tool calling"
            : "Tool calling supported";

  return (
    <header className="relative z-30 shrink-0 border-b border-rule-strong bg-paper/95 backdrop-blur-sm">
      <div className="h-[3px] bg-ink" />
      <div className="flex h-[64px] items-center gap-2 px-2 sm:gap-4 sm:px-5">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <div className="seal size-9 shrink-0 sm:size-10">
            <Atom className="size-4 sm:size-[18px]" strokeWidth={1.4} />
          </div>
          <div className="min-w-0 leading-tight">
            <div className="flex items-center gap-2">
              <span className="truncate font-serif text-[17px] font-semibold tracking-tight text-ink sm:text-[19px]">
                BioStructure
              </span>
              <span className="lab-stamp hidden sm:inline-flex">
                {health?.cloud ? "Cloud" : "Local"}
              </span>
            </div>
            <p className="lab-label mt-0.5 truncate text-[8.5px] tracking-[0.12em] sm:text-[9.5px] sm:tracking-[0.16em]">
              <span className="sm:hidden">Structural biology lab</span>
              <span className="hidden sm:inline">
                Structural biology laboratory · workstation 01
              </span>
            </p>
          </div>
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
          <div className="hidden items-center gap-1.5 lg:flex">
            <StatusLamp
              label={health?.llmLabel ?? "LLM"}
              state={health === null ? "checking" : health.llm ? "ok" : "down"}
              detail={health === null ? "checking" : health.llm ? "ready" : "offline"}
            />
            <StatusLamp
              label="PyMOL"
              state={health === null ? "checking" : health.pymol ? "ok" : "down"}
              detail={
                health === null
                  ? "checking"
                  : pymolVersion
                    ? `v${pymolVersion}`
                    : health.pymol
                      ? "ready"
                      : "offline"
              }
            />
          </div>

          <div
            className="relative flex h-8 items-center gap-1 border border-rule bg-card px-1.5 sm:gap-1.5 sm:px-2"
            title={model ? `Model: ${model}` : "Model"}
          >
            <Cpu className="hidden size-3.5 shrink-0 text-ink-faint sm:block" />
            <select
              value={model}
              onChange={(e) => onModel(e.target.value)}
              aria-label="Model"
              className="max-w-[86px] appearance-none bg-transparent pr-3 font-mono text-[9.5px] uppercase tracking-[0.04em] text-ink-soft outline-none sm:max-w-[132px] sm:pr-4 sm:text-[10px]"
            >
              {models.length === 0 && (
                <option value="" className="bg-paper text-ink">
                  {health === null ? "detecting…" : "no model"}
                </option>
              )}
              {model && !models.some((m) => m.name === model) && (
                <option value={model} className="bg-paper text-ink">
                  {model}
                </option>
              )}
              {models.map((m) => (
                <option key={m.name} value={m.name} className="bg-paper text-ink">
                  {m.name}
                  {m.supportsTools ? "" : " (no tools)"}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-1.5 size-3 text-ink-faint" />
            <span className={`led ${modelState}`} title={modelTitle} />
          </div>

          <button
            onClick={onNewChat}
            aria-label="New query"
            className="flex h-8 items-center gap-1.5 border border-ink bg-transparent px-2 font-mono text-[10px] uppercase tracking-[0.12em] text-ink transition hover:bg-ink hover:text-paper sm:px-2.5"
          >
            <Plus className="size-3.5" />
            <span className="hidden sm:inline">New query</span>
          </button>

          <div className="flex border border-rule bg-card p-0.5 lg:hidden">
            <button
              onClick={() => onMobile("chat")}
              className={`flex size-7 items-center justify-center transition ${
                mobile === "chat" ? "bg-ink text-paper" : "text-ink-faint hover:text-ink"
              }`}
              aria-label="Chat"
            >
              <MessageSquare className="size-3.5" />
            </button>
            <button
              onClick={() => onMobile("studio")}
              className={`flex size-7 items-center justify-center transition ${
                mobile === "studio" ? "bg-ink text-paper" : "text-ink-faint hover:text-ink"
              }`}
              aria-label="Structure studio"
            >
              <PanelRight className="size-3.5" />
            </button>
          </div>
        </div>
      </div>
    </header>
  );
}

function StatusLamp({
  label,
  state,
  detail,
}: {
  label: string;
  state: "ok" | "down" | "checking";
  detail: string;
}) {
  const led = state === "ok" ? "led-ok" : state === "down" ? "led-down" : "led-warn";
  return (
    <div
      className="flex h-8 items-center gap-2 border border-rule bg-card px-2.5"
      title={`${label}: ${detail}`}
    >
      <span className={`led ${led}`} />
      <span className="font-mono text-[9px] uppercase tracking-[0.14em] text-ink-soft">
        {label}
      </span>
      <span className="font-mono text-[9px] uppercase tracking-[0.08em] text-ink-faint">
        {detail}
      </span>
    </div>
  );
}
