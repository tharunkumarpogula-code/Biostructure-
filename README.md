# BioStructure Agent

An AI agent for structural biology. Ask a question about a protein, gene or drug target in plain
language — the agent queries live biological databases, decides what structure to show, and renders
it **with PyMOL** next to an interactive 3D viewer.

LLM inference runs through the **official Ollama Cloud API** (`https://ollama.com/api`). There is no
local model, no local Ollama server, no local GPU requirement and no downloaded model weights. The
Next.js server reads the Ollama Cloud key on the server side and streams answers and tool calls to
the browser.

![Structure studio](docs/structure-view.png)

*Left: streaming answer with the tool timeline. Right: PyMOL ray-traced EGFR kinase domain with
erlotinib highlighted, and the interactive viewer behind the "3D" tab.*

![Evidence cards](docs/evidence-view.png)

*Every UniProt / PDB / AlphaFold / InterPro record the agent consulted, with source links.*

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
┌──────────────────────────────────────┐        ┌───────────────────────────────┐
│  Agent runtime (Node, route handler) │        │  PyMOL render service         │
│  · Ollama Cloud native /api/chat     │───────▶│  FastAPI + pymol-open-source  │
│  · 10 tools, dedupe + retry guards   │  HTTP  │  · downloads & caches PDBs    │
│  · streams text / tool / artifact    │        │  · ray-traces PNG views       │
└───────┬──────────────────────────────┘        └───────────────────────────────┘
        │ HTTPS
        ├──────────────────────────────▶ Ollama Cloud (inference, server-side key)
        └──────────────────────────────▶ UniProt · RCSB PDB · AlphaFold DB · NCBI Gene · InterPro
```

## What the agent can do

| Tool | Database | Purpose |
| --- | --- | --- |
| `search_proteins` / `get_protein` | UniProt | Resolve a name/gene to an accession, function, sequence, linked PDBs |
| `search_structures` / `get_structure` | RCSB PDB | Full-text structure search, method, resolution, chains, ligands |
| `get_alphafold_model` | AlphaFold DB | Predicted models with pLDDT confidence when no experiment exists |
| `get_domains` | InterPro / Pfam | Domain architecture for highlighting sites |
| `search_genes` | NCBI Gene | Gene symbol, locus, summary |
| `build_structure` | ESM Atlas / AlphaFold / PyMOL | Builds a 3D model from a user-supplied molecule name + sequence (protein, peptide, DNA or RNA) |
| `focus_structure` | — | Loads coordinates into the interactive viewer |
| `render_structure` | PyMOL | Ray-traced cartoon / surface / ligand-highlighted images |

Typical turn: *resolve entity → find experimental structure → load it in 3D → ray-trace it →
answer with identifiers cited*. Retrieved database evidence, computational results and model
interpretation are kept distinct by the agent's system prompt.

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

- Node.js 20+ (tested on 24)
- [uv](https://docs.astral.sh/uv/) (manages a Python 3.12 venv — `pymol-open-source` has no 3.13 wheels)
- An Ollama Cloud API key from <https://ollama.com/settings/keys>
- Ollama Cloud usage credits or an active plan (inference returns HTTP 402 without them)
- A tool-capable Ollama Cloud model selected with `OLLAMA_MODEL`
- Internet access for Ollama Cloud, the database APIs and the coordinate hosts

No GPU, local Ollama installation or model file is needed.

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

Edit `web\.env.local` and set:

```dotenv
LLM_PROVIDER=ollama-cloud
OLLAMA_API_KEY=<your Ollama Cloud key>
OLLAMA_MODEL=<a tool-capable Ollama Cloud model>
OLLAMA_BASE_URL=https://ollama.com/api
OLLAMA_THINK=false
PYMOL_URL=http://127.0.0.1:8765
```

Never commit `web\.env.local` or put the key in any `NEXT_PUBLIC_*` variable. The browser never
receives it.

The model name is deployment configuration, not hardcoded. For example, `gpt-oss:120b` advertised
`completion`, `tools` and `thinking` through `/api/show` on Ollama Cloud. To check a model before
using it:

```powershell
$headers = @{ Authorization = "Bearer $env:OLLAMA_API_KEY" }
Invoke-RestMethod -Uri "https://ollama.com/api/show" -Method Post `
  -Headers $headers -ContentType "application/json" `
  -Body (@{ model = "gpt-oss:120b" } | ConvertTo-Json)
```

Pick a model whose `capabilities` include `tools`. A model without tool calling cannot run the
scientific workflows.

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

Check both services:

```powershell
curl.exe http://127.0.0.1:8765/health
curl.exe http://127.0.0.1:3000/api/health
```

`/api/health` returns a green `llm` lamp only when the key is accepted by Ollama Cloud's read-only
`/api/usage` endpoint and `OLLAMA_MODEL` is available via `/api/show`. It cannot know whether the
account has inference credits without making a billable chat request; an exhausted balance is
reported by `/api/chat` as a clear HTTP 402-style error.

## Configuration

`web/.env.local`:

| Variable | Default | Meaning |
| --- | --- | --- |
| `LLM_PROVIDER` | `ollama-cloud` | `ollama-cloud` (default) or `openai` for the optional OpenAI-compatible cloud fallback. Local provider names are no longer supported and fall through to Ollama Cloud. |
| `OLLAMA_API_KEY` | empty | Ollama Cloud API key, server-side only. Required. |
| `OLLAMA_MODEL` | empty | Ollama Cloud model name. Keep configurable; it must support tool calling. Required. |
| `OLLAMA_BASE_URL` | `https://ollama.com/api` | Native Ollama Cloud API base URL. A bare host gets `/api` appended. |
| `OLLAMA_THINK` | `false` | Send `think: false` to models that advertise `thinking`; set `true` only if you want slower reasoning output. |
| `OLLAMA_REQUEST_TIMEOUT_MS` | `120000` | Per-request timeout for Ollama Cloud. |
| `PYMOL_URL` | `http://127.0.0.1:8765` | PyMOL render service endpoint. Read at build time for the `/renders` rewrite. |
| `PYMOL_TOKEN` | empty | Optional shared secret for the PyMOL service. Required on Render. |
| `DEMO_MODE` | `false` | `true` on Render free tier: one 640×480 render per request. |
| `PYMOL_TIMEOUT_MS` | `240000` | Timeout for PyMOL requests. |

