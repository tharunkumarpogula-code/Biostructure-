"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Boxes,
  Loader2,
  Maximize2,
  MousePointerClick,
  Palette,
  Pause,
  Play,
  RotateCcw,
  TriangleAlert,
} from "lucide-react";

interface MoleculeViewerProps {
  source?: string;
  label?: string;
  chainCount?: number;
  residueCount?: number;
}

type Repr = "cartoon" | "surface" | "ball+stick";
type Scheme = "chainname" | "residueindex" | "sstruc" | "uniform";

const REPS: { id: Repr; label: string }[] = [
  { id: "cartoon", label: "Cartoon" },
  { id: "surface", label: "Surface" },
  { id: "ball+stick", label: "Atoms" },
];

const SCHEMES: { id: Scheme; label: string }[] = [
  { id: "chainname", label: "Chain" },
  { id: "residueindex", label: "Rainbow" },
  { id: "sstruc", label: "Secondary" },
  { id: "uniform", label: "Mono" },
];

const REPR_OPTS: Record<Repr, Record<string, unknown>> = {
  cartoon: { aspectRatio: 4, quality: "high" },
  surface: { opacity: 0.85, quality: "medium" },
  "ball+stick": { radiusScale: 0.9 },
};

/* eslint-disable @typescript-eslint/no-explicit-any */

