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
          backgroundColor: "#0a0e0c",
          tooltip: true,
          ambientIntensity: 0.38,
          lightIntensity: 1.15,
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

  // Keep the instrument canvas tied to its frame, even when the panel is
  // revealed after mount (mobile layout, tab switches).
  useEffect(() => {
    if (!ready) return;
    const host = hostRef.current;
    const stage = stageRef.current;
    if (!host || !stage) return;

    let frame = 0;
    const resize = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        try {
          stage.handleResize();
        } catch {
          /* ignore */
        }
      });
    };

    const observer = new ResizeObserver(resize);
    observer.observe(host);
    resize();

    return () => {
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [ready]);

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
    <div className="relative h-full w-full overflow-hidden border border-ink bg-[#0a0e0c] shadow-[inset_0_0_0_1px_rgba(245,241,232,0.06)]">
      <div ref={hostRef} className="absolute inset-0" />
      <div className="instrument-grid pointer-events-none absolute inset-0 z-[4]" />

      {/* instrument corner marks */}
      <span className="pointer-events-none absolute left-2 top-2 z-[5] size-3 border-l border-t border-paper/25" />
      <span className="pointer-events-none absolute right-2 top-2 z-[5] size-3 border-r border-t border-paper/25" />
      <span className="pointer-events-none absolute bottom-2 left-2 z-[5] size-3 border-b border-l border-paper/25" />
      <span className="pointer-events-none absolute bottom-2 right-2 z-[5] size-3 border-b border-r border-paper/25" />

      {/* top-left identity chip */}
      {source && (
        <div className="pointer-events-none absolute left-3 top-3 z-10 flex max-w-[75%] flex-col gap-1.5">
          <div className="pointer-events-auto flex w-fit items-center gap-2 border border-paper/25 bg-paper/95 px-2 py-1 text-ink shadow-sm">
            <span className="font-mono text-[8px] uppercase tracking-[0.16em] text-ink-faint">
              {source.split(":")[0]}
            </span>
            <span className="h-3 w-px bg-rule-strong" />
            <span className="font-mono text-[11px] font-semibold tracking-[0.06em]">
              {source.split(":")[1]}
            </span>
          </div>
          {label && (
            <span className="w-fit max-w-full truncate border border-paper/15 bg-black/55 px-2 py-1 font-serif text-[11px] italic text-paper/85 backdrop-blur-sm">
              {label}
            </span>
          )}
        </div>
      )}

      {/* top-right stats */}
      {source && (chainCount || residueCount) && (
        <div className="pointer-events-none absolute right-3 top-3 z-10 flex gap-1.5">
          {chainCount ? (
            <span className="border border-paper/20 bg-black/45 px-2 py-1 font-mono text-[9px] uppercase tracking-[0.1em] text-paper/75 backdrop-blur-sm">
              {chainCount} chain{chainCount > 1 ? "s" : ""}
            </span>
          ) : null}
          {residueCount ? (
            <span className="border border-paper/20 bg-black/45 px-2 py-1 font-mono text-[9px] uppercase tracking-[0.1em] text-paper/75 backdrop-blur-sm">
              {residueCount.toLocaleString()} res
            </span>
          ) : null}
        </div>
      )}

      {/* empty state */}
      {!source && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 px-8 text-center">
          <div className="relative flex size-16 items-center justify-center border border-paper/25">
            <Boxes className="size-7 text-paper/55" strokeWidth={1.3} />
            <span className="absolute -left-px -top-px size-2 border-l border-t border-brass" />
            <span className="absolute -bottom-px -right-px size-2 border-b border-r border-brass" />
          </div>
          <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-paper/40">
            Instrument standby
          </p>
          <p className="max-w-xs font-serif text-lg text-paper/80">No specimen mounted</p>
          <p className="max-w-xs text-[11.5px] leading-relaxed text-paper/45">
            Ask the agent about a protein, gene or drug target — it will resolve the entry from
            UniProt / PDB / AlphaFold and mount the coordinates here.
          </p>
          <div className="mt-1 flex items-center gap-1.5 font-mono text-[8.5px] uppercase tracking-[0.14em] text-paper/35">
            <MousePointerClick className="size-3" /> drag to rotate · scroll to zoom
          </div>
        </div>
      )}

      {loading && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/45 backdrop-blur-[2px]">
          <div className="flex items-center gap-2 border border-paper/25 bg-black/70 px-3 py-1.5 font-mono text-[9.5px] uppercase tracking-[0.14em] text-paper/80">
            <Loader2 className="size-3.5 animate-spin text-brass-soft" /> fetching coordinates
          </div>
        </div>
      )}

      {error && (
        <div className="absolute inset-x-4 top-16 z-20 flex items-center gap-2 border-l-2 border-oxblood bg-[#2a1717] px-3 py-2 text-[11.5px] text-[#f0d9d4]">
          <TriangleAlert className="size-3.5 shrink-0" /> {error}
        </div>
      )}

      {/* control strip */}
      {source && (
        <div className="absolute inset-x-0 bottom-0 z-10 border-t border-paper/15 bg-paper/95 px-2 py-1.5 text-ink backdrop-blur-md">
          <div className="flex flex-wrap items-center gap-1.5">
            <ControlGroup label="Repr">
              {REPS.map((item) => (
                <ControlButton
                  key={item.id}
                  active={repr === item.id}
                  onClick={() => setRepr(item.id)}
                >
                  {item.label}
                </ControlButton>
              ))}
            </ControlGroup>

            <ControlGroup label="Colour" icon>
              {SCHEMES.map((item) => (
                <ControlButton
                  key={item.id}
                  active={scheme === item.id}
                  onClick={() => setScheme(item.id)}
                  title={item.label}
                >
                  {item.label}
                </ControlButton>
              ))}
            </ControlGroup>

            <div className="ml-auto flex items-center gap-0.5">
              <ToolButton
                onClick={() => setSpinning((v) => !v)}
                title={spinning ? "Pause rotation" : "Auto-rotate"}
              >
                {spinning ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
              </ToolButton>
              <ToolButton onClick={reset} title="Reset camera">
                <RotateCcw className="size-3.5" />
              </ToolButton>
              <ToolButton onClick={goFullscreen} title="Fullscreen">
                <Maximize2 className="size-3.5" />
              </ToolButton>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ControlGroup({
  label,
  icon,
  children,
}: {
  label: string;
  icon?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-0.5 border border-rule bg-card p-0.5">
      {icon ? (
        <Palette className="ml-1 size-2.5 text-ink-faint" />
      ) : (
        <span className="px-1 font-mono text-[8px] uppercase tracking-[0.14em] text-ink-faint">
          {label}
        </span>
      )}
      {children}
    </div>
  );
}

function ControlButton({
  active,
  onClick,
  title,
  children,
}: {
  active: boolean;
  onClick: () => void;
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      title={title}
      aria-pressed={active}
      className={`px-1.5 py-0.5 font-mono text-[8.5px] uppercase tracking-[0.06em] transition ${
        active ? "bg-ink text-paper" : "text-ink-faint hover:bg-paper-2 hover:text-ink"
      }`}
    >
      {children}
    </button>
  );
}

function ToolButton({
  onClick,
  title,
  children,
}: {
  onClick: () => void;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      title={title}
      className="flex size-7 items-center justify-center border border-transparent text-ink-faint transition hover:border-rule hover:bg-card hover:text-ink"
    >
      {children}
    </button>
  );
}
