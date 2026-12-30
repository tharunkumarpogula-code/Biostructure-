# Biological Model Integration

This document records the investigation and integration status of specialized biological AI models
for BioStructure. The guiding rule is: official hosted services or public scientific APIs only;
no locally installed large models, no invented endpoints or unverified model capabilities, no mocks
presented as scientific results, and no paid infrastructure. Tool outputs remain the source of truth
for the agent.

## Existing scientific capabilities (preserved)

| Capability | Source | Role |
| --- | --- | --- |
| Protein identity/function/sequence | UniProt REST (`rest.uniprot.org`) | Resolve proteins, accessions, sequences, PDB/AlphaFold cross-references |
| Experimental structures | RCSB PDB (`search.rcsb.org`, `data.rcsb.org`) | Search, metadata, ligands, resolution, chains |
| Predicted structures | AlphaFold DB (`alphafold.ebi.ac.uk`) | Predicted models with pLDDT confidence when no experiment exists |
| Domain architecture | InterPro / EBI (`www.ebi.ac.uk`) | Domain and family annotation |
| Gene information | NCBI Gene E-utilities (`eutils.ncbi.nlm.nih.gov`) | Symbol, locus, summary; now throttled and cache-aware |
| Sequence-to-structure build | ESM Atlas / ESMFold hosted service + AlphaFold exact lookup + PyMOL `fab`/`fnab` fallbacks | Build protein/peptide/DNA/RNA models from user sequence, clearly labelled predicted vs built |
| 3D interaction and images | Headless PyMOL service | Focus, render, structure info; unchanged |

Shared safeguards added in this phase:

- `fetchJson` caches successful responses only from trusted scientific hosts with a TTL/size bound;
  `fetchText` does not cache arbitrary large coordinate downloads.
- NCBI E-utilities calls are serialized with a minimum interval and include `tool=BioStructure`.
- Missing records and HTTP errors remain visible tool errors; the system prompt forbids fabricating
  database records, identifiers, resolutions, scores or experimental results.
- Evidence artifacts preserve database identifiers and source links (UniProt, RCSB PDB, AlphaFold,
  NCBI Gene, InterPro, and optionally NVIDIA NIM).

## Model-by-model assessment

| Model | Official hosted access found | Assessment / suitability | Status in this project |
| --- | --- | --- | --- |
| **ProteinMPNN** | NVIDIA BioNeMo NIM API reference: `POST https://health.api.nvidia.com/v1/biology/ipd/proteinmpnn/predict` with bearer auth. Input includes `input_pdb` (PDB text) and optional `input_pdb_chains`, `ca_only`, `use_soluble_model`, `num_seq_per_target`, `sampling_temp` (the reference example uses an array such as `[0.1]`). Output includes `mfasta` and scores. | Clear, compact inverse-folding/sequence-design interface suitable for a research assistant. It complements existing structure lookup and AlphaFold/ESMFold prediction. Must be labelled computational design, not experimental validation. Available under NVIDIA API key/trial terms; not free for production/commercial without review. | **Integrated as optional tool `proteinmpnn_design`**. Registered only when `NVIDIA_API_KEY` is set and `NVIDIA_BIOLOGY_TOOLS` is not false. Implementation fetches PDB coordinates from `files.rcsb.org`, calls the official hosted NIM path, parses `mfasta`, adds an NVIDIA NIM evidence card and explicit limitations. Protocol handling, gating, request schema, parsing, evidence and tool_call_id matching **passed local protocol-fixture tests**; the **live NVIDIA NIM call remains unverified** because no NVIDIA key was available; see verification matrix below. |
| **Boltz-2** | NVIDIA BioNeMo NIM API reference: `POST /biology/mit/boltz2/predict` (documented model schemas include polymer/ligand/affinity inputs). | Potentially very useful for complexes and binding-affinity hypotheses, but requests are heavier and outputs larger (structure files, affinity fields), and licensing/access conditions need live model-card review. No live key was available to verify account access, runtime, limits or output shape. Adding an unverified complex pipeline would be risky. | **Investigated, not integrated.** Do not claim Boltz-2 predictions. A future optional tool requires an NVIDIA key, live schema/output verification, timeout/output-size handling, terms review and clear affinity/confidence limitations. |
| **OpenFold3** | NVIDIA BioNeMo NIM API reference: `POST /biology/openfold/openfold3/predict` documented. | General structure prediction overlaps existing AlphaFold DB and ESMFold build workflows. Hosted NIM access and account availability were not live-verified; output/render integration would duplicate current prediction tools without a compelling free-tier advantage for this app. | **Investigated, not integrated.** Existing predicted-structure needs remain served by AlphaFold DB and ESM Atlas/ESMFold with clear predicted-model labelling. |
| **RFdiffusion** | NVIDIA BioNeMo NIM API reference: `POST /biology/ipd/rfdiffusion/predict` documented. | Backbone diffusion generation is computationally heavier, often longer-running, and needs careful validation/limitations framing. Without a key/live test and confirmed trial quota, exposing it could easily hit timeouts or create misleading expectations. | **Investigated, not integrated.** Future optional tool after live NVIDIA access/quota verification and clearly separated design/validation workflow. |
| **ESMFold** | Existing free ESM Atlas (ESM3/ESMFold hosted) flow in `build_structure`; NVIDIA BioNeMo docs also list an ESMFold NIM path (`/biology/nvidia/esmfold`). | Already covered for sequence-build use cases through the existing ESM Atlas integration with pLDDT confidence. Replacing or duplicating it with another hosted NIM is not necessary for this phase and the NVIDIA path was not live-tested. | **Existing ESM Atlas integration preserved**; NVIDIA ESMFold NIM not added. |
| **Evo 2** | No verified first-party free hosted API was confirmed in this session. Third-party hosted offerings surfaced in search (e.g. Corollary Labs with credits) were not verified for status, terms or licensing. | Genomic foundation models are outside the current protein/structure-focused tool set. Using an unverified third-party host would violate the official/verified-service constraint. | **Investigated, not integrated.** No Evo 2 claims or tools are exposed. Revisit only with an official/approved provider, clear licensing and free-tier terms, and a concrete genomic use case. |

