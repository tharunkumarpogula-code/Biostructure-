"use client";

/* eslint-disable @typescript-eslint/no-explicit-any */

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { Boxes, ImageIcon, Loader2, RotateCcw, TriangleAlert } from "lucide-react";
import {
  COLORS,
  REPS,
  isAlphaFold,
  sourceId,
  viewportTitle,
  type CameraState,
  type ChainResidues,
  type SelectedResidue,
  type StructureColor,
  type StructureRep,
  type ViewportKey,
  type ViewportState,
} from "@/lib/workbench";

export interface StructureViewportHandle {
  focusResidue: (chain: string, resno: number) => void;
  resetCamera: () => void;
  getCamera: () => CameraState | null;
  applyCamera: (camera: CameraState) => void;
  snapshot: () => Promise<Blob | null>;
  resize: () => void;
}

interface Props {
  viewportKey: ViewportKey;
  viewport: ViewportState;
  selected?: SelectedResidue | null;
  active: boolean;
  hidden?: boolean;
  rendering?: boolean;
  onActivate: () => void;
  onRep: (rep: StructureRep) => void;
  onColor: (color: StructureColor) => void;
  onToggleBg: () => void;
  onReset: () => void;
  onRender?: () => void;
  onResidues: (key: ViewportKey, chains: ChainResidues | undefined) => void;
  onCameraChange?: (key: ViewportKey, camera: CameraState) => void;
}

const THREE_TO_ONE: Record<string, string> = {
  ALA: "A",
  ARG: "R",
  ASN: "N",
  ASP: "D",
  CYS: "C",
  GLN: "Q",
  GLU: "E",
  GLY: "G",
  HIS: "H",
  ILE: "I",
  LEU: "L",
  LYS: "K",
  MET: "M",
  PHE: "F",
  PRO: "P",
  SER: "S",
  THR: "T",
  TRP: "W",
  TYR: "Y",
  VAL: "V",
  MSE: "M",
  SEC: "U",
  PYL: "O",
  DA: "A",
  DT: "T",
  DG: "G",
  DC: "C",
  DU: "U",
  A: "A",
  C: "C",
  G: "G",
  U: "U",
  I: "I",
};

function colorParams(color: StructureColor): Record<string, unknown> {
  if (color === "plddt") {
    return {
      colorScheme: "bfactor",
      colorScale: ["#0053D6", "#65CBF3", "#FFDB13", "#FF7D45"],
      colorDomain: [50, 90],
    };
  }
  if (color === "secondary") {
    return { colorScheme: "sstruc" };
  }
  if (color === "hydro") {
    return {
      colorScheme: "hydrophobicity",
      colorScale: ["#0284C7", "#64748B", "#D97706"],
      colorDomain: [-4.5, 4.5],
    };
  }
  return { colorScheme: "chainname" };
}

function selectionFor(chain: string, resno: number): string {
  const chainPart = chain && chain !== "?" ? `:${chain} and ` : "";
  return `${chainPart}${resno}`;
}

