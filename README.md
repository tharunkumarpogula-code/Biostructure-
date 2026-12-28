# BioStructure Agent

A locally-hosted AI agent for structural biology. Ask a question about a protein, gene or drug
target in plain language — the agent queries live biological databases, decides what structure to
show, and renders it **with PyMOL** next to an interactive 3D viewer.

It runs locally by default: the open-source GGUF model is loaded **inside the Next.js server** through
`node-llama-cpp`, so there is no cloud API and no separate Ollama service at request time. Database
calls and PyMOL rendering stay local too. An Ollama mode and a hosted OpenAI-compatible cloud mode
are also available — see [docs/RENDER-CLOUD-DEMO.md](docs/RENDER-CLOUD-DEMO.md).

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
│  · embedded llama.cpp / Ollama /     │───────▶│  FastAPI + pymol-open-source  │
│    OpenAI-compatible cloud chat      │  HTTP  │  · downloads & caches PDBs    │
│  · 10 tools, dedupe + retry guards   │        │  · ray-traces PNG views       │
│  · streams text / tool / artifact    │        └───────────────────────────────┘
└───────┬──────────────────────────────┘
        │ HTTPS (database APIs only)
        ▼
  UniProt · RCSB PDB · AlphaFold DB · NCBI Gene · InterPro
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
answer with identifiers cited*.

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
- About 6 GB of free RAM for the default 4B model, and enough disk for the GGUF file
- Internet access for the database APIs

Embedded mode does **not** require Ollama. Ollama is only used by the optional Ollama mode, or once
by the setup script to copy an already-downloaded model out of Ollama's store. The recommended model
is `qwen3.5:4b`: it runs the full multi-step agent loop reliably. `qwen2.5-coder:1.5b` is smaller,
but in testing it printed tool calls as text instead of calling them.

## Setup

```powershell
# 1. Python render service
cd services\pymol
uv venv .venv --python 3.12
uv pip install --python .venv\Scripts\python.exe -r requirements.txt

# 2. Web app
cd ..\..\web
npm install

# 3. Embedded model (one-time, about 2.5 GB)
cd ..
.\scripts\setup-embedded-model.ps1
```

The setup script copies `qwen3.5-4b.gguf` into `models/` from the local Ollama store if available.
The weights are gitignored. You can also point `EMBEDDED_MODEL_PATH` at any compatible GGUF file.

## Run

```powershell
.\start.ps1        # from the repo root: starts PyMOL service + Next.js + opens the browser
```

Or manually, in two terminals:

```powershell
cd services\pymol
.\.venv\Scripts\python.exe -m uvicorn server:app --host 127.0.0.1 --port 8765

cd web
npm run dev        # http://localhost:3000
```

Check both services are alive: `curl http://localhost:8765/health` and the pills in the app's top
bar should both be green.

## Embedded local model (default)

The project loads the GGUF file directly in the Next.js server process through
`node-llama-cpp`. At request time there is no Ollama service, no localhost model API and no cloud
API key: the model runs in the same Node process as the agent.

The weights live in `models/` and are **not committed to Git**. `start.ps1` runs
`scripts\setup-embedded-model.ps1`, which:

1. looks for `models/qwen3.5-4b.gguf`;
2. if it is missing, copies the model from the local Ollama store (the first `FROM` path in
   `ollama show --modelfile qwen3.5:4b`);
3. writes `LLM_PROVIDER=embedded`, `EMBEDDED_MODEL_PATH` and `EMBEDDED_MODEL_NAME` to
   `web\.env.local`.

The first chat request loads the model into RAM. It takes a few seconds and a few GB; later
requests reuse it. CPU inference is slower than a cloud API, but it is fully local and free.
On the test machine, a cold start plus the full EGFR multi-tool query took several minutes; a
simple chat after warm-up is much faster.

To use a different GGUF:

```powershell
# Copy a model you already have into the project
.\scripts\setup-embedded-model.ps1 -SourceFile C:\models\my-model.gguf

# Or point at an existing file without copying
# web\.env.local:
#   LLM_PROVIDER=embedded
#   EMBEDDED_MODEL_PATH=C:/models/my-model.gguf
#   EMBEDDED_MODEL_NAME=my-model
```

Embedded mode is configured for Qwen3.5's ChatML/`<tool_call>` format. A different model family
needs a matching chat wrapper in `web/lib/embedded-agent.ts`.

### Ollama alternative

If you prefer Ollama, run:

```powershell
.\scripts\ensure-local-model.ps1 -Model qwen3.5:4b
```

It starts Ollama, pulls the model if needed, and writes `LLM_PROVIDER=ollama` plus `OLLAMA_MODEL`
to `web\.env.local`. Restart the web app afterwards. The model picker lists every model Ollama
reports.