Optional legacy OpenAI-compatible cloud provider (not local; kept for backward compatibility):
`LLM_PROVIDER=openai`, `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`, and optional
`LLM_HTTP_REFERER` / `LLM_APP_TITLE`. Leave these unset to use Ollama Cloud.

## Ollama Cloud integration

`web/lib/ollama-cloud.ts` is a dedicated native Ollama Cloud client:

- `POST /chat` streams NDJSON (`text`, `thinking`, and tool calls) into the existing agent loop.
- `GET /usage` validates the bearer key without spending inference tokens.
- `POST /show` checks model availability and capabilities (`tools`, `thinking`).
- `GET /tags` is available for cloud model discovery; the app's model picker exposes the single
  server-configured `OLLAMA_MODEL` so switching models is an environment change, not a per-request
  secret or capability fan-out.
- Requests have configurable timeouts, AbortSignal support, up to two bounded retries with
  exponential backoff and `Retry-After` for transient 429/5xx/network failures, and no retry for
  invalid credentials, missing models, malformed responses or insufficient balance.
- Errors are mapped to safe messages for missing configuration, invalid credentials, unavailable
  models, rate limits/quotas, insufficient credits (HTTP 402), timeouts, network failures,
  malformed JSON/NDJSON and tool-argument JSON errors. Logs include operation/model/status but never
  the key, Authorization header or prompt text.
- All existing tool schemas, database tools, SSE events, artifacts and PyMOL flows are unchanged.

## Tests

There is no local-model test suite to preserve. The migration was validated with:

```powershell
cd web
npm run lint
npm run build
```

A cloud smoke-test script is provided at `scripts\test-ollama-cloud.mjs`:

```powershell
node --env-file=web\.env.local scripts\test-ollama-cloud.mjs
# Optional app check against a running server:
$env:APP_URL = "http://127.0.0.1:3000"
node --env-file=web\.env.local scripts\test-ollama-cloud.mjs
```

It checks `/usage` key validation, the configured model's `/show` capabilities, `/api/tags`, and a
minimal chat completion. A missing key is reported as skipped; HTTP 402 is reported as blocked
(account has no active plan/credits) rather than a pass. Use `scripts\test-render.ps1` for a PyMOL
render smoke test against a running app.

## Cloud deployment (Render)

The demo runs as two Render web services:

1. the Next.js app, using Ollama Cloud through `OLLAMA_API_KEY`, `OLLAMA_MODEL` and
   `OLLAMA_BASE_URL=https://ollama.com/api`;
2. a Docker service built from `services/pymol`, with `PYMOL_TOKEN` and a free plan.

Set `PYMOL_URL` and the same `PYMOL_TOKEN` on the Next.js service, and redeploy with a cleared build
cache after changing `PYMOL_URL` (the `/renders/*` rewrite is built from that variable). Full
click-by-click instructions, environment variables and free-tier notes are in
[docs/RENDER-CLOUD-DEMO.md](docs/RENDER-CLOUD-DEMO.md). Local and alternative deployment details are
in [docs/RUN-AND-DEPLOY.md](docs/RUN-AND-DEPLOY.md).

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
├── scripts/
│   ├── test-ollama-cloud.mjs     # Ollama Cloud smoke test
│   └── test-render.ps1           # PyMOL render smoke test
├── services/pymol/
│   ├── server.py                 # FastAPI + PyMOL render pipeline
│   ├── Dockerfile                # Render / Cloud Run image (Xvfb + Mesa)
│   ├── requirements.txt
│   ├── cache/                    # downloaded coordinates (auto)
│   └── renders/                  # generated PNGs (served statically)
└── web/
    ├── app/api/chat/route.ts     # SSE agent endpoint
    ├── app/api/{render,structure,models,health}/route.ts
    ├── lib/agent.ts              # system prompt + tool loop
    ├── lib/config.ts             # runtime provider / PyMOL settings
    ├── lib/llm.ts                # provider facade
    ├── lib/ollama-cloud.ts       # native Ollama Cloud client + error/retry handling
    ├── lib/openai.ts             # optional legacy OpenAI-compatible adapter
    ├── lib/tools/*.ts            # database + structure + render tools
    └── components/               # Workspace, ChatPanel, Studio, MolecularViewer, ...
```

## Notes & limitations

- PyMOL is a process-wide singleton, so the render service serialises renders in a single worker
  thread. A quad render of a medium protein takes ~5 s.
- Structure coordinates are cached under `services/pymol/cache/`; delete it to force re-download.
- Renders accumulate in `services/pymol/renders/` — safe to clear.
- Ollama Cloud requires an active plan or usage credits. With zero credits, `/api/show` and
  `/api/usage` can succeed while `/api/chat` returns HTTP 402; the app surfaces that as a clear
  account/credits error. Model availability and tool support should be checked with
  `scripts\test-ollama-cloud.mjs` after changing `OLLAMA_MODEL`.
- Render's free tier (512 MB) is sufficient for the Next.js app because inference is remote. PyMOL
  still runs in a separate free Docker service; `DEMO_MODE=true` keeps renders within its memory
  budget.
- The app has no user authentication. Add an access proxy/login before making it broadly public.
