"use client";

import { useMemo, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ImageIcon,
  Sparkles,
  X,
} from "lucide-react";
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
        <div className="flex size-14 items-center justify-center border border-rule-strong bg-card">
          <ImageIcon className="size-6 text-ink-faint" strokeWidth={1.4} />
        </div>
        <div>
          <p className="font-serif text-base text-ink">No plates exposed yet</p>
          <p className="mx-auto mt-1 max-w-xs text-[11.5px] leading-relaxed text-ink-faint">
            PyMOL ray-traces appear here as mounted plates. Ask the agent to visualise a structure,
            or expose one from the mounted coordinates.
          </p>
        </div>
        {canRender && (
          <div className="mt-1 flex flex-wrap items-center justify-center gap-2 border border-rule bg-card p-2">
            <label htmlFor="plate-style" className="lab-label">
              Style
            </label>
            <select
              id="plate-style"
              value={style}
              onChange={(e) => setStyle(e.target.value)}
              className="border border-rule bg-paper px-1.5 py-1 font-mono text-[10px] uppercase tracking-[0.04em] text-ink-soft outline-none"
            >
              {STYLES.map((s) => (
                <option key={s} value={s} className="bg-paper text-ink">
                  {s}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-1.5 px-1 font-mono text-[9px] uppercase tracking-[0.1em] text-ink-soft">
              <input
                type="checkbox"
                checked={ligands}
                onChange={(e) => setLigands(e.target.checked)}
                className="accent-ink"
              />
              ligands
            </label>
            <button
              onClick={() => onManualRender?.(style, ligands)}
              disabled={busy}
              className="flex items-center gap-1.5 border border-ink bg-ink px-2.5 py-1.5 font-mono text-[9px] uppercase tracking-[0.12em] text-paper transition hover:bg-ink-soft disabled:border-rule-strong disabled:bg-paper-2 disabled:text-ink-faint"
            >
              <Sparkles className="size-3" /> Expose plate
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <>
      <div className="grid grid-cols-1 gap-3 p-3 sm:grid-cols-2">
        {renders.map((render, plateIndex) => {
          const image = render.images[0];
          return (
            <button
              key={render.id}
              onClick={() => {
                setOpen(render.id);
                setIndex(0);
              }}
              className="group border border-rule bg-card p-2.5 text-left transition hover:border-ink/50 hover:shadow-[2px_2px_0_0_rgba(27,26,23,0.08)]"
            >
              <div className="plate-mat relative border border-ink/20 p-1">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={image.url}
                  alt={image.label}
                  className="aspect-4/3 w-full object-cover transition duration-500 group-hover:opacity-95"
                />
                <span className="absolute left-2 top-2 border border-paper/25 bg-paper/95 px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.14em] text-ink">
                  Plate {String(plateIndex + 1).padStart(2, "0")}
                </span>
                {render.images.length > 1 && (
                  <span className="absolute right-2 top-2 border border-paper/20 bg-black/60 px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.12em] text-paper/80">
                    {render.images.length} views
                  </span>
                )}
              </div>
              <div className="mt-2 space-y-1.5">
                <p className="truncate font-serif text-[13px] font-medium text-ink">
                  {render.caption ?? render.structure.title ?? render.source}
                </p>
                <div className="flex items-center justify-between gap-2 border-t border-dotted border-rule pt-1.5">
                  <span className="truncate font-mono text-[9px] uppercase tracking-[0.1em] text-ink-faint">
                    {render.source}
                  </span>
                  <span className="shrink-0 font-mono text-[9px] text-ink-faint">
                    {render.structure.n_residues} res
                  </span>
                </div>
                <div className="flex flex-wrap gap-1 pt-0.5">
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/70 p-4 backdrop-blur-sm sm:p-6"
          onClick={() => setOpen(null)}
        >
          <div
            className="relative flex max-h-full w-full max-w-4xl flex-col border border-ink bg-paper shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-rule px-4 py-2.5">
              <div className="min-w-0">
                <p className="lab-label">Plate inspection</p>
                <p className="mt-0.5 truncate font-serif text-[15px] font-semibold text-ink">
                  {active.caption ?? active.structure.title ?? active.source}
                </p>
                <p className="mt-0.5 font-mono text-[9px] uppercase tracking-[0.08em] text-ink-faint">
                  {active.source} · {active.images[index]?.label} · {active.structure.n_residues}{" "}
                  residues · {active.structure.n_atoms} atoms
                </p>
              </div>
              <div className="flex items-center gap-1">
                <a
                  href={active.images[index]?.url}
                  download
                  className="flex size-8 items-center justify-center border border-rule bg-card text-ink-faint transition hover:border-ink hover:text-ink"
                  title="Download PNG"
                >
                  <Download className="size-3.5" />
                </a>
                <button
                  onClick={() => setOpen(null)}
                  className="flex size-8 items-center justify-center border border-rule bg-card text-ink-faint transition hover:border-ink hover:text-ink"
                  title="Close"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            </div>

            <div className="plate-mat relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={active.images[index]?.url}
                alt={active.images[index]?.label}
                className="max-h-[66vh] w-auto object-contain"
              />
              {active.images.length > 1 && (
                <>
                  <button
                    onClick={() =>
                      setIndex((i) => (i - 1 + active.images.length) % active.images.length)
                    }
                    className="absolute left-2 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center border border-paper/25 bg-black/60 text-paper transition hover:bg-black/80"
                    title="Previous view"
                  >
                    <ChevronLeft className="size-4" />
                  </button>
                  <button
                    onClick={() => setIndex((i) => (i + 1) % active.images.length)}
                    className="absolute right-2 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center border border-paper/25 bg-black/60 text-paper transition hover:bg-black/80"
                    title="Next view"
                  >
                    <ChevronRight className="size-4" />
                  </button>
                </>
              )}
            </div>

            {active.images.length > 1 && (
              <div className="flex gap-2 border-t border-rule p-2.5">
                {active.images.map((image, i) => (
                  <button
                    key={image.url}
                    onClick={() => setIndex(i)}
                    className={`overflow-hidden border p-0.5 transition ${
                      i === index
                        ? "border-ink bg-paper-3"
                        : "border-rule hover:border-rule-strong"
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
    <span className="border border-rule bg-paper-2 px-1.5 py-0.5 font-mono text-[8.5px] uppercase tracking-[0.1em] text-ink-faint">
      {children}
    </span>
  );
}