`qwen3.5:4b` is the recommended model for both modes. It searched UniProt, found PDB 4HJO, loaded
the 3D viewer, rendered the PyMOL image and wrote the answer in one test. `qwen2.5-coder:1.5b` is
smaller and faster, but a 1.5B model printed a tool call as a JSON code block instead of executing
it, so it is not recommended for the agent loop. `gemma4:12b` gives higher-quality prose but needs
about 10 GB of RAM and is slower on CPU.

For the cloud demo, leave `web\.env.local` alone: Render supplies its own environment variables,
so the deployed app keeps using OpenRouter while your PC uses the embedded model.

## Cloud demo (Render)

The demo runs as two Render web services:

1. the existing Next.js app, with `LLM_PROVIDER=openai` and OpenRouter credentials (or any
   OpenAI-compatible provider);
2. a Docker service built from `services/pymol`, with `PYMOL_TOKEN` and a free plan.

Set `PYMOL_URL` to the PyMOL service URL and redeploy the Next.js service with a cleared build
cache (the `/renders/*` rewrite is built from that variable). Full click-by-click instructions,
environment variables and free-tier notes are in
[docs/RENDER-CLOUD-DEMO.md](docs/RENDER-CLOUD-DEMO.md).

## Configuration

`web/.env.local`:

| Variable | Default | Meaning |
| --- | --- | --- |
| `LLM_PROVIDER` | `embedded` | `embedded` (GGUF inside Node), `ollama`, or `openai` (any OpenAI-compatible cloud API) |
| `EMBEDDED_MODEL_PATH` | `../models/qwen3.5-4b.gguf` | GGUF path, relative to `web/` or absolute |
| `EMBEDDED_MODEL_NAME` | `qwen3.5-4b` | Label shown in the model picker |
| `OLLAMA_URL` | `http://127.0.0.1:11434` | Ollama endpoint (Ollama mode only) |
| `OLLAMA_MODEL` | `qwen3.5:4b` | Ollama model (tool calling required) |
| `OLLAMA_THINK` | `false` | Set `true` to let reasoning models think before acting (slower) |
| `PYMOL_URL` | `http://127.0.0.1:8765` | Render service endpoint |
| `PYMOL_TOKEN` | empty | Optional shared secret for the PyMOL service |
| `LLM_BASE_URL` | empty | OpenAI-compatible endpoint, e.g. `https://openrouter.ai/api/v1` |
| `LLM_API_KEY` | empty | Cloud LLM key (server-side only) |
| `LLM_MODEL` | empty | Tool-capable cloud model, e.g. `openai/gpt-oss-120b` |
| `LLM_HTTP_REFERER` | `https://biostructure.onrender.com` | Optional OpenRouter attribution header |
| `LLM_APP_TITLE` | `BioStructure Agent` | Optional OpenRouter app title header |
| `DEMO_MODE` | `false` | `true` on Render free tier: one 640×480 render per request |

Models that don't advertise tool calling still work for chat but can't drive the tools — the model
picker flags them.

## Render service API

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

Other endpoints: `GET /health`, `GET /info/{source}`, `GET /structure/{source}` (raw PDB text).

## Repo layout

```
bioagent/
├── start.ps1                     # launcher
├── scripts/
│   ├── setup-embedded-model.ps1  # copy/verify the GGUF used by embedded mode
│   └── ensure-local-model.ps1    # optional Ollama mode
├── models/                       # local GGUF files (gitignored)
├── services/pymol/
│   ├── server.py                 # FastAPI + PyMOL render pipeline
│   ├── Dockerfile                # Render / Cloud Run image (Xvfb + Mesa)
│   ├── requirements.txt
│   ├── cache/                    # downloaded coordinates (auto)
│   └── renders/                  # generated PNGs (served statically)
└── web/
    ├── app/api/chat/route.ts     # SSE agent endpoint
    ├── app/api/{render,structure,models,health}/route.ts
    ├── lib/agent.ts              # system prompt + Ollama/cloud tool loop
    ├── lib/embedded-agent.ts     # embedded llama.cpp tool loop
    ├── lib/embedded.ts           # GGUF model lifecycle
    ├── lib/config.ts             # runtime provider / PyMOL settings
    ├── lib/llm.ts                # provider facade
    ├── lib/openai.ts             # OpenRouter / Groq / Gemini / OpenAI adapter
    ├── lib/ollama.ts             # optional local Ollama client
    ├── lib/tools/*.ts            # database + render tools
    └── components/               # Workspace, ChatPanel, Studio, MolecularViewer, ...
```

## Notes & limitations

- PyMOL is a process-wide singleton, so the render service serialises renders in a single worker
  thread. A quad render of a medium protein takes ~5 s.
- Structure coordinates are cached under `services/pymol/cache/`; delete it to force re-download.
- Renders accumulate in `services/pymol/renders/` — safe to clear.
- The default 4B model is chosen to fit in about 6 GB of RAM. Embedded CPU inference is slower than
  a cloud API; the first request also pays the model-load cost. Larger local models give better tool
  selection but need more RAM.
- Render's free tier cannot run embedded mode: 512 MB RAM is far below the model size. The cloud
  demo uses OpenRouter instead.
