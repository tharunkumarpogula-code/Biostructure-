import { evidence, fetchJson, str, truncate } from "./shared";
import type { ToolDefinition } from "./shared";

interface InterProResult {
  metadata?: {
    accession?: string;
    name?: string;
    type?: string;
    source_database?: string;
    member_databases?: Record<string, unknown>;
  };
  proteins?: { accession?: string; protein_length?: number }[];
}

const INTERPRO = "https://www.ebi.ac.uk/interpro/api";

export const getDomains: ToolDefinition = {
  name: "get_domains",
  description:
    "List Pfam/InterPro protein domains and families for a UniProt accession. Use this to explain domain architecture, active sites or to pick residues to highlight in a render.",
  parameters: {
    type: "object",
    properties: {
      accession: { type: "string", description: "UniProt accession, e.g. P00533" },
      limit: { type: "integer", description: "Max domain entries (default 10)" },
    },
    required: ["accession"],
  },
  async run(args) {
    const accession = str(args.accession).trim().toUpperCase();
    if (!accession) throw new Error("Missing accession");
    const limit = Math.min(Math.max(Number(args.limit ?? 10), 1), 20);

    const data = await fetchJson<{ count?: number; results?: InterProResult[] }>(
      `${INTERPRO}/entry/all/protein/uniprot/${accession}/?page_size=${limit}`,
      { timeout: 25000 },
    );
    const results = data.results ?? [];
    if (results.length === 0) {
      return { summary: `No InterPro domains for ${accession}`, content: { found: 0 } };
    }

    const entries = results.map((r) => ({
      accession: r.metadata?.accession,
      name: r.metadata?.name,
      type: r.metadata?.type,
      source: r.metadata?.source_database,
      members: Object.keys(r.metadata?.member_databases ?? {}).slice(0, 4),
    }));

    return {
      summary: `${entries.length} InterPro domain${entries.length > 1 ? "s" : ""} for ${accession}`,
      content: { found: entries.length, domains: entries },
      artifacts: entries.slice(0, 2).map((entry) =>
        evidence({
          database: "InterPro",
          id: str(entry.accession),
          title: truncate(str(entry.name), 80),
          subtitle: [entry.type, entry.source].filter(Boolean).join(" · "),
          url: `https://www.ebi.ac.uk/interpro/entry/InterPro/${entry.accession}/`,
          fields: [
            { label: "Type", value: str(entry.type) },
            { label: "Source", value: str(entry.source) },
            { label: "Members", value: entry.members.join(", ") || "—" },
          ],
        }),
      ),
    };
  },
};
