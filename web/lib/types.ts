export type Database =
  | "UniProt"
  | "RCSB PDB"
  | "RCSB CCD"
  | "AlphaFold DB"
  | "NCBI Gene"
  | "InterPro"
  | "NVIDIA NIM";

export interface EvidenceField {
  label: string;
  value: string;
}

export interface EvidenceRecord {
  database: Database;
  id: string;
  title: string;
  subtitle?: string;
  fields: EvidenceField[];
  url?: string;
}

export interface ChainInfo {
  id: string;
  residues: number;
  sequence: string;
}

export interface LigandInfo {
  resn: string;
  chain: string;
  resi: string;
}

export interface StructureInfo {
  id?: string;
  source?: string;
  kind?: string;
  title?: string;
  n_chains: number;
  n_residues: number;
  n_atoms: number;
  chains: ChainInfo[];
  ligands: LigandInfo[];
  n_ligands?: number;
  pymol_version?: string;
  objects?: string[];
  rendered_at?: number;
  style?: string;
  color?: string;
  method?: string;
  molecule_type?: string;
  model_note?: string;
  mean_plddt?: number;
  ptm?: number;
  sequence_length?: number;
}

export interface RenderImage {
  url: string;
  width: number;
  height: number;
  label: string;
  angle?: number;
}

export interface RenderSpec {
  source: string;
  style?: string;
  color?: string;
  background?: string;
  views?: string;
  highlight_residues?: string[];
  highlight_ligands?: boolean;
  compare_with?: string | null;
}

export interface EditAction {
  op: string;
  label: string;
  target?: string;
  summary: string;
  consequence: string;
  caveat?: string;
}

export interface EditExplanation {
  brief: string;
  detailed: string;
  actions: EditAction[];
  caveats: string[];
  sources: string[];
}

export interface EditArtifact {
  kind: "edit";
  id: string;
  originalSource: string;
  modifiedSource: string;
  label: string;
  originalLabel: string;
  modifiedLabel: string;
  info: StructureInfo;
  originalInfo?: StructureInfo;
  operations: Record<string, unknown>[];
  changes?: Record<string, unknown>;
  warnings: string[];
  explanation: EditExplanation;
}

export type Artifact =
  | {
      kind: "render";
      id: string;
      source: string;
      caption?: string;
      images: RenderImage[];
      structure: StructureInfo;
      spec: RenderSpec;
    }
  | {
      kind: "structure";
      id: string;
      source: string;
      label: string;
      info?: StructureInfo;
    }
  | {
      kind: "evidence";
      id: string;
      record: EvidenceRecord;
    }
  | EditArtifact;

export interface ClarificationOption {
  id: "protein" | "peptide" | "dna" | "rna";
  label: string;
  description: string;
  draft: string;
}

export interface Clarification {
  question: string;
  hint?: string;
  options: ClarificationOption[];
}

export interface ToolTrace {
  id: string;
  name: string;
  title: string;
  args: Record<string, unknown>;
  status: "running" | "ok" | "error";
  summary?: string;
  durationMs?: number;
  startedAt: number;
}

export type AgentEvent =
  | { type: "status"; message: string }
  | { type: "text"; delta: string }
  | { type: "thinking"; delta: string }
  | { type: "tool_start"; id: string; name: string; title: string; args: Record<string, unknown> }
  | {
      type: "tool_end";
      id: string;
      name: string;
      ok: boolean;
      summary: string;
      durationMs: number;
    }
  | { type: "artifact"; artifact: Artifact }
  | { type: "clarify"; clarification: Clarification }
  | { type: "error"; message: string }
  | { type: "done" };

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  trace?: ToolTrace[];
  clarification?: Clarification;
  edits?: EditArtifact[];
  createdAt: number;
  error?: string;
}

export interface ModelInfo {
  /** Unique model selection id used by the gateway, e.g. `nvidia::model-id`. */
  name: string;
  /** Human-readable provider and model label for the UI. */
  label?: string;
  provider?: string;
  providerLabel?: string;
  /** Raw provider-side model id (without the gateway provider prefix). */
  model?: string;
  parameterSize?: string;
  size?: number;
  supportsTools: boolean;
  /** True when model availability/capabilities came from a live read-only probe. */
  verified?: boolean;
}
