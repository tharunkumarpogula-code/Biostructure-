import { DEMO_MODE, PYMOL_TIMEOUT_MS, PYMOL_TOKEN, PYMOL_URL } from "../config";
import type { RenderImage, StructureInfo } from "../types";
import { fetchJson, num, str } from "./shared";
import type { ToolDefinition } from "./shared";

const pymolHeaders = (): Record<string, string> | undefined =>
  PYMOL_TOKEN ? { "X-PyMOL-Token": PYMOL_TOKEN } : undefined;

export function normalizeSource(raw: unknown): string {
  const value = str(raw).trim();
  if (!value) throw new Error("Missing structure source");
  if (/^\d[A-Za-z0-9]{3}$/.test(value)) return `pdb:${value.toUpperCase()}`;
  if (/^[OPQ][0-9][A-Z0-9]{3}[0-9]$/i.test(value)) return `alphafold:${value.toUpperCase()}`;
  return value;
}

function asList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  if (typeof value === "string") {
    return value
      .split(/[,;]/)
      .map((v) => v.trim())
      .filter(Boolean);
  }
  return [];
}

const BASE_SPEC = {
  style: ["cartoon", "surface", "ribbon", "stick", "ball-and-stick", "sphere", "line"],
  color: ["spectrum", "chain", "secondary", "bfactor", "grey", "rainbow"],
  views: ["front", "profile", "quad"],
  background: ["white", "black", "grey", "transparent"],
};

function normalizeStyle(raw: unknown): string {
  const v = str(raw).toLowerCase().replace(/\s+/g, "-");
  if (v === "stick" || v === "sticks" || v === "licorice") return "sticks";
  if (v === "ball-and-stick" || v === "ballandstick") return "ball-and-stick";
  if (v === "sphere" || v === "cpk") return "spheres";
  if (v === "line" || v === "wireframe") return "lines";
  if (v === "ribbon") return "ribbon";
  if (v === "surface") return "surface";
  return "cartoon";
}

function normalizeColor(raw: unknown): string {
  const v = str(raw).toLowerCase();
  if (["spectrum", "chain", "secondary", "bfactor", "grey", "rainbow", "none"].includes(v)) return v;
  if (v === "rainbow-chain" || v === "chains") return "chain";
  if (v === "grey" || v === "gray") return "grey";
  return "spectrum";
}

export const focusStructure: ToolDefinition = {
  name: "focus_structure",
  description:
    "Load a structure into the user's interactive 3D viewer. source must be 'pdb:1M17' or 'alphafold:P00533'. Call get_structure (or get_protein) first and use the exact title as label. If you have not verified the title, omit label; never guess a protein name from a PDB ID. Use this before rendering so the user can rotate the molecule.",
  parameters: {
    type: "object",
    properties: {
      source: { type: "string", description: "pdb:XXXX or alphafold:ACCESSION" },
      label: { type: "string", description: "Short human label, e.g. 'EGFR kinase + erlotinib'" },
    },
    required: ["source"],
  },
  async run(args) {
    const source = normalizeSource(args.source);
    const label = str(args.label) || source.split(":")[1] || source;

    let info: StructureInfo | undefined;
    try {
      info = await fetchJson<StructureInfo>(`${PYMOL_URL}/info/${source}`, {
        timeout: 90000,
        headers: pymolHeaders(),
      });
    } catch {
      info = undefined;
    }

    return {
      summary: `Viewer → ${label}`,
      content: {
        source,
        loaded: Boolean(info),
        chains: info?.chains.map((c) => c.id) ?? [],
        residues: info?.n_residues ?? null,
        ligands: info?.ligands.map((l) => l.resn) ?? [],
      },
      artifacts: [
        {
          kind: "structure",
          id: `st-${source.replace(/[^a-z0-9]/gi, "-")}`,
          source,
          label,
          info,
        },
      ],
    };
  },
};

export const renderStructure: ToolDefinition = {
  name: "render_structure",
  description:
    "Ray-trace publication-quality images of a structure with PyMOL and show them in the studio. Use cartoon+spectrum by default. Set highlight_ligands=true for drugs/cofactors, highlight_residues=['45','120','A:731'] for sites of interest, views='quad' for four angles. Default to one front view; use views='quad' only when the user explicitly asks for multiple angles. Set compare_with only when the user explicitly asks to compare two structures; never compare by default.",
  parameters: {
    type: "object",
    properties: {
      source: { type: "string", description: "pdb:XXXX or alphafold:ACCESSION" },
      style: { type: "string", enum: BASE_SPEC.style, description: "Rendering style" },
      color: { type: "string", enum: BASE_SPEC.color, description: "Color scheme" },
      views: { type: "string", enum: BASE_SPEC.views, description: "Camera views to render" },
      background: { type: "string", enum: BASE_SPEC.background, description: "Background color" },
      highlight_residues: {
        type: "array",
        items: { type: "string" },
        description: "Residues to highlight, e.g. ['45','A:731']",
      },
      highlight_ligands: { type: "boolean", description: "Emphasise small molecules/ligands" },
      compare_with: {
        type: "string",
        description: "Optional second source to superpose for a comparison image",
      },
      caption: { type: "string", description: "Caption shown under the image" },
    },
    required: ["source"],
  },
  async run(args) {
    const source = normalizeSource(args.source);
    const compareRaw = str(args.compare_with).trim();
    const requestedViews = ["front", "profile", "quad"].includes(str(args.views))
      ? str(args.views)
      : "front";
    // The free Render instance has 512 MB RAM and limited CPU. One smaller
    // front view keeps the demo responsive while local mode stays full-size.
    const views = DEMO_MODE ? "front" : requestedViews;
    const payload = {
      source,
      style: normalizeStyle(args.style),
      color: normalizeColor(args.color),
      background: ["white", "black", "grey", "transparent"].includes(str(args.background))
        ? str(args.background)
        : "white",
      views,
      highlight_residues: asList(args.highlight_residues),
      highlight_ligands: Boolean(args.highlight_ligands),
      compare_with: compareRaw ? normalizeSource(compareRaw) : null,
      width: DEMO_MODE ? 640 : views === "quad" ? 1000 : 1200,
      height: DEMO_MODE ? 480 : views === "quad" ? 750 : 900,
      ray: true,
    };

    const started = Date.now();
    const result = await fetchJson<{
      images: RenderImage[];
      structure: StructureInfo;
    }>(`${PYMOL_URL}/render`, {
      method: "POST",
      headers: pymolHeaders(),
      body: JSON.stringify(payload),
      timeout: PYMOL_TIMEOUT_MS,
    });

    const ms = Date.now() - started;
    return {
      summary: `Rendered ${result.images.length} view${result.images.length > 1 ? "s" : ""} in ${(ms / 1000).toFixed(1)}s`,
      content: {
        rendered: result.images.length,
        style: payload.style,
        color: payload.color,
        source,
        chains: result.structure.chains.map((c) => c.id),
        ligands: result.structure.ligands.map((l) => l.resn),
        imageCount: result.images.length,
      },
      artifacts: [
        {
          kind: "render",
          id: `render-${Date.now()}`,
          source,
          caption: str(args.caption) || undefined,
          images: result.images,
          structure: result.structure,
          spec: payload,
        },
      ],
    };
  },
};

export const structureInfoFromService = async (source: string): Promise<StructureInfo> =>
  fetchJson<StructureInfo>(`${PYMOL_URL}/info/${source}`, {
    timeout: 90000,
    headers: pymolHeaders(),
  });

export function formatResolution(value: unknown): string {
  const n = num(value);
  return n ? `${n.toFixed(2)} Å` : "n/a";
}
