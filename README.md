# BioStructure Agent

An AI agent for structural biology. Ask a question about a protein, gene or drug target in plain
language — the agent queries live biological databases, decides what structure to show, and renders
it **with PyMOL** next to an interactive 3D viewer.

LLM inference runs in the cloud through a **provider-independent AI gateway** (`web/lib/ai/`).
Ollama Cloud (`https://ollama.com/api`) is the default provider and is preserved intact. NVIDIA NIM,
Hugging Face Inference Providers and Google Gemini are optional server-configured providers with
bounded fallback, timeouts, usage counters and cost controls. There is no local model, no local
Ollama daemon, no GPU requirement and no downloaded model weights. The browser never receives API
keys or direct provider access.

![Structure studio](docs/structure-view.png)

*Left: streaming answer with the tool timeline. Right: PyMOL ray-traced EGFR kinase domain with
erlotinib highlighted, and the interactive viewer behind the "3D" tab.*

![Evidence cards](docs/evidence-view.png)

*Database and hosted-model records the agent consulted, with source links.*

```
┌──────────────────────────────────────────────────────────────────────────────┐
│  Browser · Next.js 16 (App Router, React 19, Tailwind v4)                    │
│                                                                              │
│   ┌────────────────────────┐   ┌─────────────────────────────────────────┐   │
│   │  Chat + agent trace    │   │  Studio                                 │   │
│   │  · streaming answer    │   │  · 3D viewer (NGL / WebGL)              │   │
│   │  · tool timeline       │   │  · PyMOL ray-traced gallery             │   │
│   │  · model picker        │   │  · database evidence cards              │   │
│   └────────────────────────┘   └─────────────────────────────────────────┘   │
└───────────────┬──────────────────────────────────────────────┬───────────────┘
                │ POST /api/chat (SSE)                         │ /renders/*, /api/structure
                ▼                                              ▼
┌───────────────────────────────────────────────┐   ┌───────────────────────────────┐
│ Agent runtime + AI gateway (Next route)       │   │ PyMOL render service          │
│ · rate limit → agent loop → provider gateway  │──▶│ FastAPI + pymol-open-source   │
│ · 10 tools + optional ProteinMPNN             │   │ · downloads & caches PDBs     │
│ · cache / NCBI throttle / usage counters      │   │ · ray-traces PNG views        │
└───────┬───────────────────────────────────────┘   └───────────────────────────────┘
        │ HTTPS (server-side keys only)
        ├──────────────▶ Ollama Cloud · NVIDIA NIM · Hugging Face · Google Gemini (optional)
        └──────────────▶ UniProt · RCSB PDB · AlphaFold DB · NCBI Gene · InterPro
```

See [docs/CLOUD_AI_ARCHITECTURE.md](docs/CLOUD_AI_ARCHITECTURE.md) for the detailed request flow,
provider adapters, fallback rules and security boundaries.

## What the agent can do

| Tool | Database / service | Purpose |
| --- | --- | --- |
| `search_proteins` / `get_protein` | UniProt | Resolve a name/gene to an accession, function, sequence, linked PDBs |
| `search_structures` / `get_structure` | RCSB PDB | Full-text structure search, method, resolution, chains, ligands |
| `get_alphafold_model` | AlphaFold DB | Predicted models with pLDDT confidence when no experiment exists |
| `get_domains` | InterPro / Pfam | Domain architecture for highlighting sites |
| `search_genes` | NCBI Gene | Gene symbol, locus, summary |
| `build_structure` | ESM Atlas / AlphaFold / PyMOL | Builds a 3D model from a user-supplied molecule name + sequence (protein, peptide, DNA or RNA) |
| `focus_structure` | — | Loads coordinates into the interactive viewer |
| `render_structure` | PyMOL | Ray-traced cartoon / surface / ligand-highlighted images |
| `proteinmpnn_design` *(optional)* | NVIDIA BioNeMo NIM | Computational sequence redesign from a PDB backbone; only offered when `NVIDIA_API_KEY` is configured and `NVIDIA_BIOLOGY_TOOLS` is not false |

Typical turn: *resolve entity → find experimental structure → load it in 3D → ray-trace it →
answer with identifiers cited*. Tool outputs are the source of truth: the system prompt forbids
inventing records, identifiers, scores or claiming to have run models that are not available as
tools. Optional ProteinMPNN output is labelled computational design, not experimental validation.

