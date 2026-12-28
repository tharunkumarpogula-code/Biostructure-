import { createHash } from "node:crypto";
import { PYMOL_TOKEN, PYMOL_URL } from "../config";
import type { StructureInfo } from "../types";
import { fetchJson, str } from "./shared";
import type { ToolDefinition, ToolResult } from "./shared";

type MoleculeType = "protein" | "peptide" | "dna" | "rna";
type ModelKind = "predicted" | "built";

const ESM_ATLAS_API = "https://biohub.ai/esm/protein/api/v1alpha1/proteins";
const ALPHAFOLD_API = "https://alphafold.ebi.ac.uk/api/prediction";
const UNIPROT_SEARCH = "https://rest.uniprot.org/uniprotkb/search";

const AA_ALLOWED = /^[ACDEFGHIKLMNPQRSTVWYBZXUO]+$/;
const AA_STANDARD = /^[ACDEFGHIKLMNPQRSTVWY]+$/;
const DNA_ALLOWED = /^[ACGTN]+$/;
const RNA_ALLOWED = /^[ACGUN]+$/;

const MAX_MODEL_RESIDUES = 1000;
const MAX_PEPTIDE_BUILD = 60;
const MAX_NUCLEIC_BUILD = 120;

interface EsmAtlasRecord {
  protein_hash?: string;
  sequence?: string;
  sequence_length?: number;
  mean_plddt?: number;
  ptm?: number;
  pdb?: string;
  folded_on_demand?: boolean;
  source?: string;
  header?: string;
  accession?: string;
}

interface UniProtResult {
  primaryAccession?: string;
  proteinDescription?: {
    recommendedName?: { fullName?: { value?: string } };
    submissionNames?: { fullName?: { value?: string } }[];
  };
  organism?: { scientificName?: string };
  sequence?: { value?: string };
}

const pymolHeaders = (): Record<string, string> | undefined =>
  PYMOL_TOKEN ? { "X-PyMOL-Token": PYMOL_TOKEN } : undefined;

const md5 = (value: string): string => createHash("md5").update(value, "ascii").digest("hex");

function cleanSequence(raw: string): string {
  const text = raw
    .replace(/\r/g, "")
    .split("\n")
    .filter((line) => !line.trim().startsWith(">"))
    .join("");
  return text
    .replace(/^\s*(?:sequence|seq|residues?)\s*[:=]\s*/i, "")
    .replace(/[^A-Za-z]/g, "")
    .toUpperCase();
}

function moleculeType(raw: string): MoleculeType {
  const value = raw.trim().toLowerCase();
  if (value === "protein" || value === "peptide" || value === "dna" || value === "rna") {
    return value;
  }
  throw new Error(
    `Unsupported molecule_type "${raw}". Use protein, peptide, dna or rna.`,
  );
}

function confidenceLabel(plddt: number): string {
  if (plddt >= 90) return "very high";
  if (plddt >= 70) return "confident";
  if (plddt >= 50) return "low";
  return "very low";
}

/** ESMFold pLDDT is stored on 0-1 in PDB B-factors; PyMOL/UI expect 0-100. */
function scaleBfactorsTo100(pdb: string): string {
  const lines = pdb.split(/\r?\n/);
  let max = 0;
  for (const line of lines) {
    if ((line.startsWith("ATOM") || line.startsWith("HETATM")) && line.length >= 66) {
      const value = Number.parseFloat(line.slice(60, 66));
      if (Number.isFinite(value)) max = Math.max(max, value);
    }
  }
  if (max <= 0 || max > 1.5) return pdb;
  return lines
    .map((line) => {
      if (!(line.startsWith("ATOM") || line.startsWith("HETATM")) || line.length < 66) {
        return line;
      }
      const value = Number.parseFloat(line.slice(60, 66));
      if (!Number.isFinite(value)) return line;
      const scaled = (value * 100).toFixed(2).padStart(6, " ");
      return line.slice(0, 60) + scaled + line.slice(66);
    })
    .join("\n");
}

function estimatedInfo(
  source: string,
  label: string,
  sequence: string,
  moleculeType: MoleculeType,
  method: string,
  note: string,
  extra: Partial<StructureInfo> = {},
): StructureInfo {
  const chainCount = moleculeType === "dna" ? 2 : 1;
  const chains = Array.from({ length: chainCount }, (_, index) => ({
    id: String.fromCharCode(65 + index),
    residues: sequence.length,
    sequence,
  }));
  return {
    source,
    id: source.split(":")[1],
    kind: "built",
    title: label,
    n_chains: chainCount,
    n_residues: chainCount * sequence.length,
    n_atoms: 0,
    chains,
    ligands: [],
    method,
    molecule_type: moleculeType,
    model_note: note,
    sequence_length: sequence.length,
    ...extra,
  };
}

