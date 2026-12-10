import { evidence, fetchJson, num, str, truncate } from "./shared";
import type { ToolDefinition } from "./shared";

interface AlphaFoldPrediction {
  entryId?: string;
  uniprotAccession?: string;
  uniprotId?: string;
  uniprotDescription?: string;
  organismScientificName?: string;
  gene?: string;
  pdbUrl?: string;
  cifUrl?: string;
  globalMetricValue?: number;
  fractionPlddtVeryHigh?: number;
  fractionPlddtLow?: number;
  latestVersion?: number;
  sequenceStart?: number;
  sequenceEnd?: number;
}

const AF_API = "https://alphafold.ebi.ac.uk/api/prediction";

export const getAlphaFoldModel: ToolDefinition = {
  name: "get_alphafold_model",
  description:
    "Look up an AlphaFold DB predicted structure for a UniProt accession. Use this when no experimental PDB structure exists, or when the user asks for a predicted model. Returns confidence (mean pLDDT) and the model source string.",
  parameters: {
    type: "object",
    properties: {
      accession: { type: "string", description: "UniProt accession, e.g. P00533" },
    },
    required: ["accession"],
  },
  async run(args) {
    const accession = str(args.accession).trim().toUpperCase();
    if (!accession) throw new Error("Missing UniProt accession");

    const predictions = await fetchJson<AlphaFoldPrediction[]>(`${AF_API}/${accession}`, {
      timeout: 25000,
    });
    const model = predictions?.[0];
    if (!model) throw new Error(`No AlphaFold model for ${accession}`);

    const plddt = num(model.globalMetricValue) ?? 0;
    const confidence =
      plddt >= 90 ? "very high" : plddt >= 70 ? "confident" : plddt >= 50 ? "low" : "very low";

    return {
      summary: `AlphaFold model AF-${accession}-F1 (pLDDT ${plddt.toFixed(1)})`,
      content: {
        accession,
        source: `alphafold:${accession}`,
        description: model.uniprotDescription,
        organism: model.organismScientificName,
        gene: model.gene,
        meanPlddt: Number(plddt.toFixed(1)),
        confidence,
        residues: model.sequenceEnd,
        modelUrl: `https://alphafold.ebi.ac.uk/entry/${accession}`,
        nextStep: `Call focus_structure with source "alphafold:${accession}" then render_structure.`,
      },
      artifacts: [
        evidence({
          database: "AlphaFold DB",
          id: accession,
          title: truncate(model.uniprotDescription ?? `AF-${accession}-F1`, 90),
          subtitle: [model.gene, model.organismScientificName].filter(Boolean).join(" · "),
          url: `https://alphafold.ebi.ac.uk/entry/${accession}`,
          fields: [
            { label: "Mean pLDDT", value: plddt.toFixed(1) },
            { label: "Confidence", value: confidence },
            { label: "Residues", value: String(model.sequenceEnd ?? "?") },
            {
              label: "Very high",
              value: `${(((model.fractionPlddtVeryHigh ?? 0) as number) * 100).toFixed(0)}%`,
            },
          ],
        }),
      ],
    };
  },
};
