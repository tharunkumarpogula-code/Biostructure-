import type { EvidenceRecord } from "../types";
import { evidence, fetchJson, num, str, truncate } from "./shared";
import type { ToolDefinition } from "./shared";

const UNIPROT = "https://rest.uniprot.org/uniprotkb";

interface UniProtEntry {
  primaryAccession?: string;
  uniProtkbId?: string;
  entryType?: string;
  proteinDescription?: {
    recommendedName?: { fullName?: { value?: string } };
    submissionNames?: { fullName?: { value?: string } }[];
  };
  genes?: { geneName?: { value?: string }; synonyms?: { value?: string }[] }[];
  organism?: { scientificName?: string; commonName?: string; taxonId?: number };
  sequence?: { length?: number; value?: string };
  comments?: {
    commentType?: string;
    texts?: { value?: string }[];
    subcellularLocations?: { location?: { value?: string } }[];
  }[];
  uniProtKBCrossReferences?: {
    database?: string;
    id?: string;
    properties?: { key?: string; value?: string }[];
  }[];
  keywords?: { name?: string }[];
}

export function proteinName(entry: UniProtEntry): string {
  return (
    entry.proteinDescription?.recommendedName?.fullName?.value ??
    entry.proteinDescription?.submissionNames?.[0]?.fullName?.value ??
    "Uncharacterised protein"
  );
}

export function geneSymbol(entry: UniProtEntry): string | undefined {
  return entry.genes?.[0]?.geneName?.value;
}

export function pdbRefs(entry: UniProtEntry) {
  return (entry.uniProtKBCrossReferences ?? [])
    .filter((ref) => ref.database === "PDB")
    .map((ref) => ({
      id: ref.id ?? "",
      method: ref.properties?.find((p) => p.key === "Method")?.value ?? "",
      resolution: ref.properties?.find((p) => p.key === "Resolution")?.value ?? "",
      chains: ref.properties?.find((p) => p.key === "Chains")?.value ?? "",
    }))
    .filter((ref) => ref.id);
}

export function alphafoldRef(entry: UniProtEntry): string | undefined {
  return (entry.uniProtKBCrossReferences ?? []).find((ref) => ref.database === "AlphaFoldDB")?.id;
}

function functionText(entry: UniProtEntry): string {
  const fn = entry.comments?.find((c) => c.commentType === "FUNCTION");
  return truncate(fn?.texts?.[0]?.value ?? "No functional annotation recorded.", 700);
}

export function uniprotRecord(entry: UniProtEntry): EvidenceRecord {
  const acc = str(entry.primaryAccession);
  const pdbs = pdbRefs(entry);
  return {
    database: "UniProt",
    id: acc,
    title: proteinName(entry),
    subtitle: [geneSymbol(entry), entry.organism?.scientificName].filter(Boolean).join(" · "),
    url: `https://www.uniprot.org/uniprotkb/${acc}/entry`,
    fields: [
      { label: "Reviewed", value: entry.entryType?.includes("reviewed") ? "Swiss-Prot" : "TrEMBL" },
      { label: "Length", value: `${entry.sequence?.length ?? "?"} aa` },
      { label: "Known PDBs", value: String(pdbs.length) },
      { label: "Organism", value: truncate(entry.organism?.scientificName ?? "unknown", 48) },
    ],
  };
}