function modelResult({
  source,
  label,
  sequence,
  type,
  method,
  kind,
  note,
  recommendedColor,
  confidence,
  info,
}: {
  source: string;
  label: string;
  sequence: string;
  type: MoleculeType;
  method: string;
  kind: ModelKind;
  note: string;
  recommendedColor: "bfactor" | "spectrum" | "chain";
  confidence?: { meanPlddt: number; ptm?: number; label: string };
  info?: StructureInfo;
}): ToolResult {
  const structureInfo =
    info ?? estimatedInfo(source, label, sequence, type, method, note, confidence ? { mean_plddt: confidence.meanPlddt, ptm: confidence.ptm } : {});
  const confidenceText = confidence
    ? ` · mean pLDDT ${confidence.meanPlddt.toFixed(1)} (${confidence.label})`
    : "";
  return {
    summary: `Built ${label} · ${method}${confidenceText}`,
    content: {
      built: true,
      source,
      moleculeName: label,
      moleculeType: type,
      modelKind: kind,
      method,
      residueCount: sequence.length,
      confidence: confidence
        ? {
            meanPlddt: confidence.meanPlddt,
            scale: "0-100",
            label: confidence.label,
            ptm: confidence.ptm ?? null,
          }
        : null,
      note,
      recommendedColor,
      nextStep: `The model is mounted in the viewer. Call render_structure with source "${source}", style "cartoon", color "${recommendedColor}". ${note}`,
    },
    artifacts: [
      {
        kind: "structure",
        id: `st-${source.replace(/[^a-z0-9]/gi, "-")}`,
        source,
        label,
        info: structureInfo,
      },
    ],
  };
}

