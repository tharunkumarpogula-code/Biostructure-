"use client";

import { useMemo, useState } from "react";
import {
  ArrowUpRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Database,
  Download,
  ImageIcon,
  Loader2,
  Sparkles,
  X,
} from "lucide-react";
import type { Artifact, EvidenceRecord, StructureInfo } from "@/lib/types";
import {
  sourceDb,
  sourceId,
  residueLabel,
  viewportTitle,
  type ChainResidues,
  type SelectedResidue,
  type ViewportKey,
  type ViewportState,
} from "@/lib/workbench";

export type InspectorTab = "seq" | "meta" | "pml" | "evidence" | "renders";
export type RenderArtifact = Extract<Artifact, { kind: "render" }>;

const STYLES = ["cartoon", "surface", "ribbon", "sticks"];

interface Props {
  tab: InspectorTab;
  onTab: (tab: InspectorTab) => void;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  viewports: Record<ViewportKey, ViewportState>;
  activeKey: ViewportKey;
  residueChains: Record<ViewportKey, ChainResidues | undefined>;
  selected: SelectedResidue | null;
  onSelectResidue: (residue: SelectedResidue) => void;
  evidence: EvidenceRecord[];
  renders: RenderArtifact[];
  rendering: boolean;
  onRender: (key: ViewportKey, style: string, highlightLigands: boolean) => void;
  pmlScript: string;
  onCopyPml: () => void;
}

export default function BioInspector({
  tab,
  onTab,
  collapsed,
  onToggleCollapsed,
  viewports,
  activeKey,
  residueChains,
  selected,
  onSelectResidue,
  evidence,
  renders,
  rendering,
  onRender,
  pmlScript,
  onCopyPml,
}: Props) {
  const tabs: { id: InspectorTab; label: string; count?: number }[] = [
    { id: "seq", label: "Sequence & Domains" },
    { id: "meta", label: "Metadata" },
    { id: "pml", label: "PyMOL Script" },
    { id: "evidence", label: "Evidence", count: evidence.length },
    { id: "renders", label: "Renders", count: renders.length },
  ];

  return (
    <section
      id="inspectorTray"
      className="surface-panel border-hairline flex shrink-0 flex-col border-t"
      style={{ height: collapsed ? 32 : 175 }}
    >
      <div className="surface-subtle border-hairline flex h-[32px] min-h-[32px] shrink-0 items-center justify-between gap-2 overflow-x-auto border-b px-2 sm:px-3">
        <div className="flex items-center gap-1">
          {tabs.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onTab(item.id)}
              className={`whitespace-nowrap rounded-[4px] px-2 py-1 text-[11.5px] font-medium ${
                tab === item.id ? "btn-active" : "text-secondary hover:text-primary"
              }`}
            >
              {item.label}
              {typeof item.count === "number" && item.count > 0 && (
                <span className="font-mono-num ml-1 text-[9.5px] opacity-80">{item.count}</span>
              )}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={onToggleCollapsed}
          className="text-muted hover:text-primary hover:bg-[var(--bg-hover)] shrink-0 rounded-[4px] p-1"
          title={collapsed ? "Expand inspector" : "Collapse inspector"}
          aria-label={collapsed ? "Expand inspector" : "Collapse inspector"}
        >
          <ChevronDown
            className={`h-3.5 w-3.5 transition-transform ${collapsed ? "rotate-180" : ""}`}
          />
        </button>
      </div>

      {!collapsed && (
        <div className="min-h-0 flex-1 overflow-hidden">
          {tab === "seq" && (
            <SequencePane
              viewport={viewports[activeKey]}
              viewportKey={activeKey}
              chains={residueChains[activeKey]}
              selected={selected && selected.viewport === activeKey ? selected : null}
              onSelectResidue={onSelectResidue}
            />
          )}
          {tab === "meta" && <MetadataPane viewports={viewports} />}
          {tab === "pml" && (
            <div className="flex h-full min-h-0 flex-col gap-1.5 px-3 py-2.5">
              <div className="flex shrink-0 items-center justify-between gap-2">
                <span className="font-mono-num text-muted truncate text-[10.5px]">
                  Auto-generated .pml reflecting current viewports &amp; selections
                </span>
                <button
                  type="button"
                  onClick={onCopyPml}
                  className="btn-flat font-mono-num flex shrink-0 items-center gap-1 px-2 py-0.5 text-[10.5px] font-medium"
                >
                  <Copy className="h-3 w-3" /> Copy Script
                </button>
              </div>
              <pre
                id="pmlOutput"
                className="surface-subtle border-hairline font-mono-num text-primary m-0 min-h-0 flex-1 select-text overflow-auto whitespace-pre rounded-[4px] border p-2 text-[11px] leading-snug"
              >
                {pmlScript}
              </pre>
            </div>
          )}
          {tab === "evidence" && <EvidencePane records={evidence} />}
          {tab === "renders" && (
            <RendersPane
              renders={renders}
              rendering={rendering}
              viewports={viewports}
              onRender={onRender}
            />
          )}
        </div>
      )}
    </section>
  );
}

