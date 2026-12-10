"use client";

import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Download, ImageIcon, Sparkles, X } from "lucide-react";
import type { Artifact } from "@/lib/types";

type RenderArtifact = Extract<Artifact, { kind: "render" }>;

interface Props {
  renders: RenderArtifact[];
  onManualRender?: (style: string, highlightLigands: boolean) => void;
  busy?: boolean;
  canRender: boolean;
}

const STYLES = ["cartoon", "surface", "ribbon", "sticks"];

export default function RenderGallery({ renders, onManualRender, busy, canRender }: Props) {
  const [open, setOpen] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [style, setStyle] = useState("cartoon");
  const [ligands, setLigands] = useState(true);

  const active = useMemo(() => renders.find((r) => r.id === open), [open, renders]);

  if (renders.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
        <div className="flex size-14 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.03]">
          <ImageIcon className="size-6 text-slate-500" />
        </div>
        <div>
          <p className="text-sm font-medium text-slate-300">No ray-traced images yet</p>
          <p className="mx-auto mt-1 max-w-xs text-xs leading-relaxed text-slate-500">
            PyMOL renders appear here. Ask the agent to visualise a structure, or generate one from
            the loaded coordinates.
          </p>
        </div>
        {canRender && (
          <div className="mt-2 flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] p-1.5">
            <select
              value={style}
              onChange={(e) => setStyle(e.target.value)}
              className="rounded-lg bg-transparent px-2 py-1 text-xs text-slate-300 outline-none"
            >
              {STYLES.map((s) => (
                <option key={s} value={s} className="bg-slate-900">
                  {s}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-1.5 px-1 text-xs text-slate-400">
              <input
                type="checkbox"
                checked={ligands}
                onChange={(e) => setLigands(e.target.checked)}
                className="accent-cyan-400"
              />
              ligands
            </label>
            <button
              onClick={() => onManualRender?.(style, ligands)}
              disabled={busy}
              className="flex items-center gap-1.5 rounded-lg bg-cyan-400/15 px-2.5 py-1.5 text-xs font-medium text-cyan-200 transition hover:bg-cyan-400/25 disabled:opacity-50"
            >
              <Sparkles className="size-3.5" /> Ray-trace
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <>
      <div className="grid grid-cols-1 gap-3 p-3 sm:grid-cols-2">
        {renders.map((render) => {
          const image = render.images[0];
          return (
            <button
              key={render.id}
              onClick={() => {
                setOpen(render.id);
                setIndex(0);
              }}
              className="group card animate-rise overflow-hidden text-left transition hover:border-cyan-400/30"
            >
              <div className="relative aspect-4/3 overflow-hidden bg-[#0b1220]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={image.url}
                  alt={image.label}
                  className="size-full object-cover transition duration-500 group-hover:scale-[1.03]"
                />
                <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/80 to-transparent px-2.5 pb-2 pt-8">
                  <span className="font-mono text-[11px] text-cyan-200">{render.source}</span>
                  {render.images.length > 1 && (
                    <span className="rounded-full bg-black/60 px-2 py-0.5 text-[10px] text-slate-300">
                      {render.images.length} views
                    </span>
                  )}
                </div>
              </div>
              <div className="space-y-1.5 px-3 py-2.5">
                <p className="truncate text-xs font-medium text-slate-200">
                  {render.caption ?? render.structure.title ?? render.source}
                </p>
                <div className="flex flex-wrap gap-1">
                  <Chip>{render.spec.style ?? "cartoon"}</Chip>
                  <Chip>{render.spec.color ?? "spectrum"}</Chip>
                  {render.spec.highlight_ligands && <Chip>ligands</Chip>}
                  {render.structure.n_chains > 0 && (
                    <Chip>
                      {render.structure.n_chains}{" "}
                      {render.structure.n_chains === 1 ? "chain" : "chains"}
                    </Chip>
                  )}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {active && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6 backdrop-blur-sm"
          onClick={() => setOpen(null)}
        >
          <div
            className="relative max-h-full w-full max-w-4xl overflow-hidden rounded-2xl border border-white/10 bg-[#080d16] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/8 px-4 py-2.5">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-slate-200">
                  {active.caption ?? active.structure.title ?? active.source}
                </p>
                <p className="font-mono text-[11px] text-slate-500">
                  {active.source} · {active.images[index]?.label} · {active.structure.n_residues}{" "}
                  residues · {active.structure.n_atoms} atoms
                </p>
              </div>
              <div className="flex items-center gap-1">
                <a
                  href={active.images[index]?.url}
                  download
                  className="rounded-lg p-1.5 text-slate-400 transition hover:bg-white/5 hover:text-slate-200"
                  title="Download PNG"
                >
                  <Download className="size-4" />
                </a>
                <button
                  onClick={() => setOpen(null)}
                  className="rounded-lg p-1.5 text-slate-400 transition hover:bg-white/5 hover:text-slate-200"
                >
                  <X className="size-4" />
                </button>
              </div>
            </div>

            <div className="relative bg-[#0b1220]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={active.images[index]?.url}
                alt={active.images[index]?.label}
                className="mx-auto max-h-[68vh] w-auto object-contain"
              />
              {active.images.length > 1 && (
                <>
                  <button
                    onClick={() => setIndex((i) => (i - 1 + active.images.length) % active.images.length)}
                    className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full border border-white/10 bg-black/60 p-2 text-slate-200 transition hover:bg-black/80"
                  >
                    <ChevronLeft className="size-4" />
                  </button>
                  <button
                    onClick={() => setIndex((i) => (i + 1) % active.images.length)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full border border-white/10 bg-black/60 p-2 text-slate-200 transition hover:bg-black/80"
                  >
                    <ChevronRight className="size-4" />
                  </button>
                </>
              )}
            </div>

            {active.images.length > 1 && (
              <div className="flex gap-2 border-t border-white/8 p-2.5">
                {active.images.map((image, i) => (
                  <button
                    key={image.url}
                    onClick={() => setIndex(i)}
                    className={`overflow-hidden rounded-lg border transition ${
                      i === index ? "border-cyan-400/60" : "border-white/8 hover:border-white/20"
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

function Chip({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded-md bg-white/5 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-slate-400">
      {children}
    </span>
  );
}
