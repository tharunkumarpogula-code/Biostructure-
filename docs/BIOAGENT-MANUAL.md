# BioStructure Agent — The Complete Manual

**Understand it · Run it · Rebuild it by hand · Deploy it for free**

Workspace described: `A:\PROJECT-V\bioagent`
Application: a structural-biology workbench (Next.js + Ollama Cloud + Python/PyMOL)

This is the single consolidated document. It combines the full project explanation, the
run guide, the by-hand workflow and the deployment guide in one place.

> **Multi-provider AI gateway update:** the app now runs through a provider-independent AI gateway
> (`web/lib/ai/`). Ollama Cloud is still the default; NVIDIA NIM, Hugging Face and Google Gemini are
> optional env-configured providers with bounded fallback, and optional hosted ProteinMPNN is
> available with an NVIDIA key. See [`CLOUD_AI_ARCHITECTURE.md`](CLOUD_AI_ARCHITECTURE.md),
> [`AI_PROVIDER_AND_COST_ANALYSIS.md`](AI_PROVIDER_AND_COST_ANALYSIS.md),
> [`BIOLOGICAL_MODEL_INTEGRATION.md`](BIOLOGICAL_MODEL_INTEGRATION.md) and
> [`DEPLOYMENT_GUIDE.md`](DEPLOYMENT_GUIDE.md) for current architecture, costs, models and setup.

> **Ollama Cloud migration:** LLM inference now runs exclusively through the official
> Ollama Cloud API (`https://ollama.com/api`) using the server-side `OLLAMA_API_KEY`,
> `OLLAMA_MODEL` and `OLLAMA_BASE_URL` variables. There is no local Ollama daemon, GGUF
> model, `node-llama-cpp` or GPU path. The Render Blueprint uses Ollama Cloud plus a
> Dockerized PyMOL service; see [`RENDER-CLOUD-DEMO.md`](RENDER-CLOUD-DEMO.md) and
> [`RUN-AND-DEPLOY.md`](RUN-AND-DEPLOY.md) for current instructions.

---

## Contents

