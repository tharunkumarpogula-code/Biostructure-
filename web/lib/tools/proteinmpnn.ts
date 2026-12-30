import {
  NVIDIA_API_KEY,
  NVIDIA_BIOLOGY_BASE_URL,
  NVIDIA_BIOLOGY_TIMEOUT_MS,
  NVIDIA_BIOLOGY_TOOLS,
} from "../config";
import { extractErrorDetail, redactSecrets } from "../ai/http";
import type { EvidenceRecord } from "../types";
import { evidence, fetchText, num, str } from "./shared";
import type { ToolDefinition } from "./shared";

const PROTEINMPNN_PATH = "/biology/ipd/proteinmpnn/predict";

interface ProteinMpnnResponse {
  mfasta?: string;
  scores?: number[];
  [key: string]: unknown;
}

interface DesignedSequence {
  index: number;
  header: string;
  score?: number;
  globalScore?: number;
  sequence: string;
}

function parseNumericField(header: string, pattern: RegExp): number | undefined {
  const match = header.match(pattern);
  if (!match) return undefined;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : undefined;
}

function parseMfasta(mfasta: string): DesignedSequence[] {
  const records: Array<{ header: string; sequence: string }> = [];
  let header = "";
  let lines: string[] = [];

  const flush = () => {
    if (header || lines.length > 0) {
      records.push({ header: header.trim(), sequence: lines.join("") });
    }
  };

  for (const line of mfasta.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith(">")) {
      flush();
      header = trimmed.slice(1);
      lines = [];
    } else {
      lines.push(trimmed);
    }
  }
  flush();

  return records
    .filter((record) => record.sequence.length > 0)
    .map((record, index) => ({
      index: index + 1,
      header: record.header,
      score: parseNumericField(record.header, /(?:^|[,\s])score=([-+0-9.eE]+)/),
      globalScore: parseNumericField(record.header, /(?:^|[,\s])global_score=([-+0-9.eE]+)/),
      sequence: record.sequence,
    }));
}

async function fetchProteinMpnn(
  pdbId: string,
  body: Record<string, unknown>,
): Promise<ProteinMpnnResponse> {
  if (!NVIDIA_API_KEY) {
    throw new Error(
      "ProteinMPNN is not configured. Set NVIDIA_API_KEY on the server to enable NVIDIA-hosted biological tools.",
    );
  }
  if (!NVIDIA_BIOLOGY_TOOLS) {
    throw new Error(
      "NVIDIA-hosted biological tools are disabled. Set NVIDIA_BIOLOGY_TOOLS=true on the server to enable ProteinMPNN.",
    );
  }

  const url = `${NVIDIA_BIOLOGY_BASE_URL}${PROTEINMPNN_PATH}`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: `Bearer ${NVIDIA_API_KEY}`,
        "nvcf-poll-seconds": "300",
      },
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(NVIDIA_BIOLOGY_TIMEOUT_MS),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError")) {
      const seconds = Math.max(1, Math.round(NVIDIA_BIOLOGY_TIMEOUT_MS / 1000));
      throw new Error(`NVIDIA ProteinMPNN did not respond within ${seconds}s. Try a smaller PDB entry.`);
    }
    throw new Error(
      `Could not reach NVIDIA ProteinMPNN: ${redactSecrets(message, [NVIDIA_API_KEY])}`,
    );
  }

  if (!response.ok) {
    const errorBody = await response.text().catch(() => "");
    const detail = extractErrorDetail(errorBody, [NVIDIA_API_KEY]);
    const suffix = detail ? ` — ${detail}` : "";
    if (response.status === 401 || response.status === 403) {
      throw new Error("NVIDIA authentication failed. Check NVIDIA_API_KEY on the server.");
    }
    if (response.status === 402) {
      throw new Error(`NVIDIA ProteinMPNN cannot run for this account (HTTP 402)${suffix}`);
    }
    if (response.status === 429) {
      throw new Error(
        `NVIDIA ProteinMPNN rate limit or free-trial quota reached (HTTP 429). Wait and try again${suffix}`,
      );
    }
    if (response.status === 404) {
      throw new Error(
        `NVIDIA ProteinMPNN is unavailable at the configured endpoint (HTTP 404). Check NVIDIA_BIOLOGY_BASE_URL.${suffix}`,
      );
    }
    if (response.status === 422) {
      throw new Error(`NVIDIA ProteinMPNN rejected the input (HTTP 422)${suffix}`);
    }
    if (response.status >= 500) {
      throw new Error(`NVIDIA ProteinMPNN is temporarily unavailable (HTTP ${response.status})${suffix}`);
    }
    throw new Error(`NVIDIA ProteinMPNN rejected the request (HTTP ${response.status})${suffix}`);
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error("NVIDIA ProteinMPNN returned malformed JSON.");
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("NVIDIA ProteinMPNN returned an unexpected response.");
  }
  return payload as ProteinMpnnResponse;
}

