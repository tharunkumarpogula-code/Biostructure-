"use client";

import { Database, ImageIcon, Layers3, Loader2, Sparkles } from "lucide-react";
import type { Artifact, EvidenceRecord, StructureInfo, ToolTrace } from "@/lib/types";
import ActivityPanel from "./ActivityPanel";
import EvidencePanel from "./EvidencePanel";
import MolecularViewer from "./MolecularViewer";
import RenderGallery from "./RenderGallery";

export type StudioTab = "structure" | "renders" | "evidence" | "activity";

type RenderArtifact = Extract<Artifact, { kind: "render" }>;

interface Props {
  tab: StudioTab;
  onTab: (tab: StudioTab) => void;
  source?: string;
  label?: string;
  structure?: StructureInfo;
  renders: RenderArtifact[];
  evidence: EvidenceRecord[];
  steps: ToolTrace[];
  thinking: string;
  busy: boolean;
  rendering: boolean;
  onManualRender: (style: string, highlightLigands: boolean) => void;
}

const TABS: { id: StudioTab; label: string; icon: React.ElementType }[] = [
  { id: "structure", label: "Structure", icon: Layers3 },
  { id: "renders", label: "Plates", icon: ImageIcon },
  { id: "evidence", label: "Records", icon: Database },
  { id: "activity", label: "Procedure", icon: Sparkles },
];

export default function Studio(props: Props) {
  const counts: Record<StudioTab, number> = {
    structure: 0,
    renders: props.renders.length,
    evidence: props.evidence.length,
    activity: props.steps.length,
  };

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-2.5 p-3 max-lg:h-full">
      <div className="flex items-stretch border border-rule bg-card/70">
        {TABS.map((tabItem, index) => {
          const Icon = tabItem.icon;
          const active = props.tab === tabItem.id;
          return (
            <button
              key={tabItem.id}
              onClick={() => props.onTab(tabItem.id)}
              className={`group relative flex flex-1 items-center justify-center gap-1.5 px-2 py-2.5 transition ${
                active ? "bg-paper" : "hover:bg-paper/60"
              }`}
            >
              <span
                className={`hidden font-mono text-[8.5px] tracking-[0.1em] sm:inline ${
                  active ? "text-brass" : "text-ink-faint/70"
                }`}
              >
                {String(index + 1).padStart(2, "0")}
              </span>
              <Icon
                className={`size-3.5 shrink-0 ${active ? "text-ink" : "text-ink-faint"}`}
              />
              <span
                className={`font-serif text-[12px] tracking-tight ${
                  active ? "font-semibold text-ink" : "text-ink-soft"
                }`}
              >
                {tabItem.label}
              </span>
              {counts[tabItem.id] > 0 && (
                <span
                  className={`rounded-none border px-1 py-px font-mono text-[8.5px] leading-none ${
                    active
                      ? "border-ink/30 bg-ink text-paper"
                      : "border-rule bg-paper-2 text-ink-faint"
                  }`}
                >
                  {counts[tabItem.id]}
                </span>
              )}
              {active && <span className="absolute inset-x-2 -bottom-px h-[2px] bg-ink" />}
            </button>
          );
        })}
        {props.rendering && (
          <span className="flex shrink-0 items-center gap-1.5 border-l border-rule bg-paper-2 px-2 font-mono text-[8.5px] uppercase tracking-[0.12em] text-ink-soft">
            <Loader2 className="size-3 animate-spin text-brass" /> exposing
          </span>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-hidden">
        {props.tab === "structure" && (
          <MolecularViewer
            source={props.source}
            label={props.label}
            chainCount={props.structure?.n_chains}
            residueCount={props.structure?.n_residues}
          />
        )}

        {props.tab === "renders" && (
          <div className="h-full overflow-y-auto border border-rule bg-card/70">
            <RenderGallery
              renders={props.renders}
              onManualRender={props.onManualRender}
              busy={props.rendering}
              canRender={Boolean(props.source)}
            />
          </div>
        )}

        {props.tab === "evidence" && (
          <div className="h-full overflow-y-auto border border-rule bg-card/70">
            <EvidencePanel records={props.evidence} />
          </div>
        )}

        {props.tab === "activity" && (
          <div className="h-full overflow-y-auto border border-rule bg-card/70">
            <ActivityPanel steps={props.steps} thinking={props.thinking} busy={props.busy} />
          </div>
        )}
      </div>
    </section>
  );
}