**Part I — Orientation**
1. [What this project is](#1-what-this-project-is)
2. [The science in plain language](#2-the-science-in-plain-language)
3. [The software stack and why each piece exists](#3-the-software-stack-and-why-each-piece-exists)
4. [The processes and the architecture](#4-the-processes-and-the-architecture)
5. [The ten tools](#5-the-ten-tools)
6. [The central design idea](#6-the-central-design-idea)
7. [The full request flow](#7-the-full-request-flow)

**Part II — The code, file by file**
8. [Repository map](#8-repository-map)
9. [Root files](#9-root-files)
10. [The Python render service](#10-the-python-render-service)
11. [The web backend](#11-the-web-backend)
12. [The web frontend](#12-the-web-frontend)
13. [The design system](#13-the-design-system)
14. [Data contracts](#14-data-contracts)
15. [The agent loop in depth](#15-the-agent-loop-in-depth)
16. [One real query, event by event](#16-one-real-query-event-by-event)

**Part III — Run it**
17. [Prerequisites](#17-prerequisites)
18. [First-time install](#18-first-time-install)
19. [Configure Ollama Cloud](#19-configure-ollama-cloud)
20. [Start the application](#20-start-the-application)
21. [Verify it works](#21-verify-it-works)
22. [Stop it](#22-stop-it)
23. [Production mode locally](#23-production-mode-locally)
24. [Troubleshooting](#24-troubleshooting)

**Part IV — Do it by hand / rebuild it**
25. [Do the agent's job manually](#25-do-the-agents-job-manually)
26. [Render with PyMOL by hand](#26-render-with-pymol-by-hand)
27. [Rebuild the app from scratch](#27-rebuild-the-app-from-scratch)
28. [Build a version without an LLM](#28-build-a-version-without-an-llm)

**Part V — Deploy for free**
29. [What deployment actually requires](#29-what-deployment-actually-requires)
30. [Option A — Local + Cloudflare Tunnel](#30-option-a--local--cloudflare-tunnel)
31. [Option B — Vercel + Hugging Face + hosted LLM](#31-option-b--vercel--hugging-face--hosted-llm)
32. [Option C — Oracle Cloud Always Free VM](#32-option-c--oracle-cloud-always-free-vm)
33. [Option D — GitHub Codespaces](#33-option-d--github-codespaces)
34. [Hosts that are not a good fit](#34-hosts-that-are-not-a-good-fit)
35. [Environment variables](#35-environment-variables)
36. [Security checklist](#36-security-checklist)
37. [Deployment recommendation](#37-deployment-recommendation)

**Part VI — Reference**
38. [Why these choices were made](#38-why-these-choices-were-made)
39. [Limits, failure modes and quirks](#39-limits-failure-modes-and-quirks)
40. [Glossary](#40-glossary)
41. [Where to change things](#41-where-to-change-things)
42. [Command cheat sheet](#42-command-cheat-sheet)

---

# Part I — Orientation

## 1. What this project is

BioStructure Agent is a **local structural-biology workbench**. You ask a question in
plain English; a local language model decides which scientific databases to query; nine
tools fetch the data; a Python/PyMOL service renders publication-quality images; and a
Next.js/React interface streams the answer while showing the live 3D molecule, the
rendered plates, the database records, and a procedure log.

Example questions:

- *"Show me the EGFR kinase domain bound to erlotinib."*
- *"What does the SARS-CoV-2 main protease structure look like?"*
- *"Compare human and E. coli dihydrofolate reductase."*
- *"Where are the domains in BRCA1? Highlight the RING domain."*

Nothing is sent to a cloud AI provider. The language model runs on your machine. The
only internet traffic is ordinary HTTPS to UniProt, RCSB PDB, AlphaFold DB, NCBI Gene and
InterPro.

The workflow mirrors a scientist:

1. Identify the protein or gene.
2. Find experimental evidence (or a predicted model).
3. Inspect the structure.
4. Show it in 3D.
5. Render a still image.
6. Explain the result with cited identifiers.

---

## 2. The science in plain language

### 2.1 Proteins, residues, chains and ligands

A **protein** is a chain of amino acids. Its **sequence** is the order of those amino
acids, written one letter each (`MEEPQSDPSV...`). The sequence folds into a 3D shape, and
the shape determines what the protein does. A **structure** is the set of 3D coordinates
of every atom.

- A **residue** is one amino acid inside the chain.
- A **chain** is one continuous polymer (A, B, C...).
- A **ligand** is a small molecule bound to the protein: a drug, cofactor, or ion.
- **Erlotinib** is a lung-cancer drug that binds the ATP pocket of the EGFR kinase; the
  example question is about exactly that complex.

### 2.2 The five databases

| Database | What it holds | Why the agent uses it |
| --- | --- | --- |
| **UniProt** | Protein entries keyed by an **accession** (e.g. `P00533` for human EGFR): name, gene, organism, function, sequence, cross-references. | Resolve a name/gene to a canonical protein and find linked structures. |
| **RCSB PDB** | Experimentally determined structures keyed by a 4-character **PDB ID** (e.g. `1M17`): method, resolution, chains, ligands. | Find and show an experimentally observed structure. |
| **AlphaFold DB** | Predicted structures keyed by UniProt accession, with a confidence score called **pLDDT** (0–100; higher is better). | Provide a model when no experimental structure exists. |
| **NCBI Gene** | Gene records: symbol, full name, organism, chromosomal location, summary. | Start from a gene symbol when the user does not give a protein. |
| **InterPro / Pfam** | Domain and family annotations: which stretches of a protein form known functional modules. | Explain architecture and choose residue ranges to highlight. |

### 2.3 Swiss-Prot versus TrEMBL

UniProt has two quality tiers. **Swiss-Prot** entries are manually reviewed.
**TrEMBL** entries are automatic translations that have not been reviewed. The system
prompt and the UniProt tool prefer `reviewed:true` because reviewed entries are far more
reliable.

### 2.4 Resolution, X-ray, cryo-EM and NMR

**Resolution** (in Ångström, Å) describes how detailed an experimental map is. Smaller is
better: roughly 1.0–2.5 Å is high quality, 3–4 Å is lower. The agent reports the number
instead of guessing. It never invents resolutions, accessions, PDB IDs, pLDDT values or
residue numbers — that is a strict rule in the system prompt.

### 2.5 PyMOL versus NGL

Two rendering worlds are used on purpose:

- **NGL** is a JavaScript/WebGL viewer. It runs in the browser, redraws every frame, and
  lets you drag to rotate and scroll to zoom. It is the *interactive instrument screen*.
- **PyMOL** is a mature molecular-graphics program. Its `ray` command performs **ray
  tracing**, computing realistic lighting and shadows pixel by pixel. It produces a
  publication-quality still but takes seconds, so it cannot be the interactive viewer.
  It is the *camera that exposes photographic plates*.

That is why the interface has a live **Structure** tab and a **Plates** gallery: one is
real-time, the other is a high-quality still.

---

## 3. The software stack and why each piece exists

| Piece | Role |
| --- | --- |
| **Next.js 16** | Full-stack React framework. Serves the page and hosts `/api/*` route handlers. |
| **React 19** | Builds the UI from components and keeps it in sync with state. |
| **TypeScript** | JavaScript plus static types; catches mismatches in complex data. |
| **Tailwind CSS v4** | Utility-first CSS; classes like `flex`, `border`, `px-3` become styles. |
| **Node.js** | Runs the Next.js server and the agent/tool code. |
| **Ollama Cloud** | Hosted inference API at `https://ollama.com/api`; called server-side with a bearer key. No local runtime. |
| **FastAPI** | Python web framework used by the PyMOL service. |
| **PyMOL Open Source** | Headless molecular renderer; produces the PNG plates. |
| **httpx** | Async HTTP client used by the Python service to download coordinates. |
| **NGL** | WebGL molecular viewer used by the browser. |

Why this shape:

- **SSE, not WebSockets** — chat streaming is one-way server→client over ordinary HTTP;
  SSE needs no separate server and works with `fetch`.
- **Server-side proxies** — hide service URLs, avoid CORS, validate input, apply
  timeouts, and keep one browser origin.
- **A separate Python process** — PyMOL cannot run in Node, and a crash stays isolated.
- **One PyMOL worker** — PyMOL's global state is not thread-safe; serialisation is
  correctness, not laziness.
- **Configurable cloud model** — `OLLAMA_MODEL` selects a tool-capable Ollama Cloud model;
  no GPU or local weights are required, and the code does not hardcode a model.
- **JSON-schema tool calling** — the standard way to let a model request code execution
  safely.

---

## 4. The processes and the architecture

| Process | Port | Job |
| --- | --- | --- |
| **Ollama Cloud** | HTTPS 443 | Hosted inference API: `/api/chat`, `/api/usage`, `/api/show`, `/api/tags` |
| **PyMOL service** | 8765 | FastAPI wrapper around headless PyMOL: downloads, caches, inspects, renders |
| **Next.js app** | 3000 | Serves the UI and hosts the `/api/*` route handlers |

```
┌──────────────────────────────── Browser ────────────────────────────────┐
│  Next.js page (App Router)                                              │
│  ┌──────────────────────────┐   ┌────────────────────────────────────┐  │
│  │ ChatPanel                │   │ Studio                             │  │
│  │  · query composer        │   │  · Structure → NGL/WebGL viewer    │  │
│  │  · streaming answer      │   │  · Plates    → PyMOL PNG gallery   │  │
│  │  · procedure log         │   │  · Records   → database evidence   │  │
│  │  · model picker          │   │  · Procedure → tool timeline       │  │
│  └──────────────────────────┘   └────────────────────────────────────┘  │
│              │ POST /api/chat (SSE)        │ /api/structure, /api/render │
└──────────────┼─────────────────────────────┼─────────────────────────────┘
               ▼                             ▼
┌──────────────────────────────┐   ┌──────────────────────────────────────┐
│ Next.js route handlers       │   │ PyMOL service (FastAPI)              │
│  /api/chat                   │──▶│  /render, /info, /structure, /health │
│  /api/models, /api/health    │   │  downloads + caches coordinates      │
│  /api/render, /api/structure │   │  ray-traces PNGs                     │
└──────────────┬───────────────┘   └──────────────────┬───────────────────┘
               │ HTTP POST /api/chat                  │ HTTPS
               ▼                                      ▼
┌──────────────────────────────┐   ┌──────────────────────────────────────┐
│ Ollama (local LLM)           │   │ RCSB PDB files, AlphaFold DB files   │
│ tool-calling chat completion │   │ UniProt, NCBI, InterPro (via tools)  │
└──────────────────────────────┘   └──────────────────────────────────────┘
```

The browser talks **only** to Next.js. Next.js talks to Ollama and PyMOL. PyMOL talks to
the coordinate hosts. This avoids CORS and keeps service URLs private.

---

## 5. The ten tools

Ten tools, five databases: the database tools come in search/get pairs, plus structure
viewing, PyMOL rendering and sequence-based structure building.

| Tool | Database | What it does |
| --- | --- | --- |
| `search_proteins` | UniProt | Name/gene → reviewed protein entries with PDB links |
| `get_protein` | UniProt | One accession → function, sequence, PDB list, AlphaFold link |
| `search_structures` | RCSB PDB | Full-text structure search |
| `get_structure` | RCSB PDB | One PDB ID → title, method, resolution, chains, ligands |
| `get_alphafold_model` | AlphaFold DB | Predicted model + pLDDT confidence |
| `get_domains` | InterPro/Pfam | Domain architecture |
| `search_genes` | NCBI Gene | Gene symbol, location, summary |
| `build_structure` | ESM Atlas / AlphaFold / PyMOL | Builds a predicted or built 3D model from a supplied molecule name + sequence (protein, peptide, DNA, RNA) |
| `focus_structure` | — | Loads coordinates into the browser viewer |
| `render_structure` | PyMOL | Ray-traces PNG plates |

---

## 6. The central design idea

Every tool returns three different things:

```ts
{
  summary: string,          // one line for the human procedure log
  content: unknown,         // JSON sent back to the LLM so it can reason
  artifacts?: Artifact[]    // structure / render / evidence sent to the UI
}
```

- The **model** gets facts (`content`).
- The **human** gets a sentence (`summary`) and a picture (`artifact`).
- The browser never has to make the model describe an image; it receives the image URL
  directly.

Artifact kinds:

| Kind | Fields | Destination |
| --- | --- | --- |
| `structure` | `source`, `label`, `info?` | Structure tab / NGL viewer |
| `render` | `source`, `caption?`, `images`, `structure`, `spec` | Plates gallery |
| `evidence` | `record` | Records panel |

---

## 7. The full request flow

1. **`ChatPanel`** captures the query and calls `Workspace.send(text)`.
2. **`Workspace`** appends the user message and an empty assistant message, sets `busy`,
   and POSTs to `/api/chat`.
3. **`app/api/chat/route.ts`** creates a `ReadableStream` and calls `runAgent`.
4. **`lib/agent.ts`** builds `[systemPrompt, ...history]` and loops up to 7 rounds.
5. **`lib/llm.ts` → `lib/ollama-cloud.ts`** streams a chat completion from Ollama
   Cloud with the tool schemas and the server-side bearer key.
6. If the model returns **text**, the agent emits `text` events.
7. If it returns **tool calls**, the agent emits `tool_start`, runs the tool, emits
   `tool_end`, sends artifacts, and appends the tool result as a `tool` message.
8. The loop repeats until the model answers without tool calls, then emits `done`.
9. The route encodes each event as `data: <JSON>\n\n`.
10. **`Workspace`** decodes the stream, splits on blank lines, and updates React state.
11. On `done`, the client cancels the reader, `busy` becomes false, and the button
    returns to **RUN QUERY**.

Key client detail: network chunks do not align with event boundaries, so the code keeps
a text buffer and only parses complete `\n\n` blocks.

---

# Part II — The code, file by file

## 8. Repository map

```
bioagent/
├── start.ps1                     launcher
├── README.md                     project overview
├── docs/                         screenshots + this manual
├── services/pymol/
│   ├── server.py                 FastAPI + PyMOL render pipeline
│   ├── requirements.txt          pinned Python dependencies
│   ├── run.ps1                   uvicorn helper
│   ├── cache/                    downloaded coordinates (auto)
│   └── renders/                  generated PNGs (auto)
└── web/
    ├── app/
    │   ├── layout.tsx            root layout, fonts, metadata
    │   ├── page.tsx              renders Workspace
    │   ├── globals.css           design system
    │   ├── icon.svg              favicon
    │   └── api/
    │       ├── chat/route.ts     SSE agent endpoint
    │       ├── health/route.ts   service checks
    │       ├── models/route.ts   Ollama model list
    │       ├── render/route.ts   manual render proxy
    │       └── structure/route.ts raw coordinates for NGL
    ├── components/               Workspace, ChatPanel, TopBar, Studio,
    │                             MolecularViewer, RenderGallery,
    │                             EvidencePanel, ActivityPanel
    ├── lib/
    │   ├── agent.ts              system prompt + tool loop
    │   ├── ollama.ts             LLM client
    │   ├── types.ts              shared types
    │   └── tools/                nine database/render tools
    ├── next.config.ts            rewrites, Turbopack, caching
    ├── tsconfig.json             TypeScript config
    ├── eslint.config.mjs         lint rules
    ├── package.json              scripts + dependencies
    └── .env.local                service URLs and default model
```

---

## 9. Root files

### `README.md`

The human-facing overview: purpose, requirements, setup, run commands, configuration,
render-service API, and repo layout. Documentation, not executable code.

### `start.ps1`

A PowerShell launcher. It:

- computes the repository root from the script's own path;
- checks that the Python virtual environment exists, and prints setup instructions if
  not;
- installs npm dependencies if `node_modules` is missing;
- starts the PyMOL service in a new PowerShell window with
  `uvicorn server:app --host 127.0.0.1 --port 8765 --workers 1`;
- waits 3 seconds, starts `npm run dev` in another window;
- waits 8 seconds, opens `http://localhost:3000`;
- warns if `web\.env.local` has not been created (it must contain the Ollama Cloud settings).

`--workers 1` is mandatory because of PyMOL's global state.

### `.gitignore`

Excludes dependencies, build output, the Python virtual environment, the coordinate
cache, generated renders, and `.env.local`. Caches and generated images are disposable.

### `docs/`

Screenshots and this manual. The redesigned UI captures are `ui-redesign-*.png`.

---

## 10. The Python render service

### 10.1 `requirements.txt`

Pinned dependencies:

- `pymol-open-source` — the renderer. The pinned version supports Python 3.12; this is
  why the README insists on 3.12 instead of 3.13.
- `fastapi` — web framework.
- `uvicorn[standard]` — ASGI server.
- `httpx` — async HTTP client for downloads.
- `pydantic` — request validation and serialization.

Pinning makes installs reproducible.

### 10.2 `run.ps1`

A three-line convenience script that runs uvicorn from the virtual environment.
`start.ps1` uses the same command inline.

### 10.3 `cache/` and `renders/`

- `cache/` holds downloaded coordinates with deterministic names (`pdb_1M17.pdb`,
  `af_P00533.pdb`). Deleting it forces fresh downloads. Caching avoids re-downloading
  multi-megabyte files for every render.
- `renders/` holds generated PNGs. FastAPI mounts it at `/renders`, and the Next.js
  config rewrites the app's `/renders/*` to the service. Files accumulate and are safe
  to clear.

### 10.4 `server.py` — section by section

**Header and imports.** The docstring states the responsibilities. Standard-library
imports handle paths, hashing, JSON, regex, time, UUIDs, threading and typing.
Third-party imports are `httpx`, FastAPI, CORS middleware, response classes, static
files, and Pydantic.

**Paths and globals.**

```python
APP_DIR = Path(__file__).resolve().parent
CACHE_DIR = APP_DIR / "cache"
RENDER_DIR = APP_DIR / "renders"
CACHE_DIR.mkdir(exist_ok=True)
RENDER_DIR.mkdir(exist_ok=True)
```

`Path(__file__).resolve().parent` means "the folder this file lives in", regardless of
where Python was launched. The folders are created on import.

```python
_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="pymol")
_pymol_ready = False
_pymol_version = "unknown"
```

The single worker is the serialisation point. PyMOL starts lazily on the first request,
so importing the module is cheap and `/health` works before a render.

**Schemas.** Pydantic models define and validate the JSON body:

- `RenderRequest` fields: `source` (required), `style`, `color`, `background`, `views`,
  `width`, `height`, `highlight_residues`, `highlight_ligands`, `show_surface`,
  `transparent`, `label`, `compare_with`, `raw_pdb`, `ray`.
- `StructureRef` is a smaller source/format model.

`Literal[...]` types mean FastAPI rejects unknown styles or colours with a 422 instead
of passing garbage into PyMOL. `Field(default_factory=list)` avoids the classic Python
bug of sharing one mutable default list between requests.

**Caching.** `_cache_path(key, fmt)` hashes the key with SHA-1 and takes the first 16 hex
characters. Raw inline PDB text is cached by its content hash.

**Source parsing.** `parse_source("pdb:1abc")` returns `("pdb", "1ABC")`. It accepts
aliases (`rcsb`, `id`, `structure`, `af`, `uniprot`, `afdb`). A bare value matching
`\d[A-Za-z0-9]{3}` is treated as a PDB ID; anything else is treated as a UniProt
accession for AlphaFold.

**Downloading.** `download(client, url, dest)` is a no-op if the destination exists and
is non-empty. Otherwise it GETs the URL with redirects, turns 404 into a clean error,
raises on other HTTP failures, and writes the bytes.

**Resolving a structure.** `resolve_structure` handles three cases:

1. `raw_pdb` — write the text to a cache file.
2. `pdb` — try `https://files.rcsb.org/download/{ID}.pdb`; on failure, try the `.cif`
   variant. Some entries no longer have legacy PDB files.
3. `alphafold` — ask the AlphaFold API for metadata and a `pdbUrl`/`cifUrl`; if that
   fails, try the conventional URLs for model versions `v4`, `v6`, `v5`, `v3`.

It returns path, format, kind, id and source, so the PyMOL layer does not care where the
coordinates came from.

**PyMOL initialisation.** `_ensure_pymol()` imports PyMOL, calls
`pymol.finish_launching(["pymol", "-qc", "-Q"])` (quiet, no GUI), reinitialises, sets
`max_threads`, records the version, and sets the ready flag. It must run in the same
thread that will use `cmd` — the single worker.

**Safe setting helper.** `_set(key, value, selection="")` wraps `cmd.set` in
`try/except`. Different PyMOL builds support different settings; a missing setting should
not abort a good render.

**Residue selections.** `_residues_selection(["45", "A:67"])` builds
`("resi 45" or "(chain A and resi 67)")`. It validates each item with a regex and
returns `None` for anything unparseable instead of interpolating arbitrary text into
PyMOL's command language. That is a small but important security measure.

**Structure facts.** `_structure_info(cmd)` bridges 3D back to metadata:

- gets FASTA sequences with `cmd.get_fastastr("polymer")` and parses per-chain sequences;
- counts C-alpha atoms per chain for residue counts;
- walks `not polymer and not solvent` atoms to find ligands, de-duplicating by
  `(chain, residue name, residue number)` and skipping common ions (`NA`, `ZN`, `MG`...);
- returns chain count, residue count, atom count and ligands.

This feeds the UI's "1 chain · 278 res" chips and the evidence cards.

**Applying a render spec.** `_apply_spec(cmd, req, obj, slot)` translates the request
into PyMOL commands:

- `cartoon`/`ribbon` → `show cartoon` (thinner tubes for ribbon);
- `surface` → `show surface`, high quality, no shadows;
- `sticks` → `show sticks`;
- `ball-and-stick` → sticks plus small spheres;
- `spheres` → spheres with a larger scale;
- `lines` → wireframe;
- optional translucent surface on top.

Then it colours:

- `spectrum` → `cmd.spectrum("count", "rainbow", ...)`;
- `chain` → a fixed eight-colour palette, offset by slot;
- `secondary` → red helices, yellow sheets, green loops;
- `bfactor` → blue-white-red by B-factor (used for AlphaFold pLDDT);
- `grey` / `none`.

Ligand highlighting selects organic, non-solvent atoms, shows yellow sticks, and uses
`cmd.util.cnc` for chemically sensible colours. Residue highlighting paints orange
sticks and creates a named selection `__hl`.

**The render worker.** `_render_sync(jobs, resolved)`:

- initialises and resets PyMOL;
- sets anti-aliasing, ambient/direct/reflected light, specular highlights, two lights,
  shadows and cartoon smoothing;
- chooses the background and whether it is opaque (for transparency);
- loads the primary file as `target`, applies the spec;
- if `compare_with` is present, loads the second file as `mobile`, tries `cmd.super`,
  colours it cyan, and shows it as a translucent cartoon;
- hides solvent, orients and zooms;
- computes angles: front `[0]`, profile `[90]`, quad `[0, 90, 180, 270]`;
- for each angle, optionally turns the camera, writes a uniquely named PNG, and records
  URL, size, label and angle;
- collects structure info and adds source/id/kind/version/time/style/colour/objects/title.

`cmd.png(..., ray=1)` is the expensive ray-traced write. Width and height are clamped to
sane bounds so a model cannot request a 20,000-pixel image.

**FastAPI app.** `app = FastAPI(...)`, permissive CORS (fine on localhost, not for a
public server), and `app.mount("/renders", StaticFiles(...))`.

**Endpoints.**

- `GET /health` → status, whether PyMOL initialised, and its version. The green PyMOL
  lamp comes from this.
- `POST /render` → resolves coordinates (plus optional comparison), runs `_render_sync`
  on the executor, returns `{ images, structure, spec }`. PyMOL errors become HTTP 500.
- `GET /structure/{source}` → resolves and returns raw coordinate text. NGL loads this.
- `GET /info/{source}` → loads the file just long enough to inspect chains, ligands and
  counts, then returns JSON. `focus_structure` calls this.
- The `if __name__ == "__main__"` block runs uvicorn directly.

---

## 11. The web backend

### 11.1 `package.json`

Scripts:

- `dev` → `next dev` (development server, hot reload, Turbopack);
- `build` → `next build`;
- `start` → `next start`;
- `lint` → `eslint`.

Dependencies and why:

- `next`, `react`, `react-dom` — framework and UI runtime;
- `ngl` — WebGL molecular viewer;
- `react-markdown`, `remark-gfm` — render the model's Markdown safely;
- `lucide-react` — icon set;
- `clsx` — tiny class-name helper.

Dev dependencies: TypeScript, Tailwind v4 and its Turbopack loader, ESLint and the
Next.js lint config, and Node/React type packages.

### 11.2 `next.config.ts`

- `cacheComponents` and `partialPrefetching` opt into Next 16 caching/prefetch behaviour;
  they do not change application logic.
- `devIndicators: false` hides the development overlay in screenshots.
- `turbopack.rules` wires Tailwind's Turbopack loader for `*.css`.
- `rewrites()` maps `/renders/:path*` to `${PYMOL_URL}/renders/:path*`. This is how
  `<img src="/renders/abc.png">` reaches the Python service without exposing port 8765
  to the browser and without CORS.

### 11.3 `tsconfig.json`

Standard Next.js TypeScript configuration: strict mode, bundler resolution, `@/*` path
alias to the web root, JSX for React, no emit, incremental cache. Strict mode is why the
code annotates types carefully.

### 11.4 `.env.local`

Server-side configuration:

```dotenv
LLM_PROVIDER=ollama-cloud
OLLAMA_API_KEY=<your Ollama Cloud key>
OLLAMA_MODEL=<a tool-capable Ollama Cloud model>
OLLAMA_BASE_URL=https://ollama.com/api
OLLAMA_THINK=false
OLLAMA_REQUEST_TIMEOUT_MS=120000
PYMOL_URL=http://127.0.0.1:8765
```

Because these are not prefixed with `NEXT_PUBLIC_`, they are read only on the server.
`OLLAMA_API_KEY` must never be committed, logged or exposed to the browser. Optional legacy
OpenAI-compatible variables (`LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`) are only used when
`LLM_PROVIDER=openai` is set explicitly.

### 11.5 `eslint.config.mjs`

Composes Next's Core Web Vitals and TypeScript rules and ignores build output. Linting
is not required at runtime, but keeps the codebase consistent.

### 11.6 `AGENTS.md`

Auto-generated/updated by Next.js 16's agent tooling. It warns that this Next version has
breaking changes and points to bundled docs. It is not part of the runtime.

### 11.7 `app/layout.tsx`

The root layout:

- imports three fonts through `next/font/google` — IBM Plex Sans (UI), IBM Plex Mono
  (data/labels), Source Serif 4 (display and answer prose). `next/font` self-hosts them
  at build time, so there is no runtime request to Google and no layout shift;
- exposes them as CSS variables;
- exports page metadata and a theme colour;
- wraps every page in `<html lang="en">` and a full-height `<body>` with
  `overflow-hidden`.

### 11.8 `app/page.tsx`

Five lines. It imports `Workspace` and renders it. In the App Router this is a Server
Component by default; it hands off to the client component.

### 11.9 `app/api/chat/route.ts`

The SSE endpoint:

- `maxDuration = 300` allows up to 300 seconds.
- Parses JSON, filters history to valid user/assistant strings, rejects empty history.
- Creates an `AbortController` and a `ReadableStream`.
- `send(event)` encodes `data: JSON\n\n`.
- Runs `runAgent`. On error it emits `error` and `done`. In `finally` it closes the
  stream.
- `cancel()` aborts the agent if the browser disconnects.
- Returns the stream with `Content-Type: text/event-stream`, no caching, keep-alive, and
  `X-Accel-Buffering: no`.

### 11.10 `app/api/models/route.ts`

Calls `listModels()` and returns `{ models, defaultModel, provider }`. For Ollama Cloud it
validates `OLLAMA_API_KEY` through read-only `/api/usage`, then probes the configured
`OLLAMA_MODEL` through `/api/show` and exposes that single model with `supportsTools`.
On failure it returns 200 with an empty list and an `error` string, so the page still
loads. The route awaits `connection()` so Next.js does not call the cloud at build time.

### 11.11 `app/api/health/route.ts`

Runs the Ollama Cloud check (key validation via `/api/usage`, model availability and
tool capability via `/api/show`) and the PyMOL `/health` check with bounded timeouts, then
returns `{ llm, pymol, ready }`. The top bar polls this every 25 seconds. The route awaits
`connection()` so health is checked at request time, not during static generation. A green
LLM lamp confirms credentials and model availability; it cannot detect an exhausted credit
balance without a billable chat request, so HTTP 402 is reported clearly by `/api/chat`.

### 11.12 `app/api/render/route.ts`

The manual "Expose plate" endpoint. It validates `source`, merges the request over
defaults (`cartoon`, `spectrum`, white, front, 1200×900, ray), and proxies to the Python
service with a 240-second timeout. Upstream status and JSON pass through; network
failures become 502.

### 11.13 `app/api/structure/route.ts`

Serves raw coordinates to NGL. It validates `source` with
`^[a-zA-Z]+:[A-Za-z0-9_-]+$` (only `kind:identifier` forms), fetches
`PYMOL_URL/structure/{source}`, and returns `text/plain` with a one-hour cache header.
The validation prevents the proxy from fetching arbitrary URLs.

### 11.14 `lib/types.ts`

The shared vocabulary:

- `Database` — union of the five source names.
- `EvidenceRecord` — one catalog card.
- `ChainInfo`, `LigandInfo`, `StructureInfo` — structure metadata.
- `RenderImage`, `RenderSpec` — one PNG and its settings.
- `Artifact` — discriminated union of `render`, `structure`, `evidence`; `kind` tells the
  UI which panel to update.
- `ToolTrace` — one procedure step: id, name, title, args, status, summary, duration,
  start time.
- `AgentEvent` — the SSE protocol: `status`, `text`, `thinking`, `tool_start`,
  `tool_end`, `artifact`, `error`, `done`.
- `ChatMessage`, `ModelInfo` — UI state.

Discriminated unions make the compiler force you to handle each artifact kind correctly.

### 11.15 `lib/ollama-cloud.ts` (and the `lib/llm.ts` facade)

The native Ollama Cloud client:

- Reads `OLLAMA_API_KEY`, `OLLAMA_MODEL`, `OLLAMA_BASE_URL`, `OLLAMA_THINK` and
  `OLLAMA_REQUEST_TIMEOUT_MS` from the server-side configuration. `LLM_PROVIDER` defaults
  to `ollama-cloud`; local provider names are no longer supported.
- Sends `Authorization: Bearer <key>` to `${OLLAMA_BASE_URL}/chat`, `/show`, `/tags` and
  `/usage`. `/show` and `/tags` are public metadata endpoints, so health and model listing
  validate the key with authenticated, read-only `/usage` first.
- `normalizeToolCalls` accepts arguments as an object or a JSON string and always returns
  an object; malformed JSON is surfaced as a tool argument error so the agent can recover.
- `supportsThinking` probes `/api/show` once per model and caches whether the model
  advertises thinking; when supported, `think` is disabled by default via `OLLAMA_THINK`.
- `streamChat` POSTs to `/chat` with `stream: true`, `tools`, and temperature `0.15` /
  top_p `0.9`. It parses NDJSON incrementally, accumulates tool calls (object or chunked
  string arguments), detects malformed/empty streams and yields text/thinking/tool chunks.
- Uses bounded retries (two retries, exponential backoff with `Retry-After`) only for
  transient 429/5xx/network failures. It does not retry 401/402/403, missing models,
  malformed responses or invalid requests.
- Maps failures to safe messages for missing config, authentication, model availability,
  quota/usage limits, HTTP 402 insufficient credits, rate limits, timeouts, network errors,
  malformed JSON/NDJSON and tool-call failures. Logs contain operation, model, status,
  attempt and timeout only; the API key, Authorization header and prompt text are never
  logged.
- `listModels` validates the key with `/usage`, then probes only the configured
  `OLLAMA_MODEL` via `/show` and returns it with `supportsTools`. It deliberately does not
  fan out capability probes to every cloud model; change `OLLAMA_MODEL` to switch models.
- `lib/llm.ts` dispatches to this client by default and retains `lib/openai.ts` only as
  an optional explicitly configured non-local compatibility fallback.

### 11.16 `lib/agent.ts`

The orchestration layer: the system prompt and `runAgent`.

The prompt is long because small models need explicit rules:

- never invent accessions, PDB IDs, resolutions, pLDDT values or residue numbers;
- identify the entity first, then find a structure, then show it;
- always call `focus_structure` before `render_structure`;
- render defaults: cartoon + spectrum, chain colours for repeated chains, highlight
  ligands for drugs, surface only for pockets, at most two renders per turn;
- use AlphaFold only when no experimental structure exists, and say it is predicted;
- cite identifiers inline, never repeat an identical tool call, and always finish with a
  written answer.

`runAgent`:

- builds `[system, ...history]`;
- keeps an `attempted` map from a call signature (`name + JSON args`) to its previous
  summary, preventing duplicate calls;
- loops up to `MAX_ROUNDS = 7`;
- streams one completion per round, emitting `text` and `thinking` deltas;
- if there are no tool calls, emits `done` and returns;
- otherwise appends the assistant's tool-call message, then executes each call:
  - duplicates emit a failed pair and a tool message telling the model to change
    approach;
  - unknown tools fail cleanly;
  - successful tools emit `tool_end`, then artifacts, then append the JSON result
    (truncated to 12,000 characters) as a `tool` message;
  - thrown errors become a failed step and an error tool message, so the model can
    recover;
- if all 7 rounds are used, emits a short limit note and `done`.

The 12,000-character cap protects the context window. The duplicate map protects against
a common small-model failure: calling the same search forever.

### 11.17 `lib/tools/shared.ts`

- `ToolResult` = `{ summary, content, artifacts? }`.
- `ToolDefinition` = `{ name, description, parameters, run }`.
- `fetchJson` wraps `fetch` with an `Accept` header, a `User-Agent`, JSON content type
  when there is a body, `cache: "no-store"`, and `AbortSignal.timeout(...)`. On a
  non-OK response it throws a readable message with host, status and body excerpt.
- `evidence(record)` wraps a record in an evidence artifact with a deterministic id.
- `str`, `num`, `truncate`, `errMessage` are coercion/formatting helpers.

### 11.18 `lib/tools/index.ts`

- imports all ten tools and exports `TOOLS`;
- builds `TOOL_MAP` for name → implementation;
- builds `TOOL_SCHEMAS` in the exact JSON-Schema shape Ollama Cloud expects;
- `toolTitle(name, args)` produces the short labels used in the procedure log.

### 11.19 `lib/tools/uniprot.ts`

- Interfaces mirror the parts of UniProt JSON the app uses.
- `proteinName`, `geneSymbol`, `pdbRefs`, `alphafoldRef`, `functionText` extract nested
  fields defensively.
- `uniprotRecord` turns an entry into an evidence card.
- `searchProteins` builds
  `(${query}) AND (organism_name:"...") AND (reviewed:true)`, requests
  `format=json&size=N`, and returns accession, name, gene, organism, length, PDB IDs and
  AlphaFold availability, with up to three evidence cards.
- `getProtein` fetches one entry and returns function, subcellular location, keywords,
  up to 12 PDB structures, AlphaFold availability, a sequence preview, and a `nextStep`
  hint that tells the model exactly what to do next. That hint is prompt engineering at
  the moment of need.

### 11.20 `lib/tools/pdb.ts`

- Uses the RCSB search API and the RCSB GraphQL data API.
- `ENTRY_FIELDS` selects title, method, resolution, polymer entities (organism,
  sequence) and non-polymer entities (ligands).
- `summarizeEntry` flattens that; `pdbRecord` makes an evidence card.
- `entriesByIds` batches several IDs into one GraphQL request.
- `searchStructures` sends a full-text query ANDed with an experimental-methodology
  filter. If that fails, it retries with plain full text. It then fetches full metadata
  for the returned IDs and attaches evidence cards.
- `getStructure` validates `^[0-9A-Z]{4}$`, fetches the entry, and returns details plus a
  `nextStep` hint.

### 11.21 `lib/tools/alphafold.ts`

Calls `https://alphafold.ebi.ac.uk/api/prediction/{accession}`. It reads the first
model, converts mean pLDDT into a confidence label (≥90 very high, ≥70 confident, ≥50
low, otherwise very low), and returns the source string `alphafold:ACCESSION`, mean
pLDDT, residue count and a link, plus one evidence card.

### 11.22 `lib/tools/gene.ts`

Two NCBI E-utilities calls:

1. `esearch.fcgi` with `db=gene`, JSON, `retmax=3`, relevance sorting, and a term built
   from `(query[Gene Name] OR query[All Fields])` plus an optional `[Organism]` filter.
2. `esummary.fcgi` for the returned IDs.

It returns gene ID, symbol, name, organism, location, aliases and a truncated summary,
plus up to two evidence cards and a hint to feed the symbol into `search_proteins`.

### 11.23 `lib/tools/interpro.ts`

Calls `/entry/all/protein/uniprot/{accession}/?page_size=N` and returns accession, name,
type, source database and member databases, with up to two evidence cards. The model
uses this for domain architecture and residue-range choices.

### 11.24 `lib/tools/structure.ts`

The bridge to the Python service:

- `normalizeSource` accepts `1M17`, `pdb:1M17`, or an accession and returns a canonical
  `pdb:`/`alphafold:` string.
- `asList` accepts an array or a comma/semicolon-separated string.
- `BASE_SPEC` lists allowed styles, colours, views and backgrounds.
- `normalizeStyle` and `normalizeColor` map synonyms (`sticks`, `licorice`, `cpk`,
  `gray`...) to canonical values. Models are inconsistent, so normalising is essential.
- `focusStructure` calls `/info/{source}` (ignoring failure), then emits a `structure`
  artifact with source, label and optional metadata.
- `renderStructure` builds the full payload, uses 1200×900 for single views and 1000×750
  for quad, enables ray tracing, calls `/render` with a 240-second timeout, and emits one
  `render` artifact containing all images and structure info.
- `structureInfoFromService` and `formatResolution` are small helpers.

---

## 12. The web frontend

All components except `page.tsx` and `layout.tsx` are client components
(`"use client"`) because they use hooks, browser APIs or event handlers.

### 12.1 `Workspace.tsx` — the state owner

This parent owns nearly all state and coordinates the panels.

State:

- `messages` — chat log.
- `busy` — whether a turn is running (drives HALT/RUN QUERY).
- `toast` — transient notice.
- `tab` — visible studio panel.
- `source`, `label`, `structure` — currently mounted model.
- `renders` — up to 8 render artifacts.
- `evidence` — de-duplicated records.
- `steps` — current turn's tool trace.
- `thinking` — optional reasoning text.
- `rendering` — manual render in progress.
- `models`, `model`, `health`, `mobile` — header/layout state.

Refs:

- `abortRef` — current `AbortController`.
- `stepsRef` — synchronous trace copy so streaming updates never read stale state.
- `tabPinned` — true once the user clicks a tab, so automatic switching stops for the
  rest of the turn.

Bootstrap effect:

- fetches `/api/models`, restores the last model from `localStorage` if it still exists,
  otherwise uses the server default;
- defines `checkHealth`, runs it immediately and every 25 seconds;
- cleanup clears the interval and aborts any in-flight request.

Other effects persist the chosen model and auto-dismiss toasts after 6 seconds.

`handleTab` sets the pinned flag. `addEvidence` avoids duplicates by database + id.
`applyArtifact` is the artifact reducer: structure sets source/label/info and switches to
Structure unless pinned; render prepends to the gallery and switches to Plates unless
pinned; evidence adds a record. `patchMessage`, `pushStep` and `updateStep` update the
assistant message and trace together.

`send` is the client half of the streaming protocol:

- gate on `busy`;
- create user and assistant messages;
- build history from previous messages plus the new user message (role + content only);
- append both messages, set busy, clear trace and thinking;
- fetch `/api/chat` with the abort signal;
- read the body, decode bytes, buffer text, split on `\n\n`, parse `data:` lines;
- update state per event type;
- on `done`, cancel the reader and break;
- on abort, keep partial text or show "Stopped.";
- on other errors, show a friendly message;
- in `finally`, clear busy and the abort ref.

The buffer matters: network chunks do not align with event boundaries. A chunk may
contain half an event or three events. The incomplete tail stays in `buffer`.

`stop` aborts the controller. `newChat` aborts, clears all state, and resets the tab and
mobile pane. `manualRender` posts to `/api/render` with the current source and chosen
style, prepends the artifact, and pins Plates.

The JSX is a full-height flex column: `TopBar`, then a flex row with the chat column
(fixed width on large screens, full width and toggleable on mobile) and the studio
column. A fixed toast sits at the bottom right.

### 12.2 `ChatPanel.tsx`

- Holds the textarea value locally.
- Auto-scrolls to the bottom when messages or busy change.
- Auto-grows the textarea up to 160 px.
- `submit` trims, ignores empty/busy input, clears the box, and calls `onSend`.
- Enter sends; Shift+Enter inserts a newline.
- The empty state is the "specimen intake" card with four example buttons.
- With messages, a sticky "Query log · session 01" header shows the entry count.
- A user query renders as a brass-left-border note; an assistant response renders a
  collapsible procedure log, Markdown content, a pending indicator, and an error block.
- The composer footer shows the model, HALT while busy, and RUN QUERY when idle. The
  keyboard hint is hidden on small screens.

`Message` sums tool durations, formats milliseconds/seconds, and renders Markdown with
`ReactMarkdown` + `remark-gfm`.

### 12.3 `TopBar.tsx`

- Dark top rule, seal logo, wordmark and LOCAL stamp.
- Two status lamps (Ollama, PyMOL), hidden below the medium breakpoint. `health === null`
  means checking.
- Model `<select>` from `/api/models`; a saved model not in the list is still shown;
  models without tools get "(no tools)" and an amber LED.
- New query button (icon-only on mobile).
- Mobile chat/studio toggle, hidden on large screens.

### 12.4 `Studio.tsx`

- Defines four tabs and their icons.
- Counts renders, evidence and steps.
- Renders a ledger-style tab bar with two-digit numbers, icons, labels, count badges and
  an active underline. A spinner shows during manual rendering.
- Mounts only the active panel, so the WebGL viewer does not run while hidden; switching
  away and back recreates the NGL stage, so camera state resets.
- Each panel sits in a bordered, scrollable container.

### 12.5 `MolecularViewer.tsx`

- NGL is imported dynamically inside an effect, so it never runs during server-side
  rendering.
- Creates one `NGL.Stage` with a dark background, tooltip, tuned lighting and fog.
- Enables spin and stores the stage in a ref.
- A `ResizeObserver` calls `stage.handleResize()` inside `requestAnimationFrame`. This
  fixes the classic "canvas is 1×1" problem when a panel is revealed after mount (mobile
  and tab switches).
- `applyRepresentation` removes old representations and adds the chosen one for
  `polymer`, plus ball-and-stick for `hetero and not water` so ligands stay visible.
- The source effect removes old components, loads `/api/structure?source=...`, applies
  the style, frames with `autoView`, and restores spin. A `cancelled` flag prevents old
  loads from overwriting new ones.
- Separate effects restyle without reloading and toggle spin.
- Controls: reset camera, fullscreen, pause/play spin.
- HUD: corner marks, source chip (`pdb / 1M17`), label, chain/residue chips, loading
  overlay, error banner, bottom control strip.
- Empty state: "No specimen mounted".
- Cleanup disposes the stage.

The `any` types around NGL are isolated in this file behind an ESLint disable comment
because NGL ships loose types.

### 12.6 `RenderGallery.tsx`

- Empty state explains that PyMOL images will appear and, if a structure is loaded,
  offers a manual exposure form: style select, ligand checkbox, "Expose plate".
- With renders, a responsive one/two-column grid. Each card shows the first image, a
  "Plate 01" label, a "N views" badge when applicable, the caption/title, source,
  residue count, and chips for style/colour/ligands/chain count.
- Clicking opens a modal with a large image, previous/next arrows, thumbnails, a download
  link, and metadata.
- Uses plain `<img>` because the PNGs are generated at runtime and served through a
  rewrite; Next's image optimiser is unnecessary.

### 12.7 `EvidencePanel.tsx`

- Empty state explains what will be filed.
- Each record is a card: database stamp with a coloured LED, record number and id, title,
  subtitle, two-column field grid, and an external link.
- `DB_STYLES` maps each database to a badge/dot colour.

### 12.8 `ActivityPanel.tsx`

- Empty state, with different text while busy.
- Header with completion count.
- Collapsible "Scratchpad" for reasoning text.
- Vertical timeline with a coloured node per step (brass running, green ok, oxblood
  error), a tool icon, title, summary and formatted duration.

### 12.9 `app/icon.svg`

The favicon: an atom-in-a-seal mark matching the wordmark.

---

## 13. The design system

`app/globals.css` defines the whole laboratory aesthetic.

- `@import "tailwindcss"` loads Tailwind v4.
- `@theme inline` defines custom colours and font variables so utilities like `bg-paper`,
  `text-ink`, `border-rule`, `bg-lab-green` exist. Palette: archival paper, ink, brass,
  lab green, cobalt, oxblood, and indicator-lamp colours.
- `body` paints the paper background plus a faint 28 px grid with layered gradients.
- Thin custom scrollbars.
- `@layer components` holds reusable classes: `.lab-label`, `.lab-stamp`, `.lab-panel`,
  `.seal`, `.led` variants, `.plate-mat`, `.instrument-grid`, `.animate-rise`,
  `.thinking-dot`, `.skeleton`.
- `.chat-md` styles Markdown answers: serif type, gold em-dash bullets, code styling,
  link colours.
- Keyframes define rise, shimmer and breathing animations.

Putting custom classes in `@layer components` lets Tailwind utilities override them when
needed, which is the expected cascade order.

---

## 14. Data contracts

### 14.1 SSE events

| `type` | Fields | Meaning |
| --- | --- | --- |
| `status` | `message` | Optional progress note (currently unused by the UI). |
| `text` | `delta` | Append this fragment to the answer. |
| `thinking` | `delta` | Append this fragment to the scratchpad. |
| `tool_start` | `id`, `name`, `title`, `args` | A tool began. |
| `tool_end` | `id`, `name`, `ok`, `summary`, `durationMs` | A tool finished. |
| `artifact` | `artifact` | A visual payload for the studio. |
| `error` | `message` | Fatal or tool error to show. |
| `done` | — | The turn is complete. |

### 14.2 Artifacts

| `kind` | Fields | Destination |
| --- | --- | --- |
| `structure` | `source`, `label`, `info?` | Structure tab / NGL viewer |
| `render` | `source`, `caption?`, `images`, `structure`, `spec` | Plates gallery |
| `evidence` | `record` | Records panel |

### 14.3 Tool result

```ts
{
  summary: string;        // human-readable, for the procedure log
  content: unknown;       // JSON returned to the model
  artifacts?: Artifact[]; // visual payloads for the UI
}
```

This three-way split is the central design idea. The model gets facts; the human gets a
sentence and a picture.

---

## 15. The agent loop in depth

A language model does not execute code by itself. "Tool calling" is a protocol:

1. The application sends the model a list of function schemas.
2. The model may reply with a normal message or one or more structured `tool_calls`.
3. The application runs the function.
4. The application sends the result back as a `tool` message.
5. The model continues, now knowing the result.

This project implements that loop manually. Simplified pseudocode:

```ts
messages = [system, ...history]
for (round = 0; round < 7; round++) {
  let calls = []
  for await (chunk of ollamaChat(messages, tools)) {
    emit text deltas
    if (chunk.tool_calls) calls = chunk.tool_calls
  }
  if (calls.length === 0) { emit done; return }
  messages.push({ role: "assistant", tool_calls: calls })
  for (call of calls) {
    const result = await TOOL_MAP.get(call.name).run(call.arguments)
    emit tool_end(result.summary)
    for (artifact of result.artifacts) emit artifact
    messages.push({ role: "tool", content: JSON.stringify(result.content) })
  }
}
```

Guard rails:

- **Maximum rounds** — without a cap, a confused model could loop forever. Seven rounds
  covers search → entry → structure → render → answer.
- **Duplicate detection** — the signature is `name + JSON.stringify(args)`. A repeated
  identical call is refused with the previous result and an instruction to change
  approach.
- **Per-tool errors** — a failure does not abort the turn; it becomes a tool message the
  model can reason about.
- **Truncation** — results are capped at 12,000 characters to protect the context window.
- **Abort signals** — the stop button aborts the fetch; the route's `cancel()` aborts the
  agent; `runAgent` checks `signal.aborted` before each round and tool.
- **No invented facts** — the system prompt forbids inventing identifiers. Not
  enforceable by code, but it strongly biases a small model toward tool output.

Why the history is only `{role, content}`: the server is stateless. The browser keeps the
conversation and resends it each turn. Tool traces are not sent back, which keeps the
payload small but means the model does not retain exact JSON from earlier turns. For a
single-turn scientific lookup this is acceptable. A production system would persist
sessions and tool messages server-side.

---

## 16. One real query, event by event

Query: *"Show me the EGFR kinase domain bound to erlotinib."*

A representative run (timings vary with model and hardware):

| Time | Event | What happened |
| --- | --- | --- |
| 0.0 s | request | Browser POSTs `/api/chat`. |
| ~20 s | `tool_start` | First reasoning pass finished; model chose `search_proteins` with "EGFR kinase". (Includes model load time.) |
| 21.5 s | `tool_end` | UniProt returned 3 reviewed hits. Evidence cards emitted. |
| 24.7 s | `tool_start` | `get_protein` for `P00533`. |
| 25.1 s | `tool_end` | Entry has 388 PDB cross-references; function and sequence returned. |
| 30.8 s | `tool_start` | `search_structures` for "EGFR erlotinib". |
| 35.1 s | `tool_end` | 3 PDB entries found. |
| 38.0 s | `tool_start` | `get_structure` for `4HJO` (or `1M17` in another run). |
| 38.4 s | `tool_end` | Title, 2.6–2.75 Å resolution, chains and ligand returned. |
| 42.7 s | `tool_start` | `focus_structure` with `pdb:4HJO`. |
| 42.8 s | `tool_end` + `structure` artifact | Python service inspected the file; the browser mounts it in NGL. |
| 49.4 s | `tool_start` | `render_structure` with cartoon, spectrum, quad, ligands highlighted. |
| 50.8 s | `tool_end` + `render` artifact | PyMOL ray-traced four PNGs in ~1.4 s; the gallery received them. |
| 51–71 s | `text` deltas | Model wrote the final answer, citing UniProt P00533, PDB 4HJO and the ligand. |
| 71 s | `done` | Client cancels the reader, `busy` becomes false. |

The UI updates continuously: the procedure log fills in, the viewer appears, the plates
tab becomes active, and the answer types itself out. Nothing waits for the whole turn.

---

# Part III — Run it

## 17. Prerequisites

- **Node.js 20+** (tested on 24).
- **Python 3.12** and **uv**. PyMOL wheels are not available for 3.13.
- An **Ollama Cloud API key** and an active plan or usage credits.
- A **tool-capable Ollama Cloud model** selected with `OLLAMA_MODEL`.
- Internet access for Ollama Cloud and the scientific databases.
- No GPU, local Ollama daemon or model file is needed.

## 18. First-time install

From the repository root in PowerShell:

```powershell
# Python service
cd services\pymol
uv venv .venv --python 3.12
uv pip install --python .venv\Scripts\python.exe -r requirements.txt

# Web app
cd ..\..\web
npm install
```

## 19. Configure Ollama Cloud

Copy `web\.env.example` to `web\.env.local` and set the server-side values:

```dotenv
LLM_PROVIDER=ollama-cloud
OLLAMA_API_KEY=<your Ollama Cloud key>
OLLAMA_MODEL=<a tool-capable cloud model>
OLLAMA_BASE_URL=https://ollama.com/api
OLLAMA_THINK=false
```

Check that the key and model work with `scripts\test-ollama-cloud.mjs` (see section 21).
There is no `ollama serve` or `ollama pull` step; inference happens on Ollama Cloud.
`OLLAMA_MODEL` is environment configuration, not hardcoded, and must advertise `tools`
through `/api/show`. Metadata checks can pass with zero credits while `/api/chat` returns
HTTP 402 until credits or a plan are active.

## 20. Start the application

```powershell
# From the repository root
.\start.ps1
```

The script opens two terminals (PyMOL on `:8765`, Next.js on `:3000`) and then the
browser. `web\.env.local` must contain the Ollama Cloud settings.

Manual alternative:

```powershell
# Terminal A
cd services\pymol
.\.venv\Scripts\python.exe -m uvicorn server:app --host 127.0.0.1 --port 8765 --workers 1

# Terminal B
cd web
npm run dev
```

Open <http://localhost:3000>.

If port 3000 is already in use (for example by another copy of the app), Next.js picks
3001 or prints the actual URL. In this workspace the redesigned copy currently runs on
**3001** because the older copy holds 3000.

## 21. Verify it works

```powershell
curl.exe http://127.0.0.1:8765/health
curl.exe http://127.0.0.1:3000/api/health
```

Expected: PyMOL reports `{"status":"ok",...}` and the web health endpoint reports both
`llm.ok` and `pymol.ok` as true. In the UI, both header lamps are green. Run
`node --env-file=web\.env.local scripts\test-ollama-cloud.mjs` to check `/usage`, `/tags`,
`/show` capabilities and a minimal `/chat`; HTTP 402 means the account has no inference
credits/plan and is reported as blocked. `/api/health` cannot detect zero credits without a
billable chat request.

## 22. Stop it

Press `Ctrl+C` in each terminal, or close the windows. The processes are independent.

## 23. Production mode locally

```powershell
cd web
npm run build
npm start
```

Keep the PyMOL service running with `--workers 1` and no `--reload`.

## 24. Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| `Python venv missing` | Venv not created | Re-run the `uv venv` / `uv pip install` steps with Python 3.12. |
| `pymol` import fails | Wrong Python version | Recreate the venv with 3.12. |
| Header lamps red | Ollama Cloud or PyMOL not ready | Check `/api/health`: set `OLLAMA_API_KEY`/`OLLAMA_MODEL` or fix `PYMOL_URL`. |
| Health says authentication failed | Key invalid/missing | Replace `OLLAMA_API_KEY` in `web\.env.local` and restart Next.js. |
| Health says model unavailable | Wrong model name | Verify `OLLAMA_MODEL` via `/api/tags`; restart Next.js. |
| Health says tool calling not advertised | Model lacks tools | Pick a tool-capable model; check `/api/models`. |
| Chat error HTTP 402 | Account has no credits/plan | Add Ollama Cloud usage credits or activate a plan. |
| Chat error HTTP 429 | Rate/usage limit | Wait for the window to reset or check your plan. |
| Structure service 500 | Bad PDB ID, download failure, PyMOL crash | Check the uvicorn terminal; test `/info/pdb:4HJO` directly. |
| Viewer blank / 1×1 | Canvas mounted while hidden | The `ResizeObserver` handles this; check WebGL and the console. |
| Render slow | First load, ray tracing, large structure, single worker | Wait; use front view; reduce size. |
| Render 404 in gallery | `/renders` rewrite or path wrong | Open `http://127.0.0.1:8765/renders/<file>.png` directly. |
| Chat hangs after answer | Slow final generation or stream not closed | Check the server log; the client exits on `done`. |
| Port already in use | Another dev server | `netstat -ano | findstr :3000` and stop the PID. |
| Python install fails | Wrong Python version | Recreate the venv with `--python 3.12`. |

A turn taking 1-2 minutes is normal for a multi-step cloud tool loop. HALT is not stuck; it is
waiting for `done`.

---

# Part IV — Do it by hand / rebuild it

## 25. Do the agent's job manually

Before writing code, reproduce the workflow with a browser and a terminal. This is the
best way to learn the domain.

### Step 1 — Resolve the name to a UniProt accession

```powershell
curl.exe "https://rest.uniprot.org/uniprotkb/search?query=(EGFR%20kinase)%20AND%20(reviewed:true)&format=json&size=3"
```

Look for `primaryAccession`. For EGFR you will find `P00533`.

### Step 2 — List linked PDB structures

```powershell
curl.exe "https://rest.uniprot.org/uniprotkb/P00533.json"
```

Search the JSON for `uniProtKBCrossReferences` entries where `database` is `PDB`. You will
see IDs such as `1M17`, `4HJO`, `1XKK`.

### Step 3 — Search the PDB by text (optional)

The RCSB search API takes a JSON POST:

```powershell
curl.exe -X POST "https://search.rcsb.org/rcsbsearch/v2/query" `
  -H "Content-Type: application/json" `
  -d '{\"query\":{\"type\":\"terminal\",\"service\":\"full_text\",\"parameters\":{\"value\":\"EGFR erlotinib\"}},\"return_type\":\"entry\",\"request_options\":{\"paginate\":{\"start\":0,\"rows\":3}}}'
```

In PowerShell, escaping JSON is awkward; put the body in a file and use
`--data-binary "@body.json"`.

### Step 4 — Fetch metadata for one PDB ID

```powershell
curl.exe -X POST "https://data.rcsb.org/graphql" `
  -H "Content-Type: application/json" `
  -d '{\"query\":\"{ entries(entry_ids: [\\\"4HJO\\\"]) { rcsb_id struct { title } exptl { method } rcsb_entry_info { resolution_combined } } }\"}'
```

Or open <https://www.rcsb.org/structure/4HJO>.

### Step 5 — Download coordinates

```powershell
curl.exe -o 4HJO.pdb "https://files.rcsb.org/download/4HJO.pdb"
```

### Step 6 — AlphaFold (if no experimental structure)

```powershell
curl.exe "https://alphafold.ebi.ac.uk/api/prediction/P00533"
```

The response includes a `pdbUrl` to download.

### Step 7 — NCBI Gene

```powershell
curl.exe "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=gene&retmode=json&retmax=3&term=EGFR%5BGene%20Name%5D"
```

Take the IDs and call `esummary.fcgi?db=gene&retmode=json&id=...`.

### Step 8 — InterPro domains

```powershell
curl.exe "https://www.ebi.ac.uk/interpro/api/entry/all/protein/uniprot/P00533/?page_size=10"
```

At this point you have done exactly what the ten tools do. Only rendering and
presentation remain.

## 26. Render with PyMOL by hand

Create `manual.pml`:

```pml
fetch 4HJO, target
hide everything, all
show cartoon, polymer
spectrum count, rainbow, polymer
show sticks, organic and not solvent
color yellow, organic and not solvent
util cnc, organic and not solvent
set stick_radius, 0.32, organic and not solvent
bg_color white
set ray_opaque_background, 1
set antialias, 2
set ray_shadows, 1
orient
zoom all, 1
png manual.png, width=1200, height=900, dpi=150, ray=1
quit
```

Run it headlessly:

```powershell
cd services\pymol
.\.venv\Scripts\pymol.exe -cq ..\..\manual.pml
```

Or from Python, which is what `server.py` does:

```python
import pymol
pymol.finish_launching(["pymol", "-qc", "-Q"])
from pymol import cmd

cmd.fetch("4HJO", "target")
cmd.hide("everything", "all")
cmd.show("cartoon", "polymer")
cmd.spectrum("count", "rainbow", "polymer")
cmd.bg_color("white")
cmd.orient()
cmd.png("manual.png", width=1200, height=900, dpi=150, ray=1)
```

If `fetch` fails, download the file with `curl` and use
`cmd.load("4HJO.pdb", "target")`.

## 27. Rebuild the app from scratch

A sensible order for a human, with checkpoints after each step:

**Checkpoint 1 — a static page.** Create a Next.js app, a text box, a button, and a dark
right panel. No data. This proves layout and fonts.

**Checkpoint 2 — the viewer.** Add NGL, load a fixed local PDB file, and confirm you can
rotate it. Learn `new NGL.Stage(element)`, `stage.loadFile(...)`,
`component.addRepresentation("cartoon")` and `autoView()`. This is the hardest browser
piece; do it before adding complexity.

**Checkpoint 3 — the render service.** Write a minimal FastAPI app with one endpoint
that takes a PDB ID, loads it in PyMOL, and returns a PNG path. Test with `curl`. Add
caching after it works. Then add `/info` and `/structure`.

**Checkpoint 4 — the API bridges.** Add Next route handlers that proxy to Python. Add
`/api/structure` so the viewer loads same-origin. Confirm the viewer and gallery work.

**Checkpoint 5 — one database tool.** Write a plain TypeScript function that searches
UniProt. Call it from a temporary button and print the result. Then add PDB, AlphaFold,
NCBI and InterPro the same way.

**Checkpoint 6 — the agent loop.** Only now add Ollama. Start with a single round: send
the system prompt, user message and schemas; print the response. Then implement the loop:
execute calls, append tool messages, repeat. Add the round cap and duplicate guard
immediately.

**Checkpoint 7 — streaming.** Wrap the loop in a `ReadableStream` and emit
newline-delimited events. On the client, read with `response.body.getReader()` and parse
blank-line-separated `data:` lines. Test with a fake slow generator first.

**Checkpoint 8 — state and polish.** Lift state into `Workspace`, wire artifacts to the
panels, add the procedure log, health lamps, toasts, responsive layout and lab styling.

## 28. Build a version without an LLM

If you have no model at all, build a deterministic app:

- a text field for a UniProt accession or PDB ID;
- a button to fetch linked structures;
- a table or dropdown of structures;
- a focus button that loads one in NGL;
- a render button that calls PyMOL with fixed settings;
- evidence cards from the same API calls.

The ten tools already contain all the necessary logic; the model is only the decision
maker. This version is also a useful fallback when the model is slow or unavailable.

---

# Part V — Deploy for free

## 29. What deployment actually requires

| Component | Can a normal free web host run it? | Why |
| --- | --- | --- |
| Next.js UI + API routes | Mostly yes | Node/serverless/container. Needs long request support for SSE. |
| PyMOL service | No on most PaaS | Needs Python + PyMOL + OpenGL/Xvfb; memory/startup limits. |
| Ollama Cloud | Yes, external API | No local RAM/disk/GPU; needs outbound HTTPS, a key, a tool-capable model and account credits. |

A full deployment therefore uses Render (or another container host) for Next.js and
PyMOL, with Ollama Cloud handling inference externally. The prepared Render Blueprint is
in the repository root.

## 30. Option A — Local + Cloudflare Tunnel

**Best for a demo or collaborator.** Your machine does all the work; the internet only
gets a temporary HTTPS URL.

1. Start PyMOL and Next as in Part III, with Ollama Cloud configured in `web\.env.local`.
2. Install Cloudflare Tunnel:

   ```powershell
   winget install --id Cloudflare.cloudflared
   ```

3. In a new terminal:

   ```powershell
   cloudflared tunnel --url http://localhost:3000
   ```

4. Cloudflare prints a URL such as `https://random-words.trycloudflare.com`. Share it.

**Pros:** free, no code changes, full functionality, works today.
**Cons:** your PC must stay on; quick tunnels are temporary; the URL changes each run.
**Security:** the app has no login. Anyone with the URL can use Ollama Cloud through your
key and consume PyMOL CPU and account credits. Stop the tunnel when finished, or put
Cloudflare Access (free tier) in front.

For a stable hostname, create a named Cloudflare Tunnel and attach a domain. Cloudflare's
free plan covers DNS and TLS.

## 31. Option B — Vercel + Hugging Face + Ollama Cloud

Split the three pieces across free tiers: Next.js on Vercel, PyMOL in a Docker Space, and
inference on Ollama Cloud.

### 31.1 PyMOL service on Hugging Face Spaces (Docker, free CPU)

Create a **Docker** Space and use a `Dockerfile` like:

```dockerfile
FROM python:3.12-slim-bookworm

RUN apt-get update && apt-get install -y --no-install-recommends \
    xvfb xauth \
    libgl1 libglib2.0-0 libxrender1 libxext6 libsm6 libice6 \
    libfontconfig1 libfreetype6 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY server.py .

ENV PORT=7860
EXPOSE 7860
CMD ["sh", "-c", "xvfb-run -a uvicorn server:app --host 0.0.0.0 --port 7860 --workers 1"]
```

Upload `services/pymol/requirements.txt` and `services/pymol/server.py`. Spaces require
the app to listen on port **7860** and bind `0.0.0.0`. The public URL looks like
`https://<user>-<space>.hf.space`; renders are at `/renders/<file>.png`.

Notes:

- Free CPU is typically ~2 vCPU / 16 GB RAM, with cold starts and sleep after inactivity.
  Check current limits.
- `cache/` and `renders/` are ephemeral and reset on restart.
- Rendering is CPU-bound; a quad view may take several seconds.

### 31.2 Next.js on Vercel (Hobby, free)

1. Push the repository to GitHub.
2. Import it in Vercel.
3. Set **Root Directory** to `web`.
4. Add environment variables:

   ```
   LLM_PROVIDER=ollama-cloud
   OLLAMA_BASE_URL=https://ollama.com/api
   OLLAMA_API_KEY=<your Ollama Cloud key>
   OLLAMA_MODEL=<tool-capable model>
   OLLAMA_THINK=false
   PYMOL_URL=https://<user>-<space>.hf.space
   PYMOL_TOKEN=<shared PyMOL secret>
   ```

5. Deploy.

Important limits:

- **Function duration.** The chat route sets `maxDuration = 300`, but Hobby may clamp it
  (currently around 60 s, depending on plan/region). A slow model can exceed that. Use a
  faster model, shorten turns, or use a container host.
- **Render timeout.** `/api/render` allows 240 s; the same serverless limit applies.
- **Rewrites.** `next.config.ts` reads `PYMOL_URL` at build time. Set it before deploying
  and redeploy after changing it.
- **No persistent disk.** Do not rely on local files for state.

### 31.3 The LLM

The default and recommended path is the native **Ollama Cloud API**:

1. Set `LLM_PROVIDER=ollama-cloud`, `OLLAMA_BASE_URL=https://ollama.com/api`,
   `OLLAMA_API_KEY` and a tool-capable `OLLAMA_MODEL` on the Next.js service.
2. `lib/ollama-cloud.ts` sends the bearer key server-side to `/chat`, validates the key
   with `/usage` and checks model capabilities with `/show`.
3. An optional legacy **OpenAI-compatible cloud provider** remains available only when
   `LLM_PROVIDER=openai` plus `LLM_BASE_URL`, `LLM_API_KEY` and `LLM_MODEL` are set
   explicitly. It lives in `lib/openai.ts`. Local Ollama tunnels and embedded models are no
   longer supported by the code.

### 31.4 Summary of Option B

- UI: free and reliable on Vercel.
- Render service: free but slow/cold-starting on HF Spaces.
- LLM: Ollama Cloud; requires a key, tool-capable model and usage credits/plan.
- Long chat/render requests may hit serverless limits.

## 32. Option C — Oracle Cloud Always Free VM

The most complete free option if you are willing to administer Linux.

1. Create an **Always Free** Ampere A1 instance (typically up to 4 OCPU / 24 GB RAM,
   subject to regional capacity) with Ubuntu.
2. Open only ports 80/443. Keep 3000 and 8765 private.
3. Install Node 20, Python 3.12 and uv. No local Ollama or model file is needed.
4. Install PyMOL. On ARM, use conda-forge (`pymol-open-source`) or build it; x86 wheels
   are not enough. This is the main hurdle.
5. Clone the repository, install web dependencies, set `.env.local` with
   `OLLAMA_API_KEY`, `OLLAMA_MODEL`, `OLLAMA_BASE_URL=https://ollama.com/api` and
   `PYMOL_URL=http://127.0.0.1:8765`.
6. Run the two local processes (PyMOL and Next.js) under systemd or Docker Compose.
7. Put Caddy or Nginx in front of Next.js with TLS (Let's Encrypt).
8. Add authentication (Caddy `basic_auth`, Cloudflare Access, or an auth proxy).

**Pros:** genuinely free, always on, full functionality, persistent disk.
**Cons:** server administration; ARM/PyMOL build; free capacity may be unavailable; card
verification; no managed support.

## 33. Option D — GitHub Codespaces

Good for testing in a cloud environment without permanent deployment.

1. Open the repository in a Codespace (2-core free tier; monthly core-hour quota).
2. Install Python 3.12/uv, Python requirements and Node dependencies.
3. Add Ollama Cloud secrets as Codespaces secrets (`OLLAMA_API_KEY`, `OLLAMA_MODEL`,
   `OLLAMA_BASE_URL=https://ollama.com/api`) or create an ignored `web\.env.local`.
4. Start PyMOL and Next.js; make port 3000 public from the Ports panel only when needed.
5. Stop the Codespace when done. No local model or GPU is required, but Ollama Cloud
   usage credits/plan still apply.

**Pros:** no local install, real Linux environment.
**Cons:** temporary, CPU-only inference is slow, quota-limited, model downloads count
against time.

## 34. Hosts that are not a good fit

- **Vercel alone** — cannot run PyMOL or Ollama.
- **Render free web service** — typically 512 MB and spins down; PyMOL/Next with a model
  will not fit.
- **Netlify / Cloudflare Pages** — static/serverless only; no long-running Python/PyMOL.
- **Railway / Koyeb free tiers** — small memory and trial credits; possible for the UI,
  not the full stack.
- **Fly.io** — no reliable permanent free tier for new accounts.

## 35. Environment variables

| Variable | Where | Meaning |
| --- | --- | --- |
| `OLLAMA_API_KEY` | Next.js server | Ollama Cloud bearer key (required, secret) |
| `OLLAMA_MODEL` | Next.js server | Tool-capable cloud model name (required) |
| `OLLAMA_BASE_URL` | Next.js server | Defaults to `https://ollama.com/api` |
| `OLLAMA_THINK` | Next.js server | `false` default; allow reasoning tokens if `true` |
| `OLLAMA_REQUEST_TIMEOUT_MS` | Next.js server | Per-request timeout, default `120000` |
| `LLM_PROVIDER` | Next.js server | `ollama-cloud` default; optional legacy `openai` fallback |
| `PYMOL_URL` | Next.js server + build | Reachable render service |
| `PYMOL_TOKEN` | Next.js + PyMOL | Shared secret on Render and other public hosts |
| `DEMO_MODE` | Next.js server | One 640×480 render per request on the free tier |

The browser never receives these values. If you change `PYMOL_URL`, rebuild or redeploy
because `next.config.ts` uses it in `rewrites()`.

## 36. Security checklist

- The app has **no authentication**. Add a login or access proxy before sharing.
- Do not expose port 8765 (PyMOL) directly. Keep it on a private network, behind the Next
  proxy, or protected by `PYMOL_TOKEN`.
- Rate-limit public access; inference and ray tracing are expensive.
- Treat database text as untrusted; tools are read-only, but prompt injection is
  possible.
- Use HTTPS everywhere.

## 37. Deployment recommendation

| Goal | Best option |
| --- | --- |
| Use it locally | **Local PyMOL + Next.js + Ollama Cloud** — no GPU/model download |
| Public portfolio demo | **Render Blueprint** — Next.js + Docker PyMOL + Ollama Cloud |
| Alternative demo | **Vercel + HF Space + Ollama Cloud** — free tiers, serverless time limits |
| Always-on personal server | **Oracle Always Free VM** — free full stack plus Ollama Cloud |
| Quick cloud test | **GitHub Codespaces** — temporary and quota-limited |

For most people, local PyMOL + Next.js with Ollama Cloud is the fastest path: no local
model setup, with the live viewer and PyMOL plates. Ollama Cloud requires a key, a
tool-capable model and usage credits or an active plan. The prepared deployment path is
the Render Blueprint in [`RENDER-CLOUD-DEMO.md`](RENDER-CLOUD-DEMO.md).

---

# Part VI — Reference

## 38. Why these choices were made

| Choice | Reason |
| --- | --- |
| **Next.js App Router** | One project for UI and server endpoints, file-based routing, streaming, TypeScript and CSS handling. |
| **React** | Component model and state fit a dashboard with synchronised panels. |
| **TypeScript** | Complex nested data (PDB metadata, artifacts, events) benefits from types. |
| **Tailwind CSS** | Rapid, consistent styling; custom tokens keep the lab palette coherent. |
| **SSE** | One-way server→client streaming over ordinary HTTP; no separate WebSocket server. |
| **Server-side proxies** | Hide service URLs, avoid CORS, validate input, apply timeouts. |
| **Ollama Cloud** | Native official cloud API; no local GPU, weights or model runtime to maintain. |
| **Configurable `OLLAMA_MODEL`** | Keeps the model a deployment choice; tool capability is checked via `/show`. |
| **FastAPI** | Async HTTP, Pydantic validation, static file serving, clean API surface. |
| **PyMOL** | Best-in-class ray-traced molecular rendering; scriptable Python API. |
| **NGL** | Real-time WebGL viewing with no plugin. |
| **Single PyMOL worker** | Global state is not thread-safe; serialisation is correctness. |
| **File caching** | Coordinates are large and stable; caching improves speed and resilience. |
| **`ReactMarkdown`** | Safe Markdown rendering without `dangerouslySetInnerHTML`. |
| **Deterministic evidence ids** | De-duplicate records by database + id. |

## 39. Limits, failure modes and quirks

1. **The default model is slow on CPU.** A turn can take 1–2 minutes. The UI streams,
   but HALT stays visible until `done`.
2. **UniProt ranking.** `search_proteins` requests `size=N` without an explicit sort.
   Default relevance can return surprising entries for broad queries.
3. **NCBI phrase queries.** `BRCA1 human` may be treated as a phrase and return nothing;
   use `query="BRCA1", organism="human"`.
4. **Residue ranges.** Only single residues and `A:123` work; ranges like `A:1-50` are
   silently skipped.
5. **"Profile" view.** For `views="profile"`, the code turns by `angles[0] - 90 = 0`
   degrees, so the image labelled 90° is effectively the front orientation. Quad views
   rotate correctly (0/90/180/270).
6. **CIF fallback and the viewer.** The service may return mmCIF when a legacy PDB file
   is unavailable, but `/api/structure` returns it as text and NGL is told `ext: "pdb"`.
   A CIF fallback may fail to parse.
7. **Single render worker.** Two users rendering at once queue behind each other.
8. **No authentication.** Designed for `localhost`; PyMOL's `ALLOWED_ORIGINS` defaults
   to `*` and can be narrowed, and Render sets a shared `PYMOL_TOKEN`. Do not
   expose publicly without auth and TLS.
9. **Prompt injection from database text.** Tools are read-only and the prompt is strict,
   but no formal sanitisation exists.
10. **Browser-only session.** Refreshing loses the conversation and panels; the server
    keeps no session history.

## 40. Glossary

- **Accession** — stable database identifier, e.g. UniProt `P00533`.
- **API** — HTTP interface another program can call.
- **Artifact** — visual payload emitted by a tool (structure, render or evidence).
- **Å / Ångström** — 0.1 nanometre; unit of atomic distances and resolution.
- **Chain** — one polymer strand in a structure.
- **CIF / mmCIF** — modern text format for macromolecular coordinates.
- **CORS** — browser rule blocking cross-origin requests unless the server allows them.
- **Cryo-EM** — electron microscopy of frozen samples.
- **Domain** — functional module within a protein sequence.
- **EGFR** — epidermal growth factor receptor, a kinase and cancer drug target.
- **E-utilities** — NCBI's public API family (`esearch`, `esummary`, ...).
- **GraphQL** — query language for APIs; RCSB's data API uses it.
- **Ligand** — small molecule bound to a protein.
- **NGL** — browser WebGL molecular viewer.
- **pLDDT** — AlphaFold per-residue confidence score, 0–100.
- **PDB** — Protein Data Bank; also its legacy file format.
- **Pydantic** — Python data-validation library.
- **PyMOL** — molecular graphics software used for ray-traced renders.
- **Ray tracing** — physically based rendering that traces light rays.
- **Residue** — one amino acid in a protein chain.
- **Resolution** — detail level of an experimental structure in Å; lower is better.
- **SSE** — one-way HTTP stream of `data:` messages.
- **Swiss-Prot / TrEMBL** — reviewed / unreviewed UniProt entries.
- **Tool call** — structured function request emitted by a language model.
- **UniProt** — canonical protein sequence and annotation database.
- **WebGL** — browser API for hardware-accelerated 3D graphics.

## 41. Where to change things

| Goal | File |
| --- | --- |
| Change agent behaviour/rules | `web/lib/agent.ts` (system prompt) |
| Add a database tool | `web/lib/tools/<name>.ts`, register in `web/lib/tools/index.ts` |
| Change a tool description | the tool's `description` and `parameters` |
| Change render defaults | `web/lib/tools/structure.ts` and the system prompt |
| Change PyMOL styling | `services/pymol/server.py`, `_apply_spec` |
| Add a render field | `RenderRequest` in `server.py` + payload in `structure.ts` |
| Change colours/fonts/layout | `web/app/globals.css`, `layout.tsx`, components |
| Change the SSE protocol | `web/lib/types.ts`, `app/api/chat/route.ts`, `Workspace.tsx` |
| Change model defaults | `web/.env.local` (`OLLAMA_MODEL`), `web/lib/config.ts`, `web/lib/ollama-cloud.ts` |
| Change startup behaviour | `start.ps1` |

## 42. Command cheat sheet

```powershell
# Install Python service
cd services\pymol
uv venv .venv --python 3.12
uv pip install --python .venv\Scripts\python.exe -r requirements.txt

# Install web
cd ..\..\web
npm install

# Configure Ollama Cloud in web\.env.local:
#   OLLAMA_API_KEY=..., OLLAMA_MODEL=<tool-capable model>,
#   OLLAMA_BASE_URL=https://ollama.com/api

# Run everything
cd ..\
.\start.ps1

# Manual services
cd services\pymol
.\.venv\Scripts\python.exe -m uvicorn server:app --host 127.0.0.1 --port 8765 --workers 1

cd web
npm run dev

# Health and Ollama Cloud smoke test
curl.exe http://127.0.0.1:8765/health
curl.exe http://127.0.0.1:3000/api/health
node --env-file=web\.env.local scripts\test-ollama-cloud.mjs

# Build
cd web
npm run build
npm start

# Share locally
cloudflared tunnel --url http://localhost:3000

# Render a PNG by hand
cd services\pymol
.\.venv\Scripts\pymol.exe -cq ..\..\manual.pml
```

---

*End of manual. The system is two local runtimes, Ollama Cloud inference, ten tools, one
model loop, and a set of panels that turn tool output into a laboratory notebook.*
