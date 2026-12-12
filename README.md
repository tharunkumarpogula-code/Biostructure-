# BioStructure Agent

A locally-hosted AI agent for structural biology. Ask a question about a protein, gene or drug
target in plain language — the agent queries live biological databases, decides what structure to
show, and renders it **with PyMOL** next to an interactive 3D viewer.

It runs locally by default: a local LLM (Ollama), local database calls, local PyMOL rendering.
It can also run entirely in the cloud with a hosted OpenAI-compatible LLM (Groq or Gemini) and a
Dockerized PyMOL service on Render — see [docs/RENDER-CLOUD-DEMO.md](docs/RENDER-CLOUD-DEMO.md).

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
│  · Ollama/cloud chat + tool loop     │───────▶│  FastAPI + pymol-open-source  │
│  · 9 tools, dedupe + retry guards    │  HTTP  │  · downloads & caches PDBs    │
│  · streams text / tool / artifact    │        │  · ray-traces PNG views       │
└───────┬──────────────────────────────┘        └───────────────────────────────┘
        │ HTTPS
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
| `focus_structure` | — | Loads coordinates into the interactive viewer |
| `render_structure` | PyMOL | Ray-traced cartoon / surface / ligand-highlighted images |

Typical turn: *resolve entity → find experimental structure → load it in 3D → ray-trace it →
answer with identifiers cited*.

## Requirements

- Node.js 20+ (tested on 24)
- [uv](https://docs.astral.sh/uv/) (manages a Python 3.12 venv — `pymol-open-source` has no 3.13 wheels)
- [Ollama](https://ollama.com) with a tool-capable model (`qwen3.5:4b` works well and is the default)
- Internet access for the database APIs

## Setup

```powershell
# 1. Python render service
cd services\pymol
uv venv .venv --python 3.12
uv pip install --python .venv\Scripts\python.exe -r requirements.txt

# 2. Web app
cd ..\..\web
npm install
```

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

## Cloud demo (Render)

The demo runs as two Render web services:

1. the existing Next.js app, with `LLM_PROVIDER=openai` and Groq/Gemini credentials;
2. a Docker service built from `services/pymol`, with `PYMOL_TOKEN` and a free plan.

Set `PYMOL_URL` to the PyMOL service URL and redeploy the Next.js service with a cleared build
cache (the `/renders/*` rewrite is built from that variable). Full click-by-click instructions,
environment variables and free-tier notes are in
[docs/RENDER-CLOUD-DEMO.md](docs/RENDER-CLOUD-DEMO.md).

## Configuration

`web/.env.local`:

| Variable | Default | Meaning |
| --- | --- | --- |
| `OLLAMA_URL` | `http://127.0.0.1:11434` | Ollama endpoint |
| `OLLAMA_MODEL` | `qwen3.5:4b` | Default model (tool calling required) |
| `OLLAMA_THINK` | `false` | Set `true` to let reasoning models think before acting (slower) |
| `PYMOL_URL` | `http://127.0.0.1:8765` | Render service endpoint |
| `PYMOL_TOKEN` | empty | Optional shared secret for the PyMOL service |
| `LLM_PROVIDER` | inferred | `ollama` for local mode, `openai` for Groq/OpenRouter/Gemini-compatible APIs |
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
    ├── lib/llm.ts                # Ollama or OpenAI-compatible facade
    ├── lib/openai.ts             # Groq / Gemini / OpenAI adapter
    ├── lib/ollama.ts             # local LLM client
    ├── lib/tools/*.ts            # database + render tools
    └── components/               # Workspace, ChatPanel, Studio, MolecularViewer, ...
```

## Notes & limitations

- PyMOL is a process-wide singleton, so the render service serialises renders in a single worker
  thread. A quad render of a medium protein takes ~5 s.
- Structure coordinates are cached under `services/pymol/cache/`; delete it to force re-download.
- Renders accumulate in `services/pymol/renders/` — safe to clear.
- The 4B default model is chosen to fit on modest GPUs. Larger local models give better tool
  selection; cloud models in Ollama also work.