Scientific database access now uses a bounded in-memory cache for successful responses from trusted
official hosts (`BIO_CACHE_TTL_SECONDS`, `BIO_CACHE_MAX_ENTRIES`) and serializes NCBI E-utilities
requests (`NCBI_MIN_INTERVAL_MS`) with `tool=BioStructure`. Cache counters are visible at
`/api/usage`. PyMOL and hosted model calls are not cached by that layer.

### Building a structure from a sequence

If you only say **“build a structure”**, the assistant stops and shows a visual **Build desk** card
with four choices: **protein, peptide, DNA, RNA**. Pick one, replace the bracketed placeholders with
the molecule name and sequence, and send.

With a molecule name + sequence it calls `build_structure`:

- **Protein / peptide**: exact sequence lookup in the free ESM Atlas (ESMFold prediction, pLDDT
  colored), AlphaFold DB via an exact UniProt name+sequence match, or a short linear peptide
  (≤ 60 aa) built with PyMOL `fab`.
- **DNA / RNA**: built directly from the nucleotide sequence (≤ 120 nt) with PyMOL `fnab` (3DNA).

Predicted models are always labelled predicted; PyMOL-built models are labelled as built models,
not experimental structures or folding predictions. The model mounts in the viewer and is
ray-traced automatically.

## Requirements