const StructureViewport = forwardRef<StructureViewportHandle, Props>(function StructureViewport(
  {
    viewportKey,
    viewport,
    selected,
    active,
    hidden = false,
    rendering = false,
    onActivate,
    onRep,
    onColor,
    onToggleBg,
    onReset,
    onRender,
    onResidues,
    onCameraChange,
  },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<any>(null);
  const nglRef = useRef<any>(null);
  const compRef = useRef<any>(null);
  const configRef = useRef({
    rep: viewport.rep,
    color: viewport.color,
    selected: selected ?? null,
  });
  const onCameraChangeRef = useRef(onCameraChange);
  const onResiduesRef = useRef(onResidues);
  const suppressCameraRef = useRef(false);
  const suppressUntilRef = useRef(0);
  const initialBgRef = useRef(viewport.bg);

  const [ready, setReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const source = viewport.source;

  useEffect(() => {
    configRef.current = { rep: viewport.rep, color: viewport.color, selected: selected ?? null };
  }, [viewport.rep, viewport.color, selected]);

  useEffect(() => {
    onCameraChangeRef.current = onCameraChange;
    onResiduesRef.current = onResidues;
  }, [onCameraChange, onResidues]);

  const getCamera = useCallback((): CameraState | null => {
    const stage = stageRef.current;
    if (!stage) return null;
    try {
      const orientation = stage.viewerControls?.getOrientation?.();
      const list = orientation?.elements
        ? Array.from(orientation.elements as ArrayLike<number>)
        : Array.isArray(orientation)
          ? orientation
          : null;
      if (!list || list.length < 16) return null;
      const rawDistance = stage.viewerControls?.getCameraDistance?.();
      const distance = typeof rawDistance === "number" && Number.isFinite(rawDistance) ? rawDistance : 0;
      return { orientation: list, distance };
    } catch {
      return null;
    }
  }, []);

  const applyCamera = useCallback(
    (camera: CameraState | null) => {
      const stage = stageRef.current;
      const ngl = nglRef.current;
      if (!stage || !ngl || !camera || camera.orientation.length < 16) return;
      suppressCameraRef.current = true;
      suppressUntilRef.current = performance.now() + 90;
      try {
        const matrix = new ngl.Matrix4().fromArray(camera.orientation);
        stage.viewerControls.orient(matrix, true);
        if (Number.isFinite(camera.distance) && camera.distance > 0) {
          stage.viewerControls.distance(camera.distance);
        }
        stage.viewer?.requestRender?.();
      } catch {
        /* camera sync is best-effort */
      } finally {
        queueMicrotask(() => {
          suppressCameraRef.current = false;
        });
      }
    },
    [],
  );

  const applyRepresentation = useCallback(
    (
      comp: any,
      rep: StructureRep,
      color: StructureColor,
      focused: SelectedResidue | null,
    ) => {
      const stage = stageRef.current;
      if (!stage || !comp) return;
      comp.removeAllRepresentations();
      const palette = { ...colorParams(color), sele: "polymer" };

      if (rep === "surface") {
        comp.addRepresentation("surface", {
          ...palette,
          opacity: 0.9,
          surfaceType: "av",
          smooth: 2,
        });
      } else if (rep === "sticks") {
        comp.addRepresentation("licorice", {
          ...palette,
          radiusScale: 0.72,
        });
      } else if (rep === "ball+stick") {
        comp.addRepresentation("ball+stick", {
          ...palette,
          radiusScale: 0.86,
        });
      } else {
        comp.addRepresentation("cartoon", {
          ...palette,
          aspectRatio: 4,
          quality: "high",
        });
      }

      // Always expose small molecules / cofactors as sticks over the base view.
      comp.addRepresentation("ball+stick", {
        sele: "hetero and not water",
        colorScheme: "element",
        radiusScale: 1.25,
      });

      if (focused) {
        const sele = `(${selectionFor(focused.chain, focused.resno)})`;
        comp.addRepresentation("ball+stick", {
          sele,
          colorScheme: "uniform",
          colorValue: "#DC2626",
          radiusScale: 1.35,
        });
        comp.addRepresentation("label", {
          sele,
          labelType: "res",
          labelGrouping: "residue",
          color: "#B91C1C",
          fixedSize: true,
          showBackground: true,
          backgroundColor: "#FFFFFF",
          backgroundOpacity: 0.86,
          radius: 0.25,
        });
      }

      stage.viewer?.requestRender?.();
    },
    [],
  );

  // Boot the NGL stage once for this viewport.
  useEffect(() => {
    let disposed = false;
    let stage: any = null;

    import("ngl")
      .then((mod) => {
        const NGL = (mod as any).default ?? mod;
        if (disposed || !hostRef.current) return;
        stage = new NGL.Stage(hostRef.current, {
          backgroundColor: initialBgRef.current === "dark" ? "#111317" : "#FFFFFF",
          tooltip: true,
          ambientIntensity: 0.46,
          lightIntensity: 1.12,
          fogNear: 110,
          fogFar: 170,
        });
        stage.setParameters({ sampleLevel: 1, clipNear: 0, clipFar: 100 });
        stage.setSpin(false);
        stage.viewerControls?.signals?.changed?.add(() => {
          if (suppressCameraRef.current) return;
          if (performance.now() < suppressUntilRef.current) return;
          const camera = getCamera();
          if (camera) onCameraChangeRef.current?.(viewportKey, camera);
        });
        nglRef.current = NGL;
        stageRef.current = stage;
        setReady(true);
      })
      .catch(() => {
        if (!disposed) setError("WebGL viewer failed to initialise");
      });

    return () => {
      disposed = true;
      try {
        stageRef.current?.dispose();
      } catch {
        /* ignore */
      }
      stageRef.current = null;
      compRef.current = null;
      nglRef.current = null;
    };
  }, [getCamera, viewportKey]);

  // Keep NGL tied to its container through layout toggles and tray changes.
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
          stage.viewer?.requestRender?.();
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

  // Background is independent of the global UI theme once a viewport is mounted.
  useEffect(() => {
    if (!ready) return;
    const stage = stageRef.current;
    if (!stage) return;
    try {
      stage.setParameters({ backgroundColor: viewport.bg === "dark" ? "#111317" : "#FFFFFF" });
      stage.viewer?.requestRender?.();
    } catch {
      /* ignore */
    }
  }, [ready, viewport.bg]);

  // Load coordinates whenever the mounted source changes.
  useEffect(() => {
    const stage = stageRef.current;
    if (!ready || !stage) return;
    let cancelled = false;

    if (!source) {
      try {
        stage.removeAllComponents();
      } catch {
        /* ignore */
      }
      compRef.current = null;
      setLoading(false);
      setError(null);
      onResiduesRef.current(viewportKey, undefined);
      return;
    }

    setLoading(true);
    setError(null);
    onResiduesRef.current(viewportKey, undefined);
    try {
      stage.removeAllComponents();
    } catch {
      /* ignore */
    }
    compRef.current = null;
    suppressUntilRef.current = performance.now() + 600;

    stage
      .loadFile(`/api/structure?source=${encodeURIComponent(source)}`, { ext: "pdb" })
      .then((comp: any) => {
        if (cancelled) {
          try {
            comp?.dispose?.();
          } catch {
            /* ignore */
          }
          return;
        }
        compRef.current = comp;
        const current = configRef.current;
        applyRepresentation(comp, current.rep, current.color, current.selected);
        try {
          comp.autoView(0);
        } catch {
          /* ignore */
        }

        try {
          const chains: ChainResidues = {};
          comp.structure.eachResidue((residue: any) => {
            if (residue.isPolymer && !residue.isPolymer()) return;
            const chain = String(residue.chainname || "?");
            const resname = String(residue.resname || "").trim().toUpperCase();
            const entry = {
              resno: Number(residue.resno),
              code: THREE_TO_ONE[resname] ?? "X",
              resname,
            };
            if (!chains[chain]) chains[chain] = [];
            chains[chain].push(entry);
          });
          onResiduesRef.current(viewportKey, chains);
        } catch {
          onResiduesRef.current(viewportKey, undefined);
        }
        suppressUntilRef.current = performance.now() + 300;
      })
      .catch(() => {
        if (!cancelled) {
          setError(`Could not load ${sourceId(source)} from the structure service`);
          onResiduesRef.current(viewportKey, undefined);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
    // applyRepresentation is stable; rep/color/selected are applied by the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, source, viewportKey, reloadKey]);

  // Re-style without reloading coordinates.
  useEffect(() => {
    if (!ready || !compRef.current) return;
    applyRepresentation(compRef.current, viewport.rep, viewport.color, selected ?? null);
  }, [ready, viewport.rep, viewport.color, selected, applyRepresentation]);

  useImperativeHandle(
    ref,
    () => ({
      focusResidue(chain: string, resno: number) {
        const comp = compRef.current;
        if (!comp) return;
        try {
          suppressUntilRef.current = performance.now() + 800;
          comp.autoView(selectionFor(chain, resno), 600);
        } catch {
          /* ignore */
        }
      },
      resetCamera() {
        const comp = compRef.current;
        if (!comp) return;
        try {
          suppressUntilRef.current = performance.now() + 800;
          comp.autoView(600);
        } catch {
          /* ignore */
        }
      },
      getCamera,
      applyCamera,
      async snapshot() {
        const stage = stageRef.current;
        if (!stage) return null;
        try {
          return (await stage.makeImage({ factor: 2, antialias: true, trim: false })) as Blob;
        } catch {
          return null;
        }
      },
      resize() {
        try {
          stageRef.current?.handleResize?.();
          stageRef.current?.viewer?.requestRender?.();
        } catch {
          /* ignore */
        }
      },
    }),
    [applyCamera, getCamera],
  );

  const stageLabel =
    viewport.stage === "original"
      ? "Stage 1 · Original"
      : viewport.stage === "modified"
        ? "Stage 2 · Modified"
        : null;
  const title = source
    ? `${stageLabel ? `${stageLabel} · ` : ""}${sourceId(source)} · ${viewportTitle(viewport)}`
    : "No structure mounted";

  return (
    <section
      id={`viewport${viewportKey}`}
      onPointerDown={onActivate}
      className={`surface-panel relative min-h-0 min-w-0 flex-col overflow-hidden ${
        hidden ? "hidden" : "flex"
      }`}
      style={{
        boxShadow: active ? "inset 0 0 0 1px var(--accent-border)" : undefined,
      }}
    >
      <div className="surface-subtle border-hairline flex h-[34px] min-h-[34px] shrink-0 items-center justify-between gap-2 overflow-x-auto border-b px-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="btn-active font-mono-num shrink-0 rounded-[3px] px-1.5 py-[1px] text-[10px] font-semibold">
            {viewportKey}
          </span>
          {stageLabel && (
            <span
              className="font-mono-num shrink-0 rounded-[3px] border px-1.5 py-[1px] text-[10px] font-semibold"
              style={{
                borderColor: "var(--accent-border)",
                backgroundColor: "var(--accent-soft)",
                color: "var(--accent)",
              }}
            >
              {stageLabel}
            </span>
          )}
          <span
            id={`title${viewportKey}`}
            className="font-mono-num text-primary truncate text-[11.5px] font-medium"
            title={title}
          >
            {title}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <select
            aria-label={`Viewport ${viewportKey} representation`}
            value={viewport.rep}
            onChange={(event) => onRep(event.target.value as StructureRep)}
            disabled={!source}
            className="btn-flat px-1.5 py-[2px] text-[11px] font-medium focus:outline-none"
          >
            {REPS.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
          <select
            aria-label={`Viewport ${viewportKey} colour scheme`}
            value={viewport.color}
            onChange={(event) => onColor(event.target.value as StructureColor)}
            disabled={!source}
            className="btn-flat px-1.5 py-[2px] text-[11px] font-medium focus:outline-none"
          >
            {COLORS.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={onToggleBg}
            className="btn-flat font-mono-num px-1.5 py-[2px] text-[10px]"
            title="Toggle Viewport Background"
          >
            {viewport.bg === "white" ? "White" : "Dark"}
          </button>
          <button
            type="button"
            onClick={onReset}
            disabled={!source}
            className="btn-flat flex items-center gap-1 px-1.5 py-[2px] text-[10px]"
            title="Reset camera"
          >
            <RotateCcw className="h-3 w-3" />
            Reset
          </button>
          {onRender && (
            <button
              type="button"
              onClick={onRender}
              disabled={!source || rendering}
              className="btn-flat flex items-center gap-1 px-1.5 py-[2px] text-[10px]"
              title={`Render Viewport ${viewportKey} with PyMOL`}
            >
              {rendering ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <ImageIcon className="h-3 w-3" />
              )}
              Render
            </button>
          )}
        </div>
      </div>

      <div className="relative min-h-0 flex-1 overflow-hidden">
        <div ref={hostRef} className="absolute inset-0" />

        {viewport.color === "plddt" && source && (
          <div className="surface-panel border-hairline font-mono-num text-secondary pointer-events-none absolute right-2 top-2 z-10 flex items-center gap-2 rounded-[4px] border px-2 py-1 text-[10px]">
            <span>{isAlphaFold(source) ? "pLDDT" : "B-factor"}:</span>
            <span className="inline-flex items-center gap-1">
              <i className="inline-block h-2 w-2 rounded-[1px]" style={{ background: "#0053D6" }} />
              &gt;90
            </span>
            <span className="inline-flex items-center gap-1">
              <i className="inline-block h-2 w-2 rounded-[1px]" style={{ background: "#65CBF3" }} />
              70-90
            </span>
            <span className="inline-flex items-center gap-1">
              <i className="inline-block h-2 w-2 rounded-[1px]" style={{ background: "#FFDB13" }} />
              50-70
            </span>
            <span className="inline-flex items-center gap-1">
              <i className="inline-block h-2 w-2 rounded-[1px]" style={{ background: "#FF7D45" }} />
              &lt;50
            </span>
          </div>
        )}

        {source && !loading && !error && (
          <div
            className="font-mono-num pointer-events-none absolute bottom-2 left-2 z-10 rounded-[3px] px-1.5 py-0.5 text-[9.5px]"
            style={{
              color: viewport.bg === "dark" ? "rgba(156,163,175,0.85)" : "rgba(102,112,133,0.85)",
              backgroundColor:
                viewport.bg === "dark" ? "rgba(17,19,23,0.55)" : "rgba(255,255,255,0.7)",
            }}
          >
            drag to rotate · scroll to zoom
          </div>
        )}

        {!source && (
          <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 px-8 text-center">
            <Boxes className="text-muted h-7 w-7" strokeWidth={1.3} />
            <p className="font-mono-num text-muted text-[9px] uppercase tracking-[0.18em]">
              Viewport {viewportKey} · standby
            </p>
            <p className="text-secondary max-w-xs text-[12px] leading-relaxed">
              Ask the agent about a protein, gene or drug target, or load a pinned structure.
            </p>
          </div>
        )}

        {loading && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/10 backdrop-blur-[1px]">
            <div className="surface-panel border-hairline text-secondary flex items-center gap-2 rounded-[4px] border px-3 py-1.5 text-[10px] shadow-sm">
              <Loader2 className="text-primary h-3.5 w-3.5 animate-spin" />
              <span className="font-mono-num">fetching coordinates…</span>
            </div>
          </div>
        )}

        {error && (
          <div className="absolute inset-x-4 top-12 z-20 flex items-start gap-2 rounded-[4px] border border-[var(--hotspot-border)] bg-[var(--hotspot-bg)] px-3 py-2 text-[11.5px] text-[var(--hotspot-ink)]">
            <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="leading-snug">{error}</p>
              {source && (
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    setReloadKey((value) => value + 1);
                  }}
                  className="font-mono-num mt-1 text-[10px] underline underline-offset-2"
                >
                  Retry
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
});

export default StructureViewport;