export const proteinMpnnDesign: ToolDefinition = {
  name: "proteinmpnn_design",
  description:
    "Run NVIDIA's hosted ProteinMPNN NIM to propose amino-acid sequences compatible with a protein backbone from an RCSB PDB ID. Use only when the researcher asks for sequence redesign, inverse folding or ProteinMPNN design. Results are computational predictions, not experimental validation.",
  parameters: {
    type: "object",
    properties: {
      pdb_id: {
        type: "string",
        description: "4-character RCSB PDB ID with protein backbone coordinates, e.g. 1M17",
      },
      chains: {
        type: "array",
        items: { type: "string" },
        description:
          "Optional PDB chain IDs to redesign (e.g. ['A']). Omit to let ProteinMPNN design all protein chains.",
      },
      num_sequences: {
        type: "integer",
        minimum: 1,
        maximum: 5,
        description: "Number of designed sequences to request (default 3, max 5).",
      },
      sampling_temperature: {
        type: "number",
        minimum: 0.01,
        maximum: 1,
        description:
          "ProteinMPNN sampling temperature (default 0.1; lower is more conservative, higher is more diverse).",
      },
      ca_only: {
        type: "boolean",
        description: "Use the CA-only ProteinMPNN model (default false).",
      },
      use_soluble_model: {
        type: "boolean",
        description: "Use the solubility-oriented ProteinMPNN model (default false).",
      },
    },
    required: ["pdb_id"],
  },
  async run(args) {
    if (!NVIDIA_API_KEY) {
      throw new Error(
        "ProteinMPNN is not configured. Set NVIDIA_API_KEY on the server to enable NVIDIA-hosted biological tools.",
      );
    }
    const pdbId = str(args.pdb_id).trim().toUpperCase();
    if (!/^[0-9][A-Za-z0-9]{3}$/.test(pdbId)) {
      throw new Error("Provide a 4-character RCSB PDB ID such as 1M17.");
    }

    const chains = (Array.isArray(args.chains) ? args.chains : [])
      .map((value) => str(value).trim())
      .filter((value) => value.length > 0)
      .slice(0, 20);
    const requestedSequences = Math.round(num(args.num_sequences) ?? 3);
    const numSequences = Math.min(5, Math.max(1, requestedSequences));
    const requestedTemp = num(args.sampling_temperature) ?? 0.1;
    const temperature = Math.min(1, Math.max(0.01, requestedTemp));
    const caOnly = args.ca_only === true;
    const useSolubleModel = args.use_soluble_model === true;

    const pdbUrl = `https://files.rcsb.org/download/${pdbId}.pdb`;
    let pdbText: string;
    try {
      pdbText = await fetchText(pdbUrl, { timeout: 30000 });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes("responded 404")) {
        throw new Error(
          `No PDB-format coordinate file was found for ${pdbId}. Check the PDB ID or choose a smaller entry that has a .pdb file.`,
        );
      }
      throw new Error(`Could not fetch coordinates for PDB ${pdbId}: ${message}`);
    }
    if (!/^(ATOM|HETATM)/m.test(pdbText)) {
      throw new Error(`The RCSB file for ${pdbId} did not contain coordinate records.`);
    }
    if (pdbText.length > 2_000_000) {
      throw new Error(
        `The coordinate file for PDB ${pdbId} is too large for this hosted ProteinMPNN tool. Choose a smaller PDB entry or domain.`,
      );
    }

    const body: Record<string, unknown> = {
      input_pdb: pdbText,
      ca_only: caOnly,
      use_soluble_model: useSolubleModel,
      num_seq_per_target: numSequences,
      sampling_temp: [temperature],
      ...(chains.length > 0 ? { input_pdb_chains: chains } : {}),
    };

    const payload = await fetchProteinMpnn(pdbId, body);
    const mfasta = typeof payload.mfasta === "string" ? payload.mfasta : "";
    if (!mfasta.trim()) {
      throw new Error(`NVIDIA ProteinMPNN returned no designed sequences for PDB ${pdbId}.`);
    }
    const sequences = parseMfasta(mfasta);
    if (sequences.length === 0) {
      throw new Error(`Could not parse the ProteinMPNN response for PDB ${pdbId}.`);
    }

    const top = sequences[0];
    const topScore = top?.score;
    const record: EvidenceRecord = {
      database: "NVIDIA NIM",
      id: `${pdbId}-proteinmpnn`,
      title: `ProteinMPNN sequence design for PDB ${pdbId}`,
      subtitle: "NVIDIA BioNeMo NIM · computational prediction",
      fields: [
        { label: "Input PDB", value: pdbId },
        { label: "Designs", value: String(sequences.length) },
        { label: "Top score", value: topScore !== undefined ? topScore.toFixed(3) : "n/a" },
        { label: "Temperature", value: temperature.toFixed(2) },
      ],
      url: "https://build.nvidia.com/ipd/proteinmpnn",
    };

    return {
      summary: `ProteinMPNN designed ${sequences.length} sequence${sequences.length === 1 ? "" : "s"} for PDB ${pdbId} (computational; not validated)`,
      content: {
        source: "NVIDIA ProteinMPNN NIM (hosted inference)",
        pdbId,
        pdbUrl: `https://www.rcsb.org/structure/${pdbId}`,
        parameters: {
          chains: chains.length > 0 ? chains : "all protein chains",
          numSequences,
          samplingTemperature: temperature,
          caOnly,
          useSolubleModel,
        },
        sequences: sequences.map((item) => ({
          index: item.index,
          score: item.score,
          globalScore: item.globalScore,
          sequence: item.sequence,
        })),
        inputNote: mfasta
          .split(/\r?\n/)
          .find((line) => line.startsWith(">"))
          ?.slice(0, 400),
        limitations: [
          "ProteinMPNN proposes amino-acid sequences conditioned on the supplied backbone; these are computational predictions, not experimental findings.",
          "ProteinMPNN scores are not a guarantee of folding, stability, expression, binding or function.",
          "No folding or structure validation was run by this tool; validate designs computationally or experimentally before drawing biological conclusions.",
        ],
      },
      artifacts: [evidence(record)],
    };
  },
};