- Node.js 20+ (tested on 24; Render uses 22)
- [uv](https://docs.astral.sh/uv/) (manages a Python 3.12 venv — `pymol-open-source` has no 3.13 wheels)
- At least one AI provider key + tool-capable model:
  - **Ollama Cloud (default):** API key from <https://ollama.com/settings/keys>. The account needs
    usage credits or an active plan for generation; without them `/api/usage` and `/api/show`
    metadata work but `/api/chat` returns **HTTP 402**. No plan or credits were purchased for this
    project.
  - **NVIDIA NIM (optional):** free developer API key from <https://build.nvidia.com> and a
    tool-capable model currently listed at <https://integrate.api.nvidia.com/v1/models>. NVIDIA's
    API Trial Service terms apply; review them for your use.
  - **Google Gemini (optional):** key from Google AI Studio; verify free-tier model access, rate
    limits and data-use terms for your project.
  - **Hugging Face (optional):** `HF_TOKEN`; per current official docs, Free accounts receive no
    monthly Inference Providers credits (PRO gets $2/month, paid credits needed beyond included
    amounts). Enable only when intentional.
- Internet access for the configured AI provider(s), the scientific database APIs and coordinate hosts.

No GPU, local Ollama installation or model file is needed. See
[docs/AI_PROVIDER_AND_COST_ANALYSIS.md](docs/AI_PROVIDER_AND_COST_ANALYSIS.md) for provider terms,
free-tier findings and live verification status.

## Setup

```powershell
# 1. Python render service
cd services\pymol
uv venv .venv --python 3.12
uv pip install --python .venv\Scripts\python.exe -r requirements.txt

# 2. Web app
cd ..\..\web
npm install
Copy-Item .env.example .env.local
```

Edit `web\.env.local` and set at least your provider credentials. Minimal gateway configuration:

```dotenv
LLM_PROVIDER=gateway
AI_PROVIDER_ORDER=ollama-cloud,nvidia,huggingface,google
AI_REQUEST_TIMEOUT_MS=120000
AI_MAX_RETRIES=2
AI_RATE_LIMIT_PER_MINUTE=20

OLLAMA_API_KEY=<your Ollama Cloud key>
OLLAMA_MODEL=<a tool-capable Ollama Cloud model>
OLLAMA_BASE_URL=https://ollama.com/api
OLLAMA_THINK=false
OLLAMA_REQUEST_TIMEOUT_MS=120000

PYMOL_URL=http://127.0.0.1:8765
```

Optional providers are enabled only when both key and model are set:

```dotenv
# NVIDIA NIM — verify the model in the live catalog first
NVIDIA_API_KEY=<your key>
NVIDIA_MODEL=nvidia/nemotron-3.5-lightning-30b-a3b
NVIDIA_BASE_URL=https://integrate.api.nvidia.com/v1
NVIDIA_REQUEST_TIMEOUT_MS=120000
# Hosted BioNeMo ProteinMPNN tool is enabled automatically with an NVIDIA key; set false to hide
NVIDIA_BIOLOGY_TOOLS=true
NVIDIA_BIOLOGY_BASE_URL=https://health.api.nvidia.com/v1
NVIDIA_BIOLOGY_TIMEOUT_MS=180000

# Google Gemini
GEMINI_API_KEY=<your key>
GEMINI_MODEL=gemini-helium
GEMINI_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
GEMINI_NATIVE_BASE_URL=https://generativelanguage.googleapis.com/v1beta
GEMINI_REQUEST_TIMEOUT_MS=120000

# Hugging Face — only with appropriate credits
HF_TOKEN=<your token>
HF_MODEL=<router model id>
HF_BASE_URL=https://router.huggingface.co/v1
HF_REQUEST_TIMEOUT_MS=120000

# Database cache / NCBI politeness
BIO_CACHE_TTL_SECONDS=3600
BIO_CACHE_MAX_ENTRIES=200
NCBI_MIN_INTERVAL_MS=400
```

Never commit `web\.env.local` or put keys in any `NEXT_PUBLIC_*` variable. The browser never
receives them. Older `LLM_PROVIDER=ollama-cloud` still works: when `AI_PROVIDER_ORDER` is unset, a
recognised legacy provider value is placed first and remaining configured providers act as
fallbacks. The legacy OpenAI-compatible variables (`LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`)
remain supported as provider `openai` when configured.

No model is hardcoded. For Ollama Cloud, check a model's capabilities before using it:

```powershell
$headers = @{ Authorization = "Bearer $env:OLLAMA_API_KEY" }
Invoke-RestMethod -Uri "https://ollama.com/api/show" -Method Post `
  -Headers $headers -ContentType "application/json" `
  -Body (@{ model = "gpt-oss:120b" } | ConvertTo-Json)
```

Pick a model whose `capabilities` include `tools`. For NVIDIA, check the live catalog:

```powershell
Invoke-RestMethod -Uri "https://integrate.api.nvidia.com/v1/models" |
  Select-Object -ExpandProperty data |
  Select-Object -ExpandProperty id
```

## Run

```powershell
.\start.ps1        # from the repo root: starts PyMOL service + Next.js + opens the browser
```

Or manually, in two terminals:

```powershell
cd services\pymol
.\.venv\Scripts\python.exe -m uvicorn server:app --host 127.0.0.1 --port 8765 --workers 1

cd web
npm run dev        # http://localhost:3000
```

Check services:

```powershell
curl.exe http://127.0.0.1:8765/health
curl.exe http://127.0.0.1:3000/api/health
curl.exe http://127.0.0.1:3000/api/models
curl.exe http://127.0.0.1:3000/api/usage
```

`/api/health` keeps the `{llm, pymol, ready}` shape and now includes gateway provider details:
`llm.ok` is true when at least one configured provider passes its **read-only** probe. Health is not
a guarantee of inference credits:

- Ollama `/api/usage` validates the key and `/api/show` verifies model metadata; chat can still
  return 402 without credits/plan.
- NVIDIA `/v1/models` is public, so health reports model availability with `authValidated:false`
  and the key is validated on the first chat call.
- Hugging Face and Gemini probes check token/key + model listing but not remaining quota.

`/api/models` returns namespaced `provider::model` selections and the default model. `/api/usage`
returns in-memory provider attempts/successes/failures/fallbacks, token totals when providers report
them, recent sanitized events, cache counters and non-secret runtime configuration. Counters reset
on restart and are per server process. `/api/chat` enforces a per-client-IP in-memory rate limit
and returns HTTP 429 JSON with `Retry-After` when exceeded.

## Configuration reference

| Variable | Default | Meaning |
| --- | --- | --- |
| `LLM_PROVIDER` | `gateway` | Exported app provider is `gateway`. A legacy value (`ollama-cloud`, `openai`, etc.) is treated as a preferred provider when `AI_PROVIDER_ORDER` is unset. |
| `AI_PROVIDER_ORDER` | `ollama-cloud,nvidia,huggingface,google` | Comma-separated provider fallback order; only configured providers are used. Legacy `openai` can be appended/listed. |
| `AI_REQUEST_TIMEOUT_MS` | `120000` | Default per-request timeout for generic providers. |
| `AI_MAX_RETRIES` | `2` | Bounded transient retries (max 4); not used for auth/quota/402/malformed/model errors. |
| `AI_RATE_LIMIT_PER_MINUTE` | `20` | Per-client-IP `/api/chat` requests per minute; `0` disables. In-memory per process. |
| `OLLAMA_API_KEY` | empty | Ollama Cloud API key, server-side only. |
| `OLLAMA_MODEL` | empty | Tool-capable Ollama Cloud model name. |
| `OLLAMA_BASE_URL` | `https://ollama.com/api` | Native Ollama Cloud API base URL. |
| `OLLAMA_THINK` | `false` | Send `think: false` to models advertising thinking. |
| `OLLAMA_REQUEST_TIMEOUT_MS` | `120000` | Per-request Ollama Cloud timeout. |
| `NVIDIA_API_KEY` / `NVIDIA_MODEL` | empty | Optional NVIDIA NIM credentials/model from the live catalog. |
| `NVIDIA_BASE_URL` | `https://integrate.api.nvidia.com/v1` | NVIDIA OpenAI-compatible endpoint. |
| `NVIDIA_REQUEST_TIMEOUT_MS` | `120000` | Per-request NVIDIA chat timeout. |
| `NVIDIA_BIOLOGY_TOOLS` | enabled when NVIDIA key present | Set `false` to hide optional BioNeMo tools. |
| `NVIDIA_BIOLOGY_BASE_URL` | `https://health.api.nvidia.com/v1` | Hosted BioNeMo API base. |
| `NVIDIA_BIOLOGY_TIMEOUT_MS` | `180000` | Timeout for optional NVIDIA BioNeMo calls. |
| `HF_TOKEN` (alias `HUGGINGFACE_API_KEY`) / `HF_MODEL` | empty | Optional Hugging Face Router credentials/model. |
| `HF_BASE_URL` / `HF_REQUEST_TIMEOUT_MS` | `https://router.huggingface.co/v1` / `120000` | HF Router endpoint/timeout. |
| `GEMINI_API_KEY` (alias `GOOGLE_API_KEY`) / `GEMINI_MODEL` | empty | Optional Google Gemini credentials/model. |
| `GEMINI_BASE_URL` / `GEMINI_NATIVE_BASE_URL` | official OpenAI-compatible / v1beta | Gemini chat / native model-list bases. |
| `GEMINI_REQUEST_TIMEOUT_MS` | `120000` | Per-request Gemini timeout. |
| `BIO_CACHE_TTL_SECONDS` | `3600` | Scientific-host JSON cache TTL; `0` disables. |
| `BIO_CACHE_MAX_ENTRIES` | `200` | Scientific-host cache entry bound. |
| `NCBI_MIN_INTERVAL_MS` | `400` | Minimum serialized interval between NCBI E-utilities calls. |
| `PYMOL_URL` | `http://127.0.0.1:8765` | PyMOL render service endpoint; read at build time for the `/renders` rewrite. |
| `PYMOL_TOKEN` | empty | Optional shared secret for the PyMOL service; required on Render. |
| `DEMO_MODE` | `false` | `true` on Render free tier: one 640×480 render per request. |
| `PYMOL_TIMEOUT_MS` | `240000` | Timeout for PyMOL requests. |

Legacy OpenAI-compatible variables: `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`, optional
`LLM_HTTP_REFERER` and `LLM_APP_TITLE`. Leave unset unless needed.

## AI gateway and provider integrations

- **Gateway routing and selection** — requests use server-configured models only
  (`provider::model`); stale bare client ids resolve to the server default rather than forwarding
  arbitrary model names. Fallback happens only before any meaningful content/tool output; after a
  partial answer, errors are surfaced instead of mixing providers.
- **Ollama Cloud** — `web/lib/ollama-cloud.ts` remains the native client (`/chat` NDJSON, `/usage`
  key check, `/show` model capabilities) with its existing timeout, retry, error mapping and no-key-
  logging behavior.
- **OpenAI-compatible providers** — `web/lib/ai/openai-compatible.ts` adapts NVIDIA NIM, HF Router,
  Gemini's OpenAI-compatible endpoint and legacy `LLM_*` gateways with SSE parsing, reasoning fields,
  tool-call assembly, usage normalization, timeouts, bounded retries, malformed/empty-stream
  detection and credential redaction.
- **Optional ProteinMPNN** — `web/lib/tools/proteinmpnn.ts` calls the documented NVIDIA hosted
  BioNeMo NIM path for inverse folding, parses `mfasta`, attaches an `NVIDIA NIM` evidence record
  and labels results computational. It is not live-verified without an NVIDIA key; Boltz-2,
  OpenFold3, RFdiffusion and Evo 2 were investigated but are not integrated. Details and limitations
  are in [docs/BIOLOGICAL_MODEL_INTEGRATION.md](docs/BIOLOGICAL_MODEL_INTEGRATION.md).
- **Legacy adapter** — `web/lib/openai.ts` is kept unchanged for reference/backward compatibility;
  active gateway traffic for OpenAI-compatible providers uses `web/lib/ai/openai-compatible.ts`.

## Tests

```powershell
cd web
npm run lint
npm run build
cd ..

# Gateway protocol integration tests (local mock fixtures + temporary production app; no external
# calls or real keys; fixture text is protocol data only, NOT scientific results)
node scripts\test-gateway-fallback.mjs

# OpenAI-compatible tool-call bridge + live official RCSB PDB lookup + scientific-host cache
# (mock LLM fixture only; requires network and a web build)
node scripts\test-ai-gateway-tools.mjs

# Optional ProteinMPNN tool protocol/gating test (mock LLM + mock BioNeMo fixtures; live official
# RCSB backbone fetch; fixture sequence/scores are test data only, does NOT verify NVIDIA NIM access)
node scripts\test-proteinmpnn-protocol.mjs

# Live smoke against a running local app (credential-safe; prints no keys)
node scripts\test-ai-gateway.mjs --base=http://127.0.0.1:3000
# Optional live default-model chat; can return BLOCKED (e.g. Ollama 402) honestly
node scripts\test-ai-gateway.mjs --base=http://127.0.0.1:3000 --chat

# Existing provider/render checks
node --env-file=web\.env.local scripts\test-ollama-cloud.mjs
$env:APP_URL = "http://127.0.0.1:3000"; powershell -File scripts\test-render.ps1
```

`test-gateway-fallback.mjs` covers health, model listing, 402 primary failure fallback, malformed
and empty stream fallback, timeout fallback, all-provider failure SSE error, usage totals and HTTP
429 rate limiting. `test-ai-gateway-tools.mjs` covers OpenAI-compatible tool calling, live official
RCSB metadata/evidence, cache hits on a repeated lookup and provider usage totals.
`test-proteinmpnn-protocol.mjs` covers optional-tool gating, the documented ProteinMPNN request
schema, FASTA parsing/limitations and tool_call_id matching with clearly marked protocol fixtures.
`test-ai-gateway.mjs` covers `/api/health`, `/api/models`, `/api/usage` schemas, provider status and
optional live chat. Latest results and honest blockers are recorded in
[docs/PHASE-9-VALIDATION-REPORT.md](docs/PHASE-9-VALIDATION-REPORT.md).

## Cloud deployment (Render)

The demo runs as two Render free-tier web services:

1. the Next.js app on the AI gateway (default Ollama Cloud; optional NVIDIA/HF/Gemini keys are
   `sync: false` dashboard secrets);
2. a Docker service built from `services/pymol`, with `PYMOL_TOKEN` and a free plan.

`render.yaml` has been updated with gateway/optional provider env entries. **No production Render
deployment was triggered or verified by this work.** If your Render service is not automatically
blueprinted from `render.yaml`, add equivalent env vars in the dashboard and redeploy. Set
`PYMOL_URL` and the same `PYMOL_TOKEN` on the Next.js service, and redeploy with a cleared build
cache after changing `PYMOL_URL` (the `/renders/*` rewrite is built from that variable). Full
environment tables, verification commands, troubleshooting and rollback are in
[docs/DEPLOYMENT_GUIDE.md](docs/DEPLOYMENT_GUIDE.md); the older Ollama+PyMOL walkthrough remains in
[docs/RENDER-CLOUD-DEMO.md](docs/RENDER-CLOUD-DEMO.md).

## PyMOL service API

`POST /render`

```jsonc
{
  "source": "pdb:4HJO",              // or alphafold:P00533, or raw_pdb text
  "style": "cartoon",                // cartoon | ribbon | surface | sticks | ball-and-stick | spheres | lines
  "color": "spectrum",               // spectrum | chain | secondary | bfactor | grey | rainbow
  "views": "front",                  // front | profile | quad (4 angles)
  "background": "white",             // white | black | dark | grey | transparent
  "highlight_residues": ["A:731"],   // orange sticks + label target
  "highlight_ligands": true,         // emphasise drugs/cofactors
  "compare_with": "pdb:1M14",        // optional superposition partner
  "width": 1200, "height": 900
}
```

Returns `{ images: [{url, width, height, angle}], structure: {chains, ligands, counts}, spec }`.

Other endpoints: `GET /health`, `GET /info/{source}`, `GET /structure/{source}` (raw PDB text),
`POST /build`, `POST /model`.

## Repo layout

```
bioagent/
├── start.ps1                     # launcher (PyMOL + Next.js)
├── render.yaml                   # Render blueprint (Next.js gateway + PyMOL free services)
├── scripts/
│   ├── test-ai-gateway.mjs       # live gateway endpoint/chat smoke
│   ├── test-gateway-fallback.mjs # local mock-provider fallback/rate-limit tests
│   ├── test-ai-gateway-tools.mjs # tool bridge + live RCSB lookup + cache test
│   ├── test-proteinmpnn-protocol.mjs # optional ProteinMPNN protocol/gating test
│   ├── test-ollama-cloud.mjs     # Ollama Cloud smoke test
│   └── test-render.ps1           # PyMOL render smoke test
├── docs/                         # architecture, cost, biological-model, deployment, validation docs
├── services/pymol/
│   ├── server.py                 # FastAPI + PyMOL render pipeline
│   ├── Dockerfile                # Render / Cloud Run image (Xvfb + Mesa)
│   ├── requirements.txt
│   ├── cache/                    # downloaded coordinates (auto)
│   └── renders/                  # generated PNGs (served statically)
└── web/
    ├── app/api/chat/route.ts     # SSE agent endpoint with rate limiting
    ├── app/api/{render,structure,models,health,usage}/route.ts
    ├── lib/agent.ts              # system prompt + tool loop
    ├── lib/config.ts             # runtime provider / gateway / cache / PyMOL settings
    ├── lib/llm.ts                # gateway facade (backward-compatible exports)
    ├── lib/ollama-cloud.ts       # native Ollama Cloud client + error/retry handling
    ├── lib/ai/*.ts               # gateway, providers, OpenAI-compatible SSE, probes, usage, limits
    ├── lib/openai.ts             # optional legacy OpenAI-compatible adapter (reference)
    ├── lib/tools/*.ts            # database + structure + render + optional proteinmpnn tools
    └── components/               # Workspace, ChatPanel, Studio, MolecularViewer, EvidencePanel, ...
```

## Notes & limitations

- PyMOL is a process-wide singleton, so the render service serialises renders in a single worker
  thread. A quad render of a medium protein takes ~5 s.
- Structure coordinates are cached under `services/pymol/cache/`; delete it to force re-download.
- Renders accumulate in `services/pymol/renders/` — safe to clear.
- Ollama Cloud requires an active plan or usage credits. With zero credits, `/api/show` and
  `/api/usage` can succeed while `/api/chat` returns HTTP 402; the app surfaces that as a clear
  account/credits error. The current local account remained 402-blocked during validation.
- Optional NVIDIA, Hugging Face and Gemini chat paths were implemented and compile/test with local
  protocol fixtures, but live inference was not verified because no keys were present in the local
  environment. NVIDIA BioNeMo ProteinMPNN live access is likewise unverified.
- Review provider terms before production/commercial use. NVIDIA API Trial Service terms apply to
  free developer keys; Gemini free-tier content may be used to improve Google products; Hugging
  Face Free accounts do not include monthly Inference Providers credits per current docs.
- The app has no built-in user authentication and the rate limit/usage/cache are in-memory per
  process. Add authentication/proxy protections and shared storage if scaling before broad public
  use. `/api/usage` exposes provider/model names and counters, not keys.
- Render's free tier (512 MB) is sufficient for the Next.js app because inference is remote. PyMOL
  still runs in a separate free Docker service; `DEMO_MODE=true` keeps renders within its memory
  budget.
