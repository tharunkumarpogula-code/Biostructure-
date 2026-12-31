"use client";

import { useEffect, useRef, useState } from "react";
import { Cpu, History as HistoryIcon, Plus } from "lucide-react";
import type { ModelInfo } from "@/lib/types";
import type { ExportKind, HealthInfo, LayoutMode, ThemeMode } from "@/lib/workbench";

interface Props {
  breadcrumb: string;
  layout: LayoutMode;
  onLayout: (layout: LayoutMode) => void;
  syncCamera: boolean;
  onSyncCamera: (value: boolean) => void;
  theme: ThemeMode;
  onTheme: (theme: ThemeMode) => void;
  models: ModelInfo[];
  model: string;
  onModel: (model: string) => void;
  health: HealthInfo | null;
  onNewChat: () => void;
  onHistory: () => void;
  historyCount: number;
  onExport: (kind: ExportKind) => void;
  mobileView: "agent" | "stage";
  onMobileView: (view: "agent" | "stage") => void;
}

export default function WorkbenchTopBar({
  breadcrumb,
  layout,
  onLayout,
  syncCamera,
  onSyncCamera,
  theme,
  onTheme,
  models,
  model,
  onModel,
  health,
  onNewChat,
  onHistory,
  historyCount,
  onExport,
  mobileView,
  onMobileView,
}: Props) {
  const [exportOpen, setExportOpen] = useState(false);
  const exportRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!exportOpen) return;
    const close = (event: PointerEvent) => {
      if (!exportRef.current?.contains(event.target as Node)) setExportOpen(false);
    };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [exportOpen]);

  const selected = models.find((m) => m.name === model);
  const llmReady = Boolean(health?.llm);
  const pymolReady = Boolean(health?.pymol);
  const statusDot =
    health === null ? "var(--warn-dot)" : !llmReady || !pymolReady ? "var(--down-dot)" : "var(--ok-dot)";
  const statusText =
    health === null
      ? "Checking services"
      : !llmReady
        ? "AI offline"
        : !pymolReady
          ? `${health.llmLabel ?? "AI"} · PyMOL offline`
          : `${health.llmLabel ?? "AI"} · PyMOL ready`;
  const statusTitle =
    health === null
      ? "Checking service health"
      : [health.llmDetail, health.pymolVersion ? `PyMOL ${health.pymolVersion}` : null]
          .filter(Boolean)
          .join(" · ") || statusText;

  const exportAction = (kind: ExportKind) => {
    setExportOpen(false);
    onExport(kind);
  };

  return (
    <header className="surface-panel border-hairline z-30 flex h-[42px] min-h-[42px] shrink-0 items-center justify-between gap-2 border-b px-2 sm:gap-3 sm:px-3">
      <div className="flex min-w-0 items-center gap-2 sm:gap-2.5">
        <button
          type="button"
          onClick={onHistory}
          className="btn-flat relative flex h-[26px] w-[26px] shrink-0 items-center justify-center xl:hidden"
          title={
            historyCount > 0
              ? `Open conversation history (${historyCount})`
              : "Open conversation history"
          }
          aria-label="Open conversation history"
        >
          <HistoryIcon className="h-3.5 w-3.5" />
          {historyCount > 0 && (
            <span
              className="font-mono-num absolute -right-1 -top-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full px-1 text-[8px] font-semibold leading-none text-white"
              style={{ backgroundColor: "var(--accent)" }}
            >
              {historyCount > 9 ? "9+" : historyCount}
            </span>
          )}
        </button>

        <div className="flex shrink-0 items-center gap-2">
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            className="text-primary"
            aria-label="Biostructure Logo"
          >
            <path
              d="M4.5 4L12 20L19.5 4"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="square"
              strokeLinejoin="miter"
            />
            <path
              d="M8.5 4L12 13.5L15.5 4"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeOpacity="0.55"
              strokeLinecap="square"
            />
            <line x1="7" y1="8.5" x2="10.2" y2="8.5" stroke="currentColor" strokeWidth="1.3" />
            <line x1="13.8" y1="8.5" x2="17" y2="8.5" stroke="currentColor" strokeWidth="1.3" />
            <line x1="9.2" y1="13.2" x2="14.8" y2="13.2" stroke="currentColor" strokeWidth="1.3" />
          </svg>
          <span className="text-primary hidden text-[13px] font-semibold tracking-tight sm:inline">
            Biostructure
          </span>
        </div>

        <span className="text-muted hidden text-xs sm:inline">/</span>
        <span
          id="workspaceBreadcrumb"
          className="font-mono-num text-secondary hidden max-w-[190px] truncate text-[12px] sm:inline-block md:max-w-[260px]"
          title={breadcrumb}
        >
          {breadcrumb}
        </span>
      </div>

      <div className="hidden items-center gap-2.5 lg:flex">
        <div className="surface-subtle border-hairline inline-flex items-center rounded-[5px] border p-[2px]">
          <button
            type="button"
            onClick={() => onLayout("single")}
            className={`rounded-[3px] px-2.5 py-[3px] text-[11px] font-medium transition-colors ${
              layout === "single" ? "btn-active" : "text-secondary hover:text-primary"
            }`}
          >
            Single View
          </button>
          <button
            type="button"
            onClick={() => onLayout("split")}
            className={`rounded-[3px] px-2.5 py-[3px] text-[11px] font-medium transition-colors ${
              layout === "split" ? "btn-active" : "text-secondary hover:text-primary"
            }`}
          >
            Split A | B
          </button>
        </div>

        <label
          className="surface-panel border-hairline text-secondary hover:bg-[var(--bg-hover)] inline-flex cursor-pointer items-center gap-1.5 rounded-[4px] border px-2 py-1 text-[11px]"
          title="Keep both viewports on the same camera orientation"
        >
          <input
            type="checkbox"
            checked={syncCamera}
            onChange={(event) => onSyncCamera(event.target.checked)}
            className="accent-checkbox h-3.5 w-3.5 rounded-[2px]"
          />
          <span>Sync Camera</span>
        </label>
      </div>

      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        <div className="surface-subtle border-hairline inline-flex items-center rounded-[5px] border p-[2px] max-lg:hidden">
          <button
            type="button"
            onClick={() => onTheme("light")}
            className={`rounded-[3px] px-2 py-[2px] text-[11px] font-medium ${
              theme === "light" ? "btn-active" : "text-secondary hover:text-primary"
            }`}
          >
            Light
          </button>
          <button
            type="button"
            onClick={() => onTheme("graphite")}
            className={`rounded-[3px] px-2 py-[2px] text-[11px] font-medium ${
              theme === "graphite" ? "btn-active" : "text-secondary hover:text-primary"
            }`}
          >
            Graphite
          </button>
        </div>

        <div className="relative max-lg:hidden" ref={exportRef}>
          <button
            type="button"
            onClick={() => setExportOpen((value) => !value)}
            aria-expanded={exportOpen}
            className="btn-flat flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium"
          >
            <span>Export</span>
            <svg
              className="h-3 w-3"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              viewBox="0 0 24 24"
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
            </svg>
          </button>
          {exportOpen && (
            <div className="surface-panel border-hairline absolute right-0 z-50 mt-1 w-48 rounded-[6px] border py-1 shadow-md">
              <ExportItem label="Structure Coordinates" ext=".pdb" onClick={() => exportAction("pdb")} />
              <ExportItem label="Sequence" ext=".fasta" onClick={() => exportAction("fasta")} />
              <ExportItem label="PyMOL Script" ext=".pml" onClick={() => exportAction("pml")} />
              <div className="border-hairline my-1 border-t" />
              <ExportItem label="Viewport Snapshot" ext="PNG" onClick={() => exportAction("png")} />
            </div>
          )}
        </div>

        <div className="relative flex h-[28px] items-center gap-1.5">
          <Cpu className="text-muted hidden h-3.5 w-3.5 shrink-0 sm:block" />
          <select
            value={model}
            onChange={(event) => onModel(event.target.value)}
            aria-label="AI model"
            title={selected ? `Model: ${selected.label ?? selected.name}` : "AI model"}
            className="btn-flat max-w-[92px] py-[4px] pl-1.5 pr-1 text-[10px] font-medium sm:max-w-[190px] sm:px-2"
          >
            {models.length === 0 && (
              <option value="">{health === null ? "detecting…" : "no model"}</option>
            )}
            {model && !models.some((m) => m.name === model) && (
              <option value={model}>{model}</option>
            )}
            {models.map((item) => (
              <option key={item.name} value={item.name}>
                {item.label ?? item.name}
                {item.supportsTools ? "" : " (no tools)"}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={onNewChat}
          className="btn-flat flex h-[28px] items-center gap-1.5 px-2 text-[11px] font-medium"
          title="New session"
          aria-label="New session"
        >
          <Plus className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">New</span>
        </button>

        <div
          className="text-muted font-mono-num hidden items-center gap-1.5 border-l border-[var(--border)] pl-2 text-[11px] xl:flex"
          title={statusTitle}
        >
          <span
            className="h-[7px] w-[7px] shrink-0 rounded-full"
            style={{ backgroundColor: statusDot }}
          />
          <span>{statusText}</span>
        </div>

        <div className="surface-subtle border-hairline inline-flex items-center rounded-[4px] border p-[2px] lg:hidden">
          <button
            type="button"
            onClick={() => onMobileView("agent")}
            className={`rounded-[2px] px-2 py-[2px] text-[10px] font-medium ${
              mobileView === "agent" ? "btn-active" : "text-secondary"
            }`}
          >
            Agent
          </button>
          <button
            type="button"
            onClick={() => onMobileView("stage")}
            className={`rounded-[2px] px-2 py-[2px] text-[10px] font-medium ${
              mobileView === "stage" ? "btn-active" : "text-secondary"
            }`}
          >
            Stage
          </button>
        </div>
      </div>
    </header>
  );
}

function ExportItem({
  label,
  ext,
  onClick,
}: {
  label: string;
  ext: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="text-primary hover:bg-[var(--bg-hover)] flex w-full items-center justify-between px-3 py-1.5 text-left text-[12px]"
    >
      <span>{label}</span>
      <span className="font-mono-num text-muted text-[11px]">{ext}</span>
    </button>
  );
}