export const searchProteins: ToolDefinition = {
  name: "search_proteins",
  description:
    "Search UniProt for proteins by name, gene symbol, disease, or free text. Returns the best matching reviewed (Swiss-Prot) entries with accessions, organism, length and available PDB structures.",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "Free text, gene name or protein name, e.g. 'EGFR kinase', 'p53', 'hemoglobin beta'" },
      organism: { type: "string", description: "Optional organism filter, e.g. 'human', 'E. coli'" },
      limit: { type: "integer", description: "Number of results (1-8), default 5" },
    },
    required: ["query"],
  },
  async run(args) {
    const query = str(args.query).trim();
    if (!query) throw new Error("Empty query");
    const limit = Math.min(Math.max(num(args.limit) ?? 5, 1), 8);
    const organism = str(args.organism).trim();

    const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const organismNames: Record<string, string> = {
      human: "Homo sapiens",
      mouse: "Mus musculus",
      rat: "Rattus norvegicus",
      "e. coli": "Escherichia coli",
      ecoli: "Escherichia coli",
      yeast: "Saccharomyces cerevisiae",
    };
    const organismName = organismNames[organism.toLowerCase()] ?? organism;
    const organismClause = organismName
      ? ` AND (organism_name:"${organismName.replace(/"/g, "")}")`
      : "";

    // "EGFR kinase human" should not rank every human kinase above EGFR. If the
    // organism was supplied separately, drop it from the text and prefer an
    // exact-ish gene match before falling back to free text.
    const text = organism
      ? query.replace(new RegExp(`\\b${escapeRegex(organism)}\\b`, "ig"), "").replace(/\s+/g, " ").trim() || query
      : query;
    const geneToken = text
      .split(/\s+/)
      .find((token) => /^(?:[A-Z][A-Z0-9-]{1,11}|[A-Za-z]{1,3}\d{1,5}[A-Za-z0-9-]*)$/.test(token));
    const textClause = geneToken ? `(gene:${geneToken} OR (${text}))` : `(${text})`;
    const search = `${textClause}${organismClause} AND (reviewed:true)`;

    // No `fields` trimming here: the full entry carries the PDB / AlphaFold cross-references.
    const data = await fetchJson<{ results?: UniProtEntry[] }>(
      `${UNIPROT}/search?query=${encodeURIComponent(search)}&format=json&size=${limit}`,
      { timeout: 25000 },
    );

    const results = data.results ?? [];
    if (results.length === 0) {
      return {
        summary: `No reviewed UniProt hit for "${query}"`,
        content: { found: 0, query, hint: "Retry with a shorter or alternative query." },
      };
    }

    return {
      summary: `${results.length} UniProt hit${results.length > 1 ? "s" : ""} for "${query}"`,
      content: {
        found: results.length,
        results: results.map((entry) => ({
          accession: entry.primaryAccession,
          name: proteinName(entry),
          gene: geneSymbol(entry),
          organism: entry.organism?.scientificName,
          length: entry.sequence?.length,
          pdbIds: pdbRefs(entry).slice(0, 8).map((p) => p.id),
          hasAlphaFold: Boolean(alphafoldRef(entry)),
        })),
        nextStep:
          results.length === 1
            ? `Call get_protein with accession ${results[0].primaryAccession} to verify function and get its linked PDB IDs before choosing a structure.`
            : "Pick the best hit and call get_protein with its accession before choosing a structure.",
      },
      artifacts: results.slice(0, 3).map((entry) => evidence(uniprotRecord(entry))),
    };
  },
};

export const getProtein: ToolDefinition = {
  name: "get_protein",
  description:
    "Fetch one UniProt entry by accession: function, subcellular location, sequence, keywords, and the experimental PDB structures linked to it plus AlphaFold availability.",
  parameters: {
    type: "object",
    properties: { accession: { type: "string", description: "UniProt accession, e.g. P00533" } },
    required: ["accession"],
  },
  async run(args) {
    const accession = str(args.accession).trim().toUpperCase();
    if (!accession) throw new Error("Missing accession");

    const entry = await fetchJson<UniProtEntry>(`${UNIPROT}/${accession}.json`, { timeout: 25000 });
    const pdbs = pdbRefs(entry);
    const locations =
      entry.comments
        ?.find((c) => c.commentType === "SUBCELLULAR LOCATION")
        ?.subcellularLocations?.map((l) => l.location?.value)
        .filter(Boolean) ?? [];

    return {
      summary: `${proteinName(entry)} (${accession})`,
      content: {
        accession,
        name: proteinName(entry),
        gene: geneSymbol(entry),
        organism: entry.organism?.scientificName,
        reviewed: entry.entryType?.includes("reviewed") ?? false,
        length: entry.sequence?.length,
        function: functionText(entry),
        subcellularLocation: locations,
        keywords: (entry.keywords ?? []).map((k) => k.name).filter(Boolean).slice(0, 12),
        pdbStructures: pdbs.slice(0, 12),
        alphaFold: alphafoldRef(entry) ?? null,
        sequencePreview: truncate(entry.sequence?.value ?? "", 120),
        nextStep:
          pdbs.length > 0
            ? `Use focus_structure with source "pdb:${pdbs[0].id}" to show the top experimental structure.`
            : alphafoldRef(entry)
              ? `No experimental structure: use focus_structure with source "alphafold:${accession}".`
              : "No structural data available.",
      },
      artifacts: [evidence(uniprotRecord(entry))],
    };
  },
};