## Optional ProteinMPNN tool details

- **Tool name:** `proteinmpnn_design`
- **Availability:** `NVIDIA_API_KEY` set **and** `NVIDIA_BIOLOGY_TOOLS` not false. Because
  `NVIDIA_BIOLOGY_TOOLS` defaults to true only when a key is present, no optional tool appears in
  unconfigured deployments; the base tool count remains 10.
- **Parameters:**
  - `pdb_id` (required): 4-character RCSB PDB ID with protein backbone coordinates.
  - `chains` (optional): chain IDs to redesign; omit for all protein chains.
  - `num_sequences` (optional integer 1–5, default 3): requested designs.
  - `sampling_temperature` (optional 0.01–1, default 0.1).
  - `ca_only` (optional boolean, default false).
  - `use_soluble_model` (optional boolean, default false).
- **Request flow:** validate PDB ID → fetch `https://files.rcsb.org/download/<ID>.pdb` → verify
  coordinate records and a 2 MB application guard → POST JSON to
  `${NVIDIA_BIOLOGY_BASE_URL}/biology/ipd/proteinmpnn/predict` (default base
  `https://health.api.nvidia.com/v1`) with `Authorization: Bearer <NVIDIA_API_KEY>` and
  `nvcf-poll-seconds: 300` → parse `mfasta`.
- **Error handling:** 401/403 authentication message; 402/429 account/quota/rate-limit message; 404
  endpoint unavailable; 422 input rejection; 5xx temporary unavailable; timeout/network messages;
  malformed/non-JSON responses rejected. Keys are redacted from messages. The tool never returns
  fabricated sequences.
- **Output:** structured designed sequences with parsed `score`/`global_score` where present, input
  PDB ID/link, parameters, raw FASTA header excerpt and limitations; an evidence artifact styled
  `NVIDIA NIM` with a link to the official model page.
- **Interpretation limits:** ProteinMPNN proposes sequences compatible with the supplied backbone.
  Scores are not proof of folding, stability, expression, binding or function. The tool does not run
  folding or experimental validation. The system prompt instructs the agent to report designs
  exactly as returned and label them computational/not validated. If a user asks to test a design,
  existing `build_structure` can be used only as a clearly labelled prediction attempt with its own
  limitations.

## Scientific integrity requirements

- Tool outputs are the source of truth. The agent must not invent accessions, PDB IDs, resolutions,
  pLDDT values, residue numbers, ProteinMPNN scores/sequences, references or experimental results.