function SequencePane({
  viewport,
  viewportKey,
  chains,
  selected,
  onSelectResidue,
}: {
  viewport: ViewportState;
  viewportKey: ViewportKey;
  chains: ChainResidues | undefined;
  selected: SelectedResidue | null;
  onSelectResidue: (residue: SelectedResidue) => void;
}) {
  const [pickedChain, setPickedChain] = useState<string | null>(null);
  const chainIds = useMemo(() => {
    if (!chains) return [];
    const nucleicNames = new Set(["DA", "DT", "DG", "DC", "DU", "A", "C", "G", "U", "I"]);
    return Object.keys(chains).sort((a, b) => {
      const aNucleic =
        chains[a]?.length > 0 && chains[a].every((entry) => nucleicNames.has(entry.resname))
          ? 1
          : 0;
      const bNucleic =
        chains[b]?.length > 0 && chains[b].every((entry) => nucleicNames.has(entry.resname))
          ? 1
          : 0;
      if (aNucleic !== bNucleic) return aNucleic - bNucleic;
      return a.localeCompare(b, undefined, { numeric: true });
    });
  }, [chains]);
  const chainId = pickedChain && chainIds.includes(pickedChain) ? pickedChain : chainIds[0];
  const entries = chainId && chains ? chains[chainId] : [];

  if (!viewport.source) {
    return (
      <div className="flex h-full items-center justify-center px-6 text-center">
        <p className="text-muted text-[11.5px]">
          Mount a structure to inspect its primary sequence, chain composition and residue numbering.
        </p>
      </div>
    );
  }

  if (!chains || chainIds.length === 0) {
    return (
      <div className="flex h-full items-center justify-center gap-2 px-6 text-center">
        <Loader2 className="text-muted h-3.5 w-3.5 animate-spin" />
        <p className="text-muted text-[11.5px]">Reading sequence from Viewport {viewportKey}…</p>
      </div>
    );
  }

  const totalResidues = Math.max(
    1,
    chainIds.reduce((sum, id) => sum + (chains[id]?.length ?? 0), 0),
  );

  return (
    <div className="h-full space-y-2 overflow-y-auto px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono-num text-muted shrink-0 text-[10.5px]">
          {sourceId(viewport.source)} · {viewportTitle(viewport)} · {totalResidues} polymer residues
        </span>
        <div className="flex flex-wrap items-center gap-1">
          {chainIds.map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => setPickedChain(id)}
              className={`font-mono-num rounded-[3px] border px-1.5 py-[1px] text-[10px] ${
                id === chainId
                  ? "btn-active"
                  : "border-hairline text-secondary hover:bg-[var(--bg-hover)]"
              }`}
              title={`Show chain ${id}`}
            >
              Chain {id}
            </button>
          ))}
        </div>
        <span className="font-mono-num text-secondary ml-auto shrink-0 text-[10.5px]">
          Active: {selected ? residueLabel(selected) : "None"}
        </span>
      </div>

      <div className="flex items-center gap-2">
        <span className="font-mono-num text-muted shrink-0 text-[10px] uppercase tracking-wider">
          Chain composition
        </span>
        <div className="surface-subtle border-hairline flex h-4 min-w-0 flex-1 items-center overflow-hidden rounded-[3px] border">
          {chainIds.map((id) => {
            const len = chains[id]?.length ?? 0;
            const active = id === chainId;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setPickedChain(id)}
                style={{ flexGrow: Math.max(1, len), flexBasis: 0 }}
                className={`font-mono-num h-full min-w-0 overflow-hidden truncate border-r border-[var(--border)] px-1 text-[9.5px] ${
                  active
                    ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]"
                    : "text-muted hover:bg-[var(--bg-hover)]"
                }`}
                title={`Chain ${id}: ${len} residues`}
              >
                {id} · {len} res
              </button>
            );
          })}
        </div>
      </div>

      <div className="surface-subtle border-hairline overflow-x-auto rounded-[4px] border p-2">
        <div id="sequenceGrid" className="font-mono-num flex min-w-max items-end gap-[2px] text-[11px]">
          {entries.map((entry, index) => {
            const isSelected =
              selected?.chain === chainId && selected?.resno === entry.resno;
            const tick = index % 10 === 0;
            return (
              <button
                key={`${chainId}-${entry.resno}-${index}`}
                type="button"
                title={`${entry.resname || entry.code} ${entry.resno} · Chain ${chainId}`}
                onClick={() =>
                  onSelectResidue({
                    viewport: viewportKey,
                    chain: chainId,
                    resno: entry.resno,
                    code: entry.code,
                    resname: entry.resname,
                  })
                }
                className="seq-cell hover:bg-[var(--bg-hover)] flex flex-col items-center rounded-[2px] px-[3px] py-[2px]"
                style={
                  isSelected
                    ? {
                        backgroundColor: "var(--accent-soft)",
                        color: "var(--accent)",
                        outline: "1.5px solid var(--accent)",
                      }
                    : undefined
                }
              >
                <span className="text-muted mb-0.5 text-[8.5px] leading-none">
                  {tick ? entry.resno : "\u00a0"}
                </span>
                <span className="font-medium leading-none">{entry.code}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function metadataRows(viewports: Record<ViewportKey, ViewportState>): {
  key: string;
  a: string;
  b: string;
}[] {
  const a = viewports.A;
  const b = viewports.B;
  const value = (viewport: ViewportState, getter: (info: StructureInfo) => string | number | undefined) => {
    if (!viewport.source) return "—";
    if (!viewport.info) return "…";
    const result = getter(viewport.info);
    return result === undefined || result === null || result === "" ? "—" : String(result);
  };
  const method = (viewport: ViewportState) => {
    if (!viewport.source) return "—";
    if (!viewport.info) return "…";
    if (viewport.info.method) return viewport.info.method;
    if (viewport.source.startsWith("alphafold:")) return "AlphaFold prediction";
    if (viewport.source.startsWith("pdb:")) return "Experimental structure";
    if (viewport.source.startsWith("built:")) return viewport.info.model_note || "Built model";
    return "—";
  };

  return [
    { key: "Source DB", a: sourceDb(a.source), b: sourceDb(b.source) },
    { key: "Accession", a: sourceId(a.source), b: sourceId(b.source) },
    { key: "Label", a: viewportTitle(a), b: viewportTitle(b) },
    { key: "Method", a: method(a), b: method(b) },
    { key: "Chains", a: value(a, (info) => info.n_chains), b: value(b, (info) => info.n_chains) },
    { key: "Residues", a: value(a, (info) => info.n_residues), b: value(b, (info) => info.n_residues) },
    { key: "Atoms", a: value(a, (info) => info.n_atoms), b: value(b, (info) => info.n_atoms) },
    {
      key: "Ligands",
      a: value(a, (info) => info.n_ligands ?? info.ligands.length),
      b: value(b, (info) => info.n_ligands ?? info.ligands.length),
    },
    {
      key: "Mean pLDDT",
      a: value(a, (info) =>
        typeof info.mean_plddt === "number" ? info.mean_plddt.toFixed(1) : undefined,
      ),
      b: value(b, (info) =>
        typeof info.mean_plddt === "number" ? info.mean_plddt.toFixed(1) : undefined,
      ),
    },
  ];
}

function MetadataPane({ viewports }: { viewports: Record<ViewportKey, ViewportState> }) {
  const rows = metadataRows(viewports);
  return (
    <div className="h-full overflow-y-auto px-3 py-2.5">
      <table className="font-mono-num w-full border-collapse text-left text-[11px]">
        <thead>
          <tr className="border-hairline text-muted border-b">
            <th className="py-1 pr-3 font-medium">Property</th>
            <th className="text-primary px-3 py-1 font-medium">
              Viewport A ({sourceId(viewports.A.source)})
            </th>
            <th className="text-primary px-3 py-1 font-medium">
              Viewport B ({sourceId(viewports.B.source)})
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--border)] text-secondary">
          {rows.map((row) => (
            <tr key={row.key}>
              <td className="text-muted py-1 pr-3">{row.key}</td>
              <td className="text-primary max-w-[260px] truncate px-3 py-1" title={row.a}>
                {row.a}
              </td>
              <td className="text-primary max-w-[260px] truncate px-3 py-1" title={row.b}>
                {row.b}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function EvidencePane({ records }: { records: EvidenceRecord[] }) {
  if (records.length === 0) {
    return (
      <div className="flex h-full items-center justify-center gap-2 px-6 text-center">
        <Database className="text-muted h-4 w-4 shrink-0" />
        <p className="text-muted text-[11.5px]">
          No records catalogued yet. Database results from the agent will be filed here with their
          source identifiers.
        </p>
      </div>
    );
  }

  return (
    <div className="h-full space-y-2 overflow-y-auto px-3 py-2.5">
      {records.map((record, index) => (
        <article
          key={`${record.database}-${record.id}-${record.title}`}
          className="surface-subtle border-hairline rounded-[4px] border p-2"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono-num text-[10px] font-semibold text-[var(--accent)]">
              {record.database}
            </span>
            <span className="font-mono-num text-muted truncate text-[9.5px]">
              Rec. {String(index + 1).padStart(2, "0")} · {record.id}
            </span>
          </div>
          <h4 className="text-primary mt-0.5 text-[11.5px] font-medium leading-snug">
            {record.title}
          </h4>
          {record.subtitle && (
            <p className="font-mono-num text-muted mt-0.5 text-[9.5px]">{record.subtitle}</p>
          )}
          <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5">
            {record.fields.map((field) => (
              <span key={field.label} className="text-[10.5px] leading-snug">
                <span className="font-mono-num text-muted text-[9.5px] uppercase tracking-wide">
                  {field.label}:
                </span>{" "}
                <span className="text-secondary">{field.value}</span>
              </span>
            ))}
          </div>
          {record.url && (
            <a
              href={record.url}
              target="_blank"
              rel="noreferrer"
              className="font-mono-num mt-1.5 inline-flex items-center gap-1 text-[9.5px] uppercase tracking-wider text-[var(--accent)] hover:underline"
            >
              Open record <ArrowUpRight className="h-3 w-3" />
            </a>
          )}
        </article>
      ))}
    </div>
  );
}

function RendersPane({
  renders,
  rendering,
  viewports,
  onRender,
}: {
  renders: RenderArtifact[];
  rendering: boolean;
  viewports: Record<ViewportKey, ViewportState>;
  onRender: (key: ViewportKey, style: string, highlightLigands: boolean) => void;
}) {
  const [style, setStyle] = useState("cartoon");
  const [ligands, setLigands] = useState(true);
  const [open, setOpen] = useState<string | null>(null);
  const [index, setIndex] = useState(0);

  const active = renders.find((render) => render.id === open);

  return (
    <>
      <div className="flex h-full flex-col gap-1.5 px-3 py-2">
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <span className="font-mono-num text-muted text-[10px] uppercase tracking-wider">
            Manual PyMOL plate
          </span>
          <select
            aria-label="Render style"
            value={style}
            onChange={(event) => setStyle(event.target.value)}
            className="btn-flat px-1.5 py-[2px] text-[10.5px] focus:outline-none"
          >
            {STYLES.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
          <label className="font-mono-num text-secondary flex items-center gap-1 text-[10px]">
            <input
              type="checkbox"
              checked={ligands}
              onChange={(event) => setLigands(event.target.checked)}
              className="accent-checkbox h-3 w-3"
            />
            ligands
          </label>
          {(["A", "B"] as const).map((key) => (
            <button
              key={key}
              type="button"
              disabled={!viewports[key].source || rendering}
              onClick={() => onRender(key, style, ligands)}
              className="btn-flat font-mono-num flex items-center gap-1 px-1.5 py-[2px] text-[10px]"
              title={
                viewports[key].source
                  ? `Render Viewport ${key} (${sourceId(viewports[key].source)}) with PyMOL`
                  : `Viewport ${key} is empty`
              }
            >
              {rendering ? (
                <Loader2 className="h-2.5 w-2.5 animate-spin" />
              ) : (
                <Sparkles className="h-2.5 w-2.5" />
              )}
              Render {key}
            </button>
          ))}
          <span className="font-mono-num text-muted ml-auto hidden text-[9.5px] sm:inline">
            {rendering ? "Ray-tracing…" : "Ray-traced on demand"}
          </span>
        </div>

        {renders.length === 0 ? (
          <div className="flex min-h-0 flex-1 items-center justify-center gap-2 text-center">
            <ImageIcon className="text-muted h-4 w-4 shrink-0" />
            <p className="text-muted text-[11.5px]">
              No plates exposed yet. Ask the agent to render a structure, or ray-trace a mounted
              viewport above.
            </p>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 gap-2 overflow-x-auto pb-0.5">
            {renders.map((render, plateIndex) => {
              const image = render.images[0];
              if (!image) return null;
              return (
                <button
                  key={render.id}
                  type="button"
                  onClick={() => {
                    setOpen(render.id);
                    setIndex(0);
                  }}
                  className="surface-subtle border-hairline hover:border-[var(--border-strong)] group flex w-[150px] shrink-0 items-center gap-2 rounded-[4px] border p-1.5 text-left"
                  title="Inspect plate"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={image.url}
                    alt={image.label}
                    className="h-full max-h-[80px] w-[86px] shrink-0 rounded-[2px] bg-white object-contain"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-mono-num text-muted text-[9px] uppercase tracking-wider">
                      Plate {String(plateIndex + 1).padStart(2, "0")}
                    </div>
                    <div className="text-primary mt-0.5 line-clamp-2 text-[10.5px] font-medium leading-snug">
                      {render.caption ?? render.structure.title ?? sourceId(render.source)}
                    </div>
                    <div className="font-mono-num text-muted mt-0.5 truncate text-[9px]">
                      {sourceId(render.source)} · {render.images.length} view
                      {render.images.length === 1 ? "" : "s"}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {active && active.images[index] && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm sm:p-6"
          onClick={() => setOpen(null)}
        >
          <div
            className="surface-panel border-hairline flex max-h-full w-full max-w-4xl flex-col rounded-[6px] border shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="border-hairline flex items-center justify-between gap-3 border-b px-4 py-2.5">
              <div className="min-w-0">
                <p className="font-mono-num text-muted text-[9.5px] uppercase tracking-[0.16em]">
                  Plate inspection
                </p>
                <p className="text-primary mt-0.5 truncate text-[14px] font-semibold">
                  {active.caption ?? active.structure.title ?? sourceId(active.source)}
                </p>
                <p className="font-mono-num text-muted mt-0.5 truncate text-[9.5px]">
                  {active.source} · {active.images[index].label} · {active.structure.n_residues}{" "}
                  residues · {active.structure.n_atoms} atoms
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <a
                  href={active.images[index].url}
                  download
                  className="btn-flat flex h-8 w-8 items-center justify-center"
                  title="Download PNG"
                >
                  <Download className="h-3.5 w-3.5" />
                </a>
                <button
                  type="button"
                  onClick={() => setOpen(null)}
                  className="btn-flat flex h-8 w-8 items-center justify-center"
                  title="Close"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-[#0c0f14] p-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={active.images[index].url}
                alt={active.images[index].label}
                className="max-h-[68vh] w-auto object-contain"
              />
              {active.images.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      setIndex((value) => (value - 1 + active.images.length) % active.images.length)
                    }
                    className="absolute left-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-[4px] border border-white/25 bg-black/60 text-white hover:bg-black/80"
                    title="Previous view"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setIndex((value) => (value + 1) % active.images.length)}
                    className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-[4px] border border-white/25 bg-black/60 text-white hover:bg-black/80"
                    title="Next view"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </>
              )}
            </div>

            {active.images.length > 1 && (
              <div className="border-hairline flex gap-2 border-t p-2.5">
                {active.images.map((image, imageIndex) => (
                  <button
                    key={image.url}
                    type="button"
                    onClick={() => setIndex(imageIndex)}
                    className={`overflow-hidden rounded-[3px] border p-0.5 ${
                      imageIndex === index
                        ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                        : "border-hairline"
                    }`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={image.url} alt={image.label} className="h-14 w-20 object-cover" />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
