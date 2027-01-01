import type { StructureInfo } from "./types";

export type ViewportKey = "A" | "B";
export type StructureRep = "cartoon" | "surface" | "sticks" | "ball+stick";
export type StructureColor = "chain" | "plddt" | "secondary" | "hydro";
export type ViewportBg = "white" | "dark";
export type ViewportStage = "original" | "modified";

export interface ResidueEntry {
  resno: number;
  code: string;
  resname: string;
}

export type ChainResidues = Record<string, ResidueEntry[]>;

export interface SelectedResidue {
  viewport: ViewportKey;
  chain: string;
  resno: number;
  code: string;
  resname?: string;
}

export interface ViewportState {
  source?: string;
  label?: string;
  info?: StructureInfo;
  /** Set when the viewport is part of a Stage 1 original / Stage 2 modified pair. */
  stage?: ViewportStage;
  rep: StructureRep;
  color: StructureColor;
  bg: ViewportBg;
}

export interface CameraState {
  orientation: number[];
  distance: number;
}

export interface HealthInfo {
  llm: boolean;
  pymol: boolean;
  llmLabel?: string;
  llmDetail?: string;
  pymolVersion?: string;
}

export type ThemeMode = "light" | "graphite";
export type LayoutMode = "single" | "split";
export type ExportKind = "pdb" | "fasta" | "pml" | "png";

export const REPS: { id: StructureRep; label: string }[] = [
  { id: "cartoon", label: "Cartoon" },
  { id: "surface", label: "Surface" },
  { id: "sticks", label: "Sticks" },
  { id: "ball+stick", label: "Ball + Stick" },
];

export const COLORS: { id: StructureColor; label: string }[] = [
  { id: "chain", label: "Chain" },
  { id: "plddt", label: "pLDDT / B-factor" },
  { id: "secondary", label: "Secondary" },
  { id: "hydro", label: "Hydrophobicity" },
];

export const DB_LABELS: Record<string, string> = {
  "RCSB PDB": "RCSB PDB",
  "RCSB CCD": "RCSB CCD",
  "AlphaFold DB": "AlphaFold DB",
  "NCBI Gene": "NCBI Gene",
  InterPro: "InterPro",
  UniProt: "UniProt",
  "NVIDIA NIM": "NVIDIA NIM",
};

export function sourceDb(source?: string): string {
  if (!source) return "—";
  const prefix = source.split(":")[0]?.toLowerCase();
  if (prefix === "pdb") return "RCSB PDB";
  if (prefix === "alphafold") return "AlphaFold DB";
  if (prefix === "built") return "Built model";
  if (prefix === "edited") return "Edited model";
  if (prefix === "uniprot") return "UniProt";
  return prefix ? prefix.toUpperCase() : "Structure";
}

export function sourceId(source?: string): string {
  if (!source) return "—";
  return source.includes(":") ? source.slice(source.indexOf(":") + 1) : source;
}

export function viewportTitle(viewport: ViewportState): string {
  if (!viewport.source) return "No structure mounted";
  return viewport.label || viewport.info?.title || sourceId(viewport.source);
}

export function isAlphaFold(source?: string): boolean {
  return Boolean(source?.toLowerCase().startsWith("alphafold:"));
}

export function formatPlddt(value: number | undefined): string {
  return typeof value === "number" && Number.isFinite(value) ? value.toFixed(1) : "n/a";
}

export function residueLabel(residue: {
  code?: string;
  resname?: string;
  resno: number;
}): string {
  const name = residue.resname || residue.code || "RES";
  return `${name} ${residue.resno}`;
}

function pymolColorLine(viewport: ViewportState, objectName: string, index: number): string[] {
  switch (viewport.color) {
    case "plddt":
      return [`spectrum b, orange_yellow_cyan_blue, ${objectName}, 50, 90`];
    case "secondary":
      return [
        `color red, ${objectName} and ss H`,
        `color marine, ${objectName} and ss S`,
        `color gray70, ${objectName} and ss L+'`,
      ];
    case "hydro":
      return [`# Hydrophobicity colouring is active in the interactive viewport`];
    case "chain":
    default:
      return [`util.cbay ${objectName}`, `# chain colouring (${index === 0 ? "A" : "B"})`];
  }
}

