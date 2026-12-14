import type { EvidenceRecord } from "../types";
import { evidence, fetchJson, num, str, truncate } from "./shared";
import type { ToolDefinition } from "./shared";

const RCSB_SEARCH = "https://search.rcsb.org/rcsbsearch/v2/query";
const RCSB_GRAPHQL = "https://data.rcsb.org/graphql";

interface GqlEntity {
  rcsb_id?: string;
  rcsb_polymer_entity?: { pdbx_description?: string };
  entity_poly?: { pdbx_seq_one_letter_code_can?: string };
  rcsb_entity_source_organism?: { ncbi_scientific_name?: string }[];
}

interface GqlEntry {
  rcsb_id?: string;
  struct?: { title?: string };
  exptl?: { method?: string }[];
  rcsb_entry_info?: { resolution_combined?: number[]; deposited_polymer_monomer_count?: number };
  polymer_entities?: GqlEntity[];
  nonpolymer_entities?: {
    rcsb_nonpolymer_entity?: { pdbx_description?: string };
    nonpolymer_comp?: { chem_comp?: { id?: string; name?: string; formula?: string } };
  }[];
}

const ENTRY_FIELDS = `
  rcsb_id
  struct { title }
  exptl { method }
  rcsb_entry_info { resolution_combined deposited_polymer_monomer_count }
  polymer_entities {
    rcsb_id
    rcsb_polymer_entity { pdbx_description }
    entity_poly { pdbx_seq_one_letter_code_can }
    rcsb_entity_source_organism { ncbi_scientific_name }
  }
  nonpolymer_entities {
    rcsb_nonpolymer_entity { pdbx_description }
    nonpolymer_comp { chem_comp { id name formula } }
  }
`;

function summarizeEntry(entry: GqlEntry) {
  return {
    pdbId: str(entry.rcsb_id),
    title: str(entry.struct?.title, "Untitled structure"),
    method: entry.exptl?.[0]?.method ?? "unknown",
    resolution: entry.rcsb_entry_info?.resolution_combined?.[0] ?? null,
    chains: (entry.polymer_entities ?? []).map((e) => ({
      entity: e.rcsb_id,
      description: e.rcsb_polymer_entity?.pdbx_description ?? "",
      organism: e.rcsb_entity_source_organism?.[0]?.ncbi_scientific_name ?? "",
      length: e.entity_poly?.pdbx_seq_one_letter_code_can?.replace(/\n/g, "").length ?? null,
    })),
    ligands: (entry.nonpolymer_entities ?? [])
      .map((n) => n.nonpolymer_comp?.chem_comp)
      .filter((c): c is { id?: string; name?: string; formula?: string } => Boolean(c?.id))
      .map((c) => ({ id: String(c.id).toUpperCase(), name: c.name ?? "" }))
      .slice(0, 12),
  };
}

function pdbRecord(entry: GqlEntry): EvidenceRecord {
  const summary = summarizeEntry(entry);
  return {
    database: "RCSB PDB",
    id: summary.pdbId,
    title: truncate(summary.title, 90),
    subtitle: [summary.method, summary.resolution ? `${summary.resolution.toFixed(2)} Å` : null]
      .filter(Boolean)
      .join(" · "),
    url: `https://www.rcsb.org/structure/${summary.pdbId}`,
    fields: [
      { label: "Method", value: summary.method },
      { label: "Resolution", value: summary.resolution ? `${summary.resolution.toFixed(2)} Å` : "n/a" },
      { label: "Entities", value: String(summary.chains.length) },
      { label: "Ligands", value: String(summary.ligands.length) },
    ],
  };
}

async function entriesByIds(ids: string[]): Promise<GqlEntry[]> {
  const data = await fetchJson<{ data?: { entries?: GqlEntry[] } }>(RCSB_GRAPHQL, {
    method: "POST",
    body: JSON.stringify({
      query: `query Entries($ids: [String!]!) { entries(entry_ids: $ids) { ${ENTRY_FIELDS} } }`,
      variables: { ids },
    }),
    timeout: 25000,
  });
  return data.data?.entries ?? [];
}