async function lookupEsmAtlas(sequence: string): Promise<EsmAtlasRecord | undefined> {
  const hash = md5(sequence);
  let response: Response;
  try {
    response = await fetch(`${ESM_ATLAS_API}/${hash}`, {
      headers: { Accept: "application/json", "User-Agent": "BioAgent/1.0" },
      cache: "no-store",
      signal: AbortSignal.timeout(90000),
    });
  } catch (error) {
    throw new Error(
      `ESM Atlas lookup failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (response.status === 404) return undefined;
  if (!response.ok) {
    throw new Error(`ESM Atlas responded ${response.status}`);
  }
  const record = (await response.json()) as EsmAtlasRecord;
  if (!record.pdb) return undefined;
  if (record.sequence && cleanSequence(record.sequence) !== sequence) return undefined;
  return record;
}

async function importModel(payload: {
  pdb: string;
  id: string;
  label: string;
  moleculeType: MoleculeType;
  method: string;
  sequence: string;
  metadata?: Record<string, unknown>;
}): Promise<{ source: string }> {
  return fetchJson<{ source: string }>(`${PYMOL_URL}/model`, {
    method: "POST",
    headers: pymolHeaders(),
    body: JSON.stringify({
      pdb: payload.pdb,
      id: payload.id,
      label: payload.label,
      kind: payload.moleculeType,
      method: payload.method,
      sequence: payload.sequence,
      metadata: payload.metadata ?? {},
    }),
    timeout: 90000,
  });
}

function proteinName(entry: UniProtResult): string {
  return (
    entry.proteinDescription?.recommendedName?.fullName?.value ??
    entry.proteinDescription?.submissionNames?.[0]?.fullName?.value ??
    "Uncharacterised protein"
  );
}

async function findUniProtMatch(
  name: string,
  sequence: string,
): Promise<{ accession: string; name: string; organism?: string } | undefined> {
  const cleaned = name.replace(/[()":]/g, " ").replace(/\s+/g, " ").trim();
  if (cleaned.length < 2) return undefined;
  const query = `(${cleaned}) AND (reviewed:true)`;
  const url =
    `${UNIPROT_SEARCH}?query=${encodeURIComponent(query)}&format=json&size=10` +
    `&fields=accession,protein_name,organism_name,sequence`;

  let response: Response;
  try {
    response = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "BioAgent/1.0" },
      cache: "no-store",
      signal: AbortSignal.timeout(30000),
    });
  } catch {
    return undefined;
  }
  if (!response.ok) return undefined;
  const data = (await response.json()) as { results?: UniProtResult[] };
  for (const entry of data.results ?? []) {
    const accession = str(entry.primaryAccession).toUpperCase();
    const candidate = cleanSequence(str(entry.sequence?.value));
    if (accession && candidate === sequence) {
      return {
        accession,
        name: proteinName(entry),
        organism: entry.organism?.scientificName,
      };
    }
  }
  return undefined;
}

async function hasAlphaFoldModel(accession: string): Promise<boolean> {
  try {
    const response = await fetch(`${ALPHAFOLD_API}/${accession}`, {
      headers: { Accept: "application/json", "User-Agent": "BioAgent/1.0" },
      cache: "no-store",
      signal: AbortSignal.timeout(25000),
    });
    if (!response.ok) return false;
    const entries = (await response.json()) as unknown[];
    return Array.isArray(entries) && entries.length > 0;
  } catch {
    return false;
  }
}

async function buildWithPymol({
  sequence,
  type,
  name,
}: {
  sequence: string;
  type: MoleculeType;
  name: string;
}): Promise<{ source: string; info?: StructureInfo }> {
  const buildKind = type === "protein" ? "peptide" : type;
  const result = await fetchJson<{
    source: string;
    info?: StructureInfo;
  }>(`${PYMOL_URL}/build`, {
    method: "POST",
    headers: pymolHeaders(),
    body: JSON.stringify({
      sequence,
      kind: buildKind,
      name,
      dbl_helix: type === "dna",
    }),
    timeout: 240000,
  });
  return result;
}

export const buildStructure: ToolDefinition = {
  name: "build_structure",
  description:
    "Build a 3D model from a sequence that the user supplied, together with the molecule name. Use ONLY when the user asks to build/create a structure and gives a sequence. molecule_type: protein or peptide (amino-acid sequence; uses exact ESMFold/AlphaFold predictions or builds short peptides <=60 aa with PyMOL), dna/rna (nucleotide sequence <=120 nt, built with PyMOL/3DNA). Returns a source already mounted in the viewer; then call render_structure. If the user only says 'build a structure' with no molecule and no sequence, do not call this tool; ask what they want to build.",
  parameters: {
    type: "object",
    properties: {
      sequence: {
        type: "string",
        description:
          "One-letter sequence, FASTA accepted. Protein/peptide: ACDEFGHIKLMNPQRSTVWY (standard residues for PyMOL builds). DNA/RNA: A/C/G/T/U/N.",
      },
      molecule_name: {
        type: "string",
        description:
          "What the molecule is, e.g. 'human hemoglobin alpha', 'insulin', 'EGFR peptide'. Use 'Unnamed sequence' only if the user gave no name.",
      },
      molecule_type: {
        type: "string",
        enum: ["protein", "peptide", "dna", "rna"],
        description: "The kind of molecule to build.",
      },
    },
    required: ["sequence", "molecule_type"],
  },
  async run(args) {
    const sequence = cleanSequence(str(args.sequence));
    if (!sequence) throw new Error("Missing sequence to build.");
    const type = moleculeType(str(args.molecule_type, "protein"));
    const name = str(args.molecule_name).trim() || "Unnamed sequence";
    const labelBase = name.slice(0, 110);

    if (type === "dna" || type === "rna") {
      const allowed = type === "dna" ? DNA_ALLOWED : RNA_ALLOWED;
      if (!allowed.test(sequence)) {
        throw new Error(
          type === "dna"
            ? "DNA sequences may contain only A, C, G, T or N."
            : "RNA sequences may contain only A, C, G, U or N.",
        );
      }
      if (sequence.length < 2) throw new Error("Nucleic-acid sequence is too short.");
      if (sequence.length > MAX_NUCLEIC_BUILD) {
        throw new Error(
          `PyMOL's nucleic-acid builder supports up to ${MAX_NUCLEIC_BUILD} nt per request; this sequence has ${sequence.length} nt. Provide a shorter region.`,
        );
      }
      const label = `${labelBase} · ${type.toUpperCase()} model`;
      const method = "PyMOL fnab (3DNA)";
      const note =
        "Built directly from the sequence with PyMOL fnab (3DNA). This is a structural model, not a folding prediction and not experimental.";
      const built = await buildWithPymol({ sequence, type, name: label });
      const info = built.info
        ? { ...built.info, title: label, method, molecule_type: type, model_note: note }
        : estimatedInfo(built.source, label, sequence, type, method, note);
      return modelResult({
        source: built.source,
        label,
        sequence,
        type,
        method,
        kind: "built",
        note,
        recommendedColor: "chain",
        info,
      });
    }

    // Protein / peptide: first try the exact sequence in the free ESM Atlas.
    if (!AA_ALLOWED.test(sequence)) {
      throw new Error(
        "Protein/peptide sequences may contain only the one-letter amino-acid alphabet.",
      );
    }
    if (sequence.length < 2) throw new Error("Protein/peptide sequence is too short.");
    if (sequence.length > MAX_MODEL_RESIDUES) {
      throw new Error(
        `This builder accepts protein sequences up to ${MAX_MODEL_RESIDUES} residues; this sequence has ${sequence.length}.`,
      );
    }

    let esm: EsmAtlasRecord | undefined;
    try {
      esm = await lookupEsmAtlas(sequence);
    } catch (error) {
      // A network hiccup should not hide the local-peptide fallback.
      esm = undefined;
      if (type === "protein" && sequence.length > MAX_PEPTIDE_BUILD) {
        throw error;
      }
    }

    if (esm?.pdb) {
      const hash = md5(sequence);
      const label = `${labelBase} · ESMFold prediction`;
      const method = "ESMFold · ESM Atlas";
      const note =
        "Predicted model from ESMFold (ESM Atlas), matched by the exact sequence. This is a prediction, not an experimental structure.";
      const meanPlddt =
        typeof esm.mean_plddt === "number" ? Math.round(esm.mean_plddt * 1000) / 10 : undefined;
      const ptm = typeof esm.ptm === "number" ? Math.round(esm.ptm * 1000) / 1000 : undefined;
      const pdb = scaleBfactorsTo100(esm.pdb);
      const imported = await importModel({
        pdb,
        id: `esm-${hash.slice(0, 16)}`,
        label,
        moleculeType: type,
        method,
        sequence,
        metadata: {
          mean_plddt: meanPlddt,
          ptm,
          folded_on_demand: Boolean(esm.folded_on_demand),
          source_url: `${ESM_ATLAS_API}/${hash}`,
          note,
        },
      });
      const confidence =
        meanPlddt !== undefined
          ? { meanPlddt, ptm, label: confidenceLabel(meanPlddt) }
          : undefined;
      return modelResult({
        source: imported.source,
        label,
        sequence,
        type,
        method,
        kind: "predicted",
        note,
        recommendedColor: "bfactor",
        confidence,
        info: estimatedInfo(imported.source, label, sequence, type, method, note, {
          mean_plddt: meanPlddt,
          ptm,
        }),
      });
    }

    // If the user named a known protein, an exact UniProt sequence match gives
    // us AlphaFold DB (often higher quality than an Atlas entry).
    const match = await findUniProtMatch(name, sequence);
    if (match && (await hasAlphaFoldModel(match.accession))) {
      const label = `${labelBase} · AlphaFold prediction`;
      const source = `alphafold:${match.accession}`;
      const method = "AlphaFold DB";
      const note = `Predicted model from AlphaFold DB for UniProt ${match.accession}, matched by the exact sequence. This is a prediction, not an experimental structure.`;
      const info = estimatedInfo(source, label, sequence, type, method, note);
      return modelResult({
        source,
        label,
        sequence,
        type,
        method,
        kind: "predicted",
        note,
        recommendedColor: "bfactor",
        info,
      });
    }

    // Unknown short peptide/protein: PyMOL can build a linear chain from the
    // sequence, but we label it clearly as a built model, never a prediction.
    const canBuildPeptide =
      sequence.length <= MAX_PEPTIDE_BUILD && AA_STANDARD.test(sequence);
    if (canBuildPeptide) {
      const label = `${labelBase} · linear peptide model`;
      const method = "PyMOL fab";
      const note =
        "Built directly from the sequence as a linear peptide with PyMOL fab. This is not a folding prediction and not an experimental structure.";
      const built = await buildWithPymol({ sequence, type: "peptide", name: label });
      const info = built.info
        ? { ...built.info, title: label, method, molecule_type: "peptide", model_note: note }
        : estimatedInfo(built.source, label, sequence, "peptide", method, note);
      return modelResult({
        source: built.source,
        label,
        sequence,
        type: "peptide",
        method,
        kind: "built",
        note,
        recommendedColor: "spectrum",
        info,
      });
    }

    throw new Error(
      `I could not find this exact sequence in ESMFold/AlphaFold and it is too long (${sequence.length} residues) to build reliably as a free peptide. ` +
        "No 3D structure was invented. Provide the protein name, UniProt ID or PDB ID, or paste a shorter peptide (up to 60 aa).",
    );
  },
};