export default function MolecularViewer({
  source,
  label,
  chainCount,
  residueCount,
}: MoleculeViewerProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<any>(null);
  const compRef = useRef<any>(null);
  const [ready, setReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [repr, setRepr] = useState<Repr>("cartoon");
  const [scheme, setScheme] = useState<Scheme>("chainname");
  const [spinning, setSpinning] = useState(true);

  // Boot the NGL stage once, on the client only.
  useEffect(() => {
    let disposed = false;
    let stage: any = null;

    import("ngl")
      .then((mod) => {
        const NGL = (mod as any).default ?? mod;
        if (disposed || !hostRef.current) return;
        stage = new NGL.Stage(hostRef.current, {
          backgroundColor: "#070c14",
          tooltip: true,
          ambientIntensity: 0.35,
          lightIntensity: 1.1,
          fogNear: 80,
          fogFar: 130,
        });
        stage.setParameters({ sampleLevel: 1, clipNear: 0, clipFar: 100 });
        stage.setSpin(true);
        stageRef.current = stage;
        setReady(true);
      })
      .catch(() => setError("WebGL viewer failed to initialise"));

    return () => {
      disposed = true;
      try {
        stageRef.current?.dispose();
      } catch {
        /* ignore */
      }
      stageRef.current = null;
    };
  }, []);

  const applyRepresentation = useCallback((comp: any, nextRepr: Repr, nextScheme: Scheme) => {
    comp.removeAllRepresentations();
    comp.addRepresentation(nextRepr, {
      ...REPR_OPTS[nextRepr],
      colorScheme: nextScheme,
      colorValue: nextScheme === "uniform" ? "#8fb4ff" : undefined,
      sele: "polymer",
    });
    comp.addRepresentation("ball+stick", {
      sele: "hetero and not water",
      colorScheme: "element",
      radiusScale: 1.4,
    });
    stageRef.current?.viewer?.requestRender();
  }, []);

  // Load the structure whenever the source changes.
  useEffect(() => {
    if (!ready || !source) return;
    const stage = stageRef.current;
    if (!stage) return;
    let cancelled = false;

    setLoading(true);
    setError(null);
    try {
      stage.removeAllComponents();
    } catch {
      /* ignore */
    }
    compRef.current = null;

    stage
      .loadFile(`/api/structure?source=${encodeURIComponent(source)}`, { ext: "pdb" })
      .then((comp: any) => {
        if (cancelled) return;
        compRef.current = comp;
        applyRepresentation(comp, repr, scheme);
        comp.autoView();
        stage.setSpin(spinning);
      })
      .catch(() => {
        if (!cancelled) setError(`Could not load ${source}`);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, source]);

  // Re-style without reloading coordinates.
  useEffect(() => {
    if (compRef.current) applyRepresentation(compRef.current, repr, scheme);
  }, [repr, scheme, applyRepresentation]);

  useEffect(() => {
    stageRef.current?.setSpin(spinning);
  }, [spinning]);

  const reset = () => {
    compRef.current?.autoView(600);
    setSpinning(true);
  };

  const goFullscreen = () => {
    hostRef.current?.parentElement?.requestFullscreen?.().catch(() => undefined);
  };

  return (
    <div className="relative h-full w-full overflow-hidden rounded-xl border border-white/8 bg-[#070c14]">
      <div ref={hostRef} className="absolute inset-0" />

      {/* top-left identity chip */}
      {source && (
        <div className="pointer-events-none absolute left-3 top-3 z-10 flex max-w-[75%] flex-col gap-1.5">
          <div className="pointer-events-auto flex w-fit items-center gap-2 rounded-lg border border-white/10 bg-black/55 px-2.5 py-1.5 backdrop-blur-md">
            <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-cyan-300">
              {source.split(":")[0]}
            </span>
            <span className="font-mono text-xs text-slate-200">{source.split(":")[1]}</span>
          </div>
          {label && (
            <span className="w-fit max-w-full truncate rounded-md bg-black/40 px-2 py-1 text-[11px] text-slate-400 backdrop-blur-sm">
              {label}
            </span>
          )}
        </div>
      )}

      {/* top-right stats */}
      {source && (chainCount || residueCount) && (
        <div className="pointer-events-none absolute right-3 top-3 z-10 flex gap-1.5">
          {chainCount ? (
            <span className="rounded-md border border-white/10 bg-black/50 px-2 py-1 text-[11px] text-slate-300 backdrop-blur-sm">
              {chainCount} chain{chainCount > 1 ? "s" : ""}
            </span>
          ) : null}
          {residueCount ? (
            <span className="rounded-md border border-white/10 bg-black/50 px-2 py-1 text-[11px] text-slate-300 backdrop-blur-sm">
              {residueCount.toLocaleString()} res
            </span>
          ) : null}
        </div>
      )}

      {/* empty state */}
      {!source && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 px-8 text-center">
          <div className="relative flex size-16 items-center justify-center rounded-2xl border border-cyan-400/20 bg-cyan-400/5">
            <Boxes className="size-7 text-cyan-300/80" />
            <span className="absolute inset-0 animate-ping rounded-2xl border border-cyan-400/20" />
          </div>
          <p className="max-w-xs text-sm font-medium text-slate-300">No structure loaded</p>
          <p className="max-w-xs text-xs leading-relaxed text-slate-500">
            Ask the agent about a protein, gene or drug target — it will resolve the structure from
            UniProt / PDB / AlphaFold and load it here.
          </p>
          <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-600">
            <MousePointerClick className="size-3" /> drag to rotate · scroll to zoom
          </div>
        </div>
      )}

      {loading && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/40 backdrop-blur-[2px]">
          <div className="flex items-center gap-2 rounded-full border border-white/10 bg-black/60 px-3 py-1.5 text-xs text-cyan-200">
            <Loader2 className="size-3.5 animate-spin" /> fetching coordinates
          </div>
        </div>
      )}

      {error && (
        <div className="absolute inset-x-4 top-16 z-20 flex items-center gap-2 rounded-lg border border-rose-400/25 bg-rose-950/70 px-3 py-2 text-xs text-rose-200 backdrop-blur">
          <TriangleAlert className="size-3.5 shrink-0" /> {error}
        </div>
      )}

      {/* toolbar */}
      {source && (
        <div className="absolute inset-x-0 bottom-0 z-10 flex flex-wrap items-center gap-1.5 border-t border-white/8 bg-black/55 px-2.5 py-2 backdrop-blur-md">
          <div className="flex items-center gap-0.5 rounded-lg bg-white/5 p-0.5">
            {REPS.map((item) => (
              <button
                key={item.id}
                onClick={() => setRepr(item.id)}
                className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                  repr === item.id
                    ? "bg-cyan-400/20 text-cyan-200"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-0.5 rounded-lg bg-white/5 p-0.5">
            <Palette className="ml-1 size-3 text-slate-500" />
            {SCHEMES.map((item) => (
              <button
                key={item.id}
                onClick={() => setScheme(item.id)}
                title={item.label}
                className={`rounded-md px-1.5 py-1 text-[11px] font-medium transition ${
                  scheme === item.id
                    ? "bg-violet-400/20 text-violet-200"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="ml-auto flex items-center gap-0.5">
            <button
              onClick={() => setSpinning((v) => !v)}
              title={spinning ? "Pause rotation" : "Auto-rotate"}
              className="rounded-md p-1.5 text-slate-400 transition hover:bg-white/5 hover:text-slate-200"
            >
              {spinning ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
            </button>
            <button
              onClick={reset}
              title="Reset camera"
              className="rounded-md p-1.5 text-slate-400 transition hover:bg-white/5 hover:text-slate-200"
            >
              <RotateCcw className="size-3.5" />
            </button>
            <button
              onClick={goFullscreen}
              title="Fullscreen"
              className="rounded-md p-1.5 text-slate-400 transition hover:bg-white/5 hover:text-slate-200"
            >
              <Maximize2 className="size-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