export const searchStructures: ToolDefinition = {
  name: "search_structures",
  description:
    "Full-text search of the RCSB PDB for experimental 3D structures (X-ray, cryo-EM, NMR). Use protein/gene names, ligands or keywords. Returns PDB IDs with title, method, resolution and ligands.",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "Search text, e.g. 'EGFR erlotinib', 'SARS-CoV-2 main protease'" },
      limit: { type: "integer", description: "Results to return (1-8), default 5" },
    },
    required: ["query"],
  },
  async run(args) {
    const query = str(args.query).trim();
    if (!query) throw new Error("Empty query");
    const limit = Math.min(Math.max(num(args.limit) ?? 5, 1), 8);
    // Fetch extra candidates so we can rank by title/entity/ligand matches.
    // RCSB's combined score sometimes puts a weakly related entry first.
    const candidates = Math.max(limit, 8);

    const searchPayload = (value: string) => ({
      query: {
        type: "group",
        logical_operator: "and",
        nodes: [
          { type: "terminal", service: "full_text", parameters: { value } },
          {
            type: "terminal",
            service: "text",
            parameters: {
              attribute: "rcsb_entry_info.structure_determination_methodology",
              operator: "exact_match",
              value: "experimental",
            },
          },
        ],
      },
      return_type: "entry",
      request_options: {
        paginate: { start: 0, rows: candidates },
        results_verbosity: "compact",
        scoring_strategy: "combined",
      },
    });

    let searchResult: { result_set?: (string | { identifier: string })[] };
    try {
      searchResult = await fetchJson(RCSB_SEARCH, {
        method: "POST",
        body: JSON.stringify(searchPayload(query)),
        timeout: 25000,
      });
    } catch {
      // Some deployments reject attribute filters — retry as plain full text.
      searchResult = await fetchJson(RCSB_SEARCH, {
        method: "POST",
        body: JSON.stringify({
          query: { type: "terminal", service: "full_text", parameters: { value: query } },
          return_type: "entry",
          request_options: {
            paginate: { start: 0, rows: candidates },
            results_verbosity: "compact",
            scoring_strategy: "combined",
          },
        }),
        timeout: 25000,
      });
    }

    const ids = (searchResult.result_set ?? [])
      .map((row) => (typeof row === "string" ? row : row.identifier))
      .filter(Boolean)
      .slice(0, candidates);
    if (ids.length === 0) {
      return {
        summary: `No PDB entry matched "${query}"`,
        content: { found: 0, hint: "Try a shorter query or a gene symbol." },
      };
    }

    const entries = await entriesByIds(ids);
    const terms = query
      .toLowerCase()
      .split(/\s+/)
      .filter((term) => term.length >= 3);
    const ranked = entries
      .map((entry) => {
        const summary = summarizeEntry(entry);
        const text = [
          summary.title,
          ...summary.chains.map((chain) => chain.description),
          ...summary.chains.map((chain) => chain.organism),
          ...summary.ligands.map((ligand) => `${ligand.id} ${ligand.name}`),
        ]
          .join(" ")
          .toLowerCase();
        const score = terms.reduce((n, term) => n + (text.includes(term) ? 1 : 0), 0);
        return { entry, score };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((row) => row.entry);

    return {
      summary: `${ranked.length} PDB entr${ranked.length > 1 ? "ies" : "y"} for "${query}"`,
      content: {
        found: ranked.length,
        results: ranked.map((entry) => {
          const s = summarizeEntry(entry);
          return {
            pdbId: s.pdbId,
            title: truncate(s.title, 90),
            method: s.method,
            resolution: s.resolution,
            organisms: s.chains.map((c) => c.organism).filter(Boolean).slice(0, 2),
            ligands: s.ligands.map((l) => l.id),
          };
        }),
        nextStep: "Call get_structure with one of these PDB IDs; do not use an ID that is not listed.",
      },
      artifacts: ranked.slice(0, 3).map((entry) => evidence(pdbRecord(entry))),
    };
  },
};

export const getStructure: ToolDefinition = {
  name: "get_structure",
  description:
    "Get detailed metadata for one PDB entry: title, experimental method, resolution, chains with descriptions and organism, plus bound ligands.",
  parameters: {
    type: "object",
    properties: { pdb_id: { type: "string", description: "4-character PDB ID, e.g. 1M17" } },
    required: ["pdb_id"],
  },
  async run(args) {
    const id = str(args.pdb_id).trim().toUpperCase();
    if (!/^[0-9A-Z]{4}$/.test(id)) throw new Error(`"${id}" is not a valid PDB ID`);

    const entries = await entriesByIds([id]);
    if (entries.length === 0) throw new Error(`PDB entry ${id} not found`);
    const summary = summarizeEntry(entries[0]);

    return {
      summary: `${id}: ${truncate(summary.title, 60)}`,
      content: {
        ...summary,
        source: `pdb:${id}`,
        nextStep: `Call focus_structure with source "pdb:${id}" then render_structure for a visual.`,
      },
      artifacts: [evidence(pdbRecord(entries[0]))],
    };
  },
};
