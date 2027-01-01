import { NVIDIA_BIOLOGY_TOOLS } from "../config";
import { getAlphaFoldModel } from "./alphafold";
import { buildStructure } from "./build";
import { editStructure } from "./edit";
import { searchGenes } from "./gene";
import { getDomains } from "./interpro";
import { getStructure, searchStructures } from "./pdb";
import { proteinMpnnDesign } from "./proteinmpnn";
import type { ToolDefinition } from "./shared";
import { focusStructure, renderStructure } from "./structure";
import { getProtein, searchProteins } from "./uniprot";

export const TOOLS: ToolDefinition[] = [
  searchProteins,
  getProtein,
  searchStructures,
  getStructure,
  getAlphaFoldModel,
  getDomains,
  searchGenes,
  buildStructure,
  focusStructure,
  editStructure,
  renderStructure,
  // Optional NVIDIA-hosted BioNeMo NIM; only offered when NVIDIA_API_KEY is
  // configured and NVIDIA_BIOLOGY_TOOLS is not disabled.
  ...(NVIDIA_BIOLOGY_TOOLS ? [proteinMpnnDesign] : []),
];

export const TOOL_MAP = new Map(TOOLS.map((tool) => [tool.name, tool]));

export const TOOL_SCHEMAS = TOOLS.map((tool) => ({
  type: "function" as const,
  function: {
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
  },
}));

/** Short human title for the trace UI. */
export function toolTitle(name: string, args: Record<string, unknown>): string {
  const value = (key: string) => (typeof args[key] === "string" ? (args[key] as string) : "");
  switch (name) {
    case "search_proteins":
      return `Searching UniProt · ${value("query") || "proteins"}`;
    case "get_protein":
      return `UniProt entry · ${value("accession")}`;
    case "search_structures":
      return `Searching PDB · ${value("query") || "structures"}`;
    case "get_structure":
      return `PDB entry · ${value("pdb_id")}`;
    case "get_alphafold_model":
      return `AlphaFold DB · ${value("accession")}`;
    case "get_domains":
      return `InterPro domains · ${value("accession")}`;
    case "search_genes":
      return `NCBI Gene · ${value("query")}`;
    case "build_structure":
      return `Building 3D model · ${value("molecule_name") || value("molecule_type") || "sequence"}`;
    case "focus_structure":
      return `Loading 3D view · ${value("source")}`;
    case "render_structure":
      return `PyMOL render · ${value("source")}`;
    case "edit_structure": {
      const ops = Array.isArray(args.operations)
        ? args.operations
            .map((item) =>
              item && typeof item === "object"
                ? String((item as { op?: unknown }).op ?? "")
                : "",
            )
            .filter(Boolean)
            .join(", ")
        : "";
      return `Molecule edit${ops ? ` · ${ops}` : ""}${value("source") ? ` · ${value("source")}` : ""}`;
    }
    case "proteinmpnn_design":
      return `ProteinMPNN design · PDB ${value("pdb_id")}`;
    default:
      return name;
  }
}
