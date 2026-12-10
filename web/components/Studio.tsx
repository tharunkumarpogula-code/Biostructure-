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
  { id: "structure", label: "3D", icon: Layers3 },
  { id: "renders", label: "Renders", icon: ImageIcon },
  { id: "evidence", label: "Data", icon: Database },
  { id: "activity", label: "Activity", icon: Sparkles },
];

export default function Studio(props: Props) {
  const counts: Record<StudioTab, number> = {
    structure: 0,
    renders: props.renders.length,
    evidence: props.evidence.length,
    activity: props.steps.length,
  };

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-2.5 p-3 pl-0 max-lg:h-full max-lg:p-3">
      {/* tabs */}
      <div className="flex items-center gap-1 rounded-xl border border-white/8 bg-white/[0.02] p-1">
        {TABS.map((tabItem) => {
          const Icon = tabItem.icon;
          const active = props.tab === tabItem.id;
          return (
            <button
              key={tabItem.id}
              onClick={() => props.onTab(tabItem.id)}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium transition ${
                active
                  ? "bg-white/8 text-slate-100 shadow-sm"
                  : "text-slate-500 hover:text-slate-300"
              }`}
            >
              <Icon className="size-3.5" />
              <span className="max-sm:hidden">{tabItem.label}</span>
              {counts[tabItem.id] > 0 && (
                <span
                  className={`rounded-full px-1.5 py-px text-[10px] ${
                    active ? "bg-cyan-400/20 text-cyan-200" : "bg-white/6 text-slate-500"
                  }`}
                >
                  {counts[tabItem.id]}
                </span>
              )}
            </button>
          );
        })}
        {props.rendering && (
          <span className="flex shrink-0 items-center gap-1.5 rounded-lg bg-cyan-400/10 px-2 py-1 text-[11px] text-cyan-200">
            <Loader2 className="size-3 animate-spin" /> rendering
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
          <div className="h-full overflow-y-auto rounded-xl border border-white/8 bg-white/[0.015]">
            <RenderGallery
              renders={props.renders}
              onManualRender={props.onManualRender}
              busy={props.rendering}
              canRender={Boolean(props.source)}
            />
          </div>
        )}

        {props.tab === "evidence" && (
          <div className="h-full overflow-y-auto rounded-xl border border-white/8 bg-white/[0.015]">
            <EvidencePanel records={props.evidence} />
          </div>
        )}

        {props.tab === "activity" && (
          <div className="h-full overflow-y-auto rounded-xl border border-white/8 bg-white/[0.015]">
            <ActivityPanel steps={props.steps} thinking={props.thinking} busy={props.busy} />
          </div>
        )}
      </div>
    </section>
  );
}
