import { evidence, fetchJson, str, truncate } from "./shared";
import type { ToolDefinition } from "./shared";

const EUTILS = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils";

interface ESearchResult {
  esearchresult?: { idlist?: string[]; count?: string };
}

interface ESummaryDoc {
  name?: string;
  description?: string;
  organism?: { scientificname?: string };
  chromosome?: string;
  maplocation?: string;
  summary?: string;
  otheraliases?: string;
  genomicinfo?: { chrloc?: string }[];
}

export const searchGenes: ToolDefinition = {
  name: "search_genes",
  description:
    "Search the NCBI Gene database for a gene by symbol or free text. Returns gene ID, official symbol, full name, organism, chromosomal location and a summary. Useful for linking a gene to its protein.",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "Gene symbol or text, e.g. 'TP53', 'BRCA1 human'" },
      organism: { type: "string", description: "Optional organism, e.g. 'human', 'mouse'" },
    },
    required: ["query"],
  },
  async run(args) {
    const query = str(args.query).trim();
    if (!query) throw new Error("Empty query");
    const organism = str(args.organism).trim();
    const term = `(${query}[Gene Name] OR ${query}[All Fields])${organism ? ` AND ${organism}[Organism]` : ""}`;

    const search = await fetchJson<ESearchResult>(
      `${EUTILS}/esearch.fcgi?db=gene&retmode=json&retmax=3&sort=relevance&tool=BioStructure&term=${encodeURIComponent(term)}`,
      { timeout: 20000 },
    );
    const ids = search.esearchresult?.idlist ?? [];
    if (ids.length === 0) {
      return { summary: `No NCBI Gene hit for "${query}"`, content: { found: 0 } };
    }

    const summary = await fetchJson<{ result?: Record<string, ESummaryDoc> }>(
      `${EUTILS}/esummary.fcgi?db=gene&retmode=json&tool=BioStructure&id=${ids.join(",")}`,
      { timeout: 20000 },
    );
    const docs = ids
      .map((id) => ({ id, doc: summary.result?.[id] }))
      .filter((entry): entry is { id: string; doc: ESummaryDoc } => Boolean(entry.doc));

    return {
      summary: `${docs.length} gene record${docs.length > 1 ? "s" : ""} for "${query}"`,
      content: {
        found: docs.length,
        genes: docs.map(({ id, doc }) => ({
          geneId: id,
          symbol: doc.name,
          name: doc.description,
          organism: doc.organism?.scientificname,
          location: doc.maplocation ?? doc.genomicinfo?.[0]?.chrloc,
          chromosome: doc.chromosome,
          aliases: doc.otheraliases,
          summary: truncate(doc.summary ?? "", 400),
        })),
        nextStep: "Use search_proteins with the gene symbol to obtain the UniProt protein entry.",
      },
      artifacts: docs.slice(0, 2).map(({ id, doc }) =>
        evidence({
          database: "NCBI Gene",
          id,
          title: doc.description ?? doc.name ?? `Gene ${id}`,
          subtitle: [doc.name, doc.organism?.scientificname].filter(Boolean).join(" · "),
          url: `https://www.ncbi.nlm.nih.gov/gene/${id}`,
          fields: [
            { label: "Gene ID", value: id },
            { label: "Location", value: doc.maplocation ?? doc.chromosome ?? "n/a" },
            { label: "Organism", value: truncate(doc.organism?.scientificname ?? "", 40) },
          ],
        }),
      ),
    };
  },
};