function pymolStyleLines(rep: StructureRep, objectName: string): string[] {
  if (rep === "surface") return [`show surface, ${objectName}`, `set transparency, 0.12, ${objectName}`];
  if (rep === "sticks") return [`show sticks, ${objectName} and not hydrogen`];
  if (rep === "ball+stick") {
    return [`show sticks, ${objectName} and not hydrogen`, `show spheres, ${objectName} and not hydrogen`, `set sphere_scale, 0.25`];
  }
  return [`show cartoon, ${objectName}`];
}

/** Builds a readable .pml that mirrors the two mounted viewports. */
export function buildPmlScript(
  viewports: Record<ViewportKey, ViewportState>,
  selected?: SelectedResidue | null,
): string {
  const lines: string[] = [
    "# Biostructure auto-generated PyMOL script",
    "reinitialize",
  ];

  const mounted = (["A", "B"] as const).filter((key) => Boolean(viewports[key].source));
  if (mounted.length === 0) {
    lines.push("# No structures are currently mounted.");
    return lines.join("\n");
  }

  for (const key of mounted) {
    const viewport = viewports[key];
    const source = viewport.source ?? "";
    const id = sourceId(source).replace(/[^A-Za-z0-9_-]/g, "_");
    const objectName = `obj_${key}`;
    const stageNote = viewport.stage
      ? ` · ${viewport.stage === "original" ? "Stage 1 original" : "Stage 2 modified"}`
      : "";
    lines.push("");
    lines.push(`# Viewport ${key}${stageNote}: ${viewportTitle(viewport)} (${source})`);
    if (source.startsWith("pdb:")) {
      lines.push(`fetch ${sourceId(source)}, ${objectName}`);
    } else if (source.startsWith("alphafold:")) {
      lines.push(`# Download ${source} from /api/structure?source=${source}`);
      lines.push(`load AF-${id}.pdb, ${objectName}`);
    } else if (source.startsWith("edited:")) {
      lines.push(`# Download ${source} from /api/structure?source=${source}`);
      lines.push(`load edited_${id}.pdb, ${objectName}`);
    } else {
      lines.push(`# Export ${source} from /api/structure?source=${source}`);
      lines.push(`load ${id}.pdb, ${objectName}`);
    }
  }

  if (mounted.length === 2) {
    lines.push("");
    if (viewports.A.stage === "original" && viewports.B.stage === "modified") {
      lines.push("# Stage 1 original (left) and Stage 2 modified (right) share the same camera");
      lines.push("# Zoom both viewports to the edited site to inspect the change.");
    } else {
      lines.push("# Superpose the two mounted structures on polymer C-alpha atoms");
      lines.push("align obj_B and polymer and name CA, obj_A and polymer and name CA");
    }
  }

  lines.push("");
  lines.push("hide everything");
  for (const key of mounted) {
    const viewport = viewports[key];
    const objectName = `obj_${key}`;
    lines.push(...pymolStyleLines(viewport.rep, objectName));
    lines.push(...pymolColorLine(viewport, objectName, key === "A" ? 0 : 1));
    lines.push(`show sticks, (${objectName} and hetero and not water)`);
  }

  if (selected) {
    const chainSelect = selected.chain && selected.chain !== "?" ? `chain ${selected.chain} and ` : "";
    const selection = `${chainSelect}resi ${selected.resno}`;
    const target = `obj_${selected.viewport}`;
    lines.push("");
    lines.push(`select focus, ${target} and ${selection}`);
    lines.push("show sticks, focus");
    lines.push("color firebrick, focus");
    lines.push('label focus and name CA, "%s%s" % (resn, resi)');
    lines.push("zoom focus, 5");
  }

  const bg = viewports[mounted[0]].bg;
  lines.push("");
  lines.push(`bg_color ${bg === "dark" ? "rgb(17,19,23)" : "white"}`);
  lines.push("set ray_trace_mode, 1");
  lines.push("set antialias, 2");
  lines.push("ray 1600, 1200");
  lines.push("png biostructure.png, dpi=300");

  return lines.join("\n");
}