- The system prompt explicitly forbids claiming to have run Boltz-2, OpenFold3, RFdiffusion, Evo 2,
  ProteinMPNN/BioNeMo, or any other model/database unless a tool call returned that result.
- Predictions are labelled as predictions; AlphaFold/ESMFold are predicted models; PyMOL-built
  nucleic acid/peptide models are built linear/structural models, not folding predictions; ProteinMPNN
  outputs are computational sequence designs.
- When no experimental structure exists, existing tools obtain AlphaFold predictions and surface
  pLDDT confidence rather than presenting a predicted model as experimental.
- Third-party services and mocked fixtures are never presented as real scientific results. Test
  fixtures in `scripts/test-gateway-fallback.mjs` test protocol behavior only and are clearly marked
  as mock protocol tests.

## Verification matrix

| Check | Result | Notes |
| --- | --- | --- |
| Repository build (`npm run build`) and lint (`npm run lint`) | **Passed** | Includes the ProteinMPNN module, gateway adapters and UI updates. |
| Gateway fallback/timeout/malformed/empty/all-fail/rate-limit integration tests (`node scripts/test-gateway-fallback.mjs`) | **Passed (13/13)** | Uses local protocol mock providers and a temporary production app; not scientific results. |
| Tool bridge + live official RCSB metadata/evidence + cache reuse (`node scripts/test-ai-gateway-tools.mjs`) | **Passed (7/7)** | Mock LLM protocol fixture orchestrated `get_structure`; scientific data came live from RCSB PDB. Verified first lookup cache miss then second lookup cache hit. |
| Optional ProteinMPNN gating/protocol test (`node scripts/test-proteinmpnn-protocol.mjs`) | **Passed (5/5)** | Mock LLM + mock BioNeMo fixtures and live official RCSB backbone download; validated documented request fields, FASTA parsing, evidence card, limitations and tool_call_id matching. Fixture sequences/scores are test data only and do **not** verify NVIDIA NIM access. |
| Live gateway smoke against local app (`node scripts/test-ai-gateway.mjs --base=... --chat`) | **8 pass / 0 fail / 1 blocked** | `/api/health` (AI gateway + local PyMOL ready), `/api/models`, `/api/usage` passed. Ollama chat returned HTTP 402 (no credits/plan); reported as BLOCKED, not pass. |
| PyMOL render smoke through app (`scripts/test-render.ps1`) | **Passed** | HTTP 200 for `pdb:4HJO`; generated a PNG. Run on the local production build after gateway routing changes. |
| Official scientific APIs live reachability check | **Passed** | UniProt EGFR search, RCSB 1M17 entry, AlphaFold P00533, NCBI Gene EGFR esearch and InterPro P00533 all returned HTTP 200 in this session. |
| NVIDIA public model catalog | **Passed live** | HTTP 200, 33 models during this session; no key validation available from read-only public endpoint. |
| NVIDIA live chat / tool calling | **Unverified** | No `NVIDIA_API_KEY` in local env. |
| Hugging Face router catalog + docs | **Verified live/docs** | 109 models returned live; free-tier credit findings from official docs; live inference unverified without token. |
| Gemini endpoint/docs | **Verified docs/probe behavior** | Official OpenAI-compatible endpoint and native models probe status behavior confirmed; live inference unverified without key. |
| ProteinMPNN hosted NIM live call | **Unverified / blocked** | No NVIDIA key. Official API reference and schema inspected; request/response handling implemented and compiled. |
| Boltz-2 / OpenFold3 / RFdiffusion / Evo 2 | **Not integrated / unverified** | Investigated only; no live claims. |

## Next steps (require explicit key/approval)

1. Add free-tier keys locally (never paste keys into chat or commit them):
   `NVIDIA_API_KEY` + a verified `NVIDIA_MODEL` for gateway inference, and optionally
   `GEMINI_API_KEY` + a verified free-tier `GEMINI_MODEL`.
2. Run `scripts/test-ai-gateway.mjs --chat` and the mock-free live smoke once keys are present;
   verify tool calling with a real request.
3. Test ProteinMPNN with a small PDB entry (e.g. 1M17) once NVIDIA NIM access is confirmed; confirm
   account entitlement, latency, input size limits and trial terms.
4. Only then evaluate Boltz-2 / OpenFold3 / RFdiffusion or Evo 2 additions, with live schema and
   licensing/terms review and explicit user approval where needed.
