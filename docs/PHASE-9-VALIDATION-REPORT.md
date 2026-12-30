# Phase 9 End-to-End Validation Report

**Session date:** 2026-12-31  
**Workspace:** `A:\PROJECT-V\bioagent`  
**Starting local baseline:** `main` at `6e6bdba` (local `main` matched `origin/main` before these
uncommitted edits). No commit, push or Render deployment was performed. The 5 pre-existing SVG
deletions (`web/public/{file,globe,next,vercel,window}.svg`) were left untouched.

## 1. Scope validated

- Provider-independent AI gateway with Ollama Cloud default and optional NVIDIA NIM, Hugging Face
  Router, Google Gemini and legacy OpenAI-compatible providers.
- Server-configured model allow-list (`provider::model`), shared health/model APIs, fallback before
  first meaningful output, bounded retries/timeouts, safe error handling, usage counters and
  per-client-IP chat rate limiting.
- Existing agent tool architecture, SSE event contract, scientific database tools, sequence builder,
  PyMOL service and frontend preserved while updating multi-model labels/error handling.
- Scientific-host cache/NCBI politeness, scientific-integrity prompt rules and optional NVIDIA hosted
  ProteinMPNN tool.
- Documentation, environment examples, Render blueprint env updates and credential-safe tests.

## 2. Commands run and results

### 2.1 Build and lint (final code)

| Command | Result | Evidence |
| --- | --- | --- |
| `npm run lint` (in `web`) | **PASS** | ESLint exited 0 with no reported errors. |
| `npm run build` (in `web`) | **PASS** | Next.js 16.5.1 production build compiled, TypeScript passed, routes built: `/`, `/api/chat`, `/api/health`, `/api/models`, `/api/render`, `/api/structure`, `/api/usage`, `/icon.svg`. |

Run twice: once after initial gateway/UI wiring (both passed) and again after the final config/tool
changes (both passed). The production build used only the existing local `.env.local`; no secret was
printed or committed.

### 2.2 Integration and smoke tests (final code)

| Test | Result | Notes |
| --- | --- | --- |
| `node scripts/test-gateway-fallback.mjs` | **PASS — 13 pass, 0 fail** | Local temporary production servers + local mock protocol providers. Covers two-provider health (2/2), model namespacing, HTTP 402 primary failure fallback, malformed-stream fallback, empty-stream fallback, timeout fallback, all-provider SSE error, usage ratios/tokens and HTTP 429 rate limit + `Retry-After`. Mock fixtures are protocol tests only, not scientific data. |
| `node scripts/test-ai-gateway-tools.mjs` | **PASS — 7 pass, 0 fail** | Mock LLM fixture orchestrated an OpenAI-compatible `get_structure` tool call; backbone **scientific data fetched live from official RCSB PDB** for 1M17. Verified tool schema forwarding, agent execution, RCSB evidence artifact, matching `tool_call_id`, final answer after tool, first lookup cache miss/entry and second lookup cache hit (hits 0 -> 1, misses 1 -> 1), and provider usage totals (4 successes, 44 tokens across two chats). |
| `node scripts/test-proteinmpnn-protocol.mjs` | **PASS — 5 pass, 0 fail** | Optional tool registered when `NVIDIA_BIOLOGY_TOOLS=true`; documented hosted NIM request fields/auth header verified against a **local protocol fixture**; input backbone fetched live from official RCSB; mock `mfasta` parsed; evidence card `NVIDIA NIM`/`1M17-proteinmpnn` and computational/not-validated labels verified; matching tool_call_id verified. **Fixture sequence/scores are test data only and do NOT verify NVIDIA NIM access.** |
| `node scripts/test-ai-gateway.mjs --base=http://127.0.0.1:3100 --chat` | **8 pass, 0 fail, 1 blocked, 0 warn** | Against final local production server. `/api/health` HTTP 200 `ready=true`, PyMOL ready, gateway `1/1 provider ready` (Ollama Cloud `gpt-oss:120b` listed/supports tools; NVIDIA/HF/Gemini reported unconfigured). `/api/models` default `ollama-cloud::gpt-oss:120b`. `/api/usage` schema/config valid. Live `/api/chat` returned SSE error: Ollama Cloud HTTP 402 requires usage credits/plan — honestly reported as **BLOCKED**, not a pass. |
| `powershell -File scripts/test-render.ps1 -BaseUrl http://127.0.0.1:3100 -TimeoutSec 180` | **PASS** | HTTP 200 PyMOL render for `pdb:4HJO`, artifact `/renders/86514bda4b8f.png`, chains/ligand parsed. Run against local production server with local PyMOL service. |

### 2.3 Live official scientific API reachability

| API | Check | Result |
| --- | --- | --- |
| UniProt | EGFR human search | HTTP 200 |
| RCSB PDB | `1M17` entry REST | HTTP 200 |
| AlphaFold DB | `P00533` prediction API | HTTP 200 |
| NCBI Gene | EGFR E-utilities esearch with `tool=BioStructure` | HTTP 200 |
| InterPro | `P00533` protein endpoint | HTTP 200 |

## 3. Provider and biological-model live verification

| Item | Observed result | Honest status |
| --- | --- | --- |
| NVIDIA public model catalog (`https://integrate.api.nvidia.com/v1/models`) | HTTP 200, 33 models returned during this session; catalog and docs inspected | **Verified live / docs** |
| NVIDIA key validation via health | Public endpoints return 200 without key/bogus key; health uses model-list check and reports `authValidated:false` | **Verified limitation; key unvalidated until chat** |
| NVIDIA live chat/tool flow | No `NVIDIA_API_KEY` in local env | **Blocked / unverified** |
| NVIDIA BioNeMo ProteinMPNN / Boltz-2 / OpenFold3 / RFdiffusion / ESMFold docs | Official API references fetched/read; ProteinMPNN schema implemented | **Docs verified; live NIM blocked by missing key** |
| Hugging Face Router catalog + docs | HTTP 200, 109 models live; official docs reviewed (Free accounts have no monthly inference credits; PRO $2/month; paid credits needed beyond) | **Catalog/docs verified; live inference unverified without token** |
| Google Gemini docs/probes | Official OpenAI-compatible base and native models endpoint behavior checked; docs reviewed for free-tier models/limits/data-use | **Docs/probe behavior verified; live inference unverified without key** |
| Ollama Cloud | Key accepted by `/usage`; configured model `gpt-oss:120b` verified by `/show`; chat returns HTTP 402 | **Health pass; generation blocked by account credits/plan** |
| Render production deployment of gateway | Not triggered; production not touched | **Not deployed / unverified** |

## 4. Successes

- Build and lint pass on final code.
- All three credential-safe local integration scripts pass (25 total passing assertions across fallback,
  tool/cache and ProteinMPNN protocol scripts).
- Agent + OpenAI-compatible tool calling + official RCSB evidence + cache reuse verified end-to-end.
- Optional ProteinMPNN tool gating, request schema, parsing, evidence and tool_call_id handling verified
  using clear protocol fixtures; live NVIDIA access remains the only unverified part of that path.
- Live smoke + PyMOL render both pass when local PyMOL was running (`ready=true`), including the
  existing SSE/PyMOL/UI-compatible health contract.
- No keys exposed in logs, docs, tests or git diff; no paid services/credits/plans/GPU deployed.

## 5. Blockers / limitations

1. **No NVIDIA, Hugging Face or Google keys locally.** Live inference, real provider tool-calling
   quality, account quotas, and real NVIDIA BioNeMo NIM calls cannot be verified until keys are added
   locally (or in the deployment secret store) by the user. Keys must not be pasted into chat or
   committed.
2. **Ollama Cloud live chat remains HTTP 402** (`Add usage credits or subscribe...`). No credits or
   plan were purchased. `/api/health` can still show the provider healthy because read-only metadata
   checks succeed; `/api/chat` reports the clear 402 error.
3. **Render deployment not performed/verified.** `render.yaml` and docs are updated, but production
   secrets/deployment were not altered and the blueprint/env changes must be applied/synced manually.
4. **Boltz-2, OpenFold3, RFdiffusion and Evo 2 are not integrated.** They were investigated and left
   out due missing live key/terms validation, overlapping functionality, or unverified third-party
   hosting; the agent prompt forbids claiming results from them.
5. **No built-in authentication.** Rate limits, usage counters and scientific-host cache are
   in-memory per process; `/api/usage` is publicly reachable like the rest of the app and shows
   provider/model names and counters (not keys). Add access control before broad public use.
6. **Latest local PyMOL was started manually for validation** via `services/pymol/.venv` and stopped
   after testing; `start.ps1` remains the normal launcher. The standalone PyMOL `/health` reported
   `pymol_ready:false` before first render while the app health lamp and render endpoint worked; this
   is pre-existing renderer behavior, not changed by this work.

## 6. Requirement acceptance summary

| Requirement | Status |
| --- | --- |
| Free/first-party services, no paid infra/credits/GPU upgrade | **Met** — no paid resources used; env/docs flag free-tier reality and HF credit limitation. |
| Preserve frontend, tools, PyMOL, sequence builder, SSE contracts, Render layout | **Met** — existing contracts preserved; live render + tool/cache test pass. |
| Provider-independent gateway with common interface, env-only keys, timeouts, retries, errors, availability, usage, rate limits, fallback, adapters | **Met in code and local integration tests**; live optional-provider inference blocked (see above). |
| NVIDIA first-priority evaluation; verify models/terms/restrictions; no invented endpoints/hardcoded models | **Met** — live 33-model catalog checked, docs/terms reviewed, models env-configured, auth-probe limitation documented. |
| BioNeMo/OpenFold3/Boltz-2/Evo 2/ProteinMPNN/RFdiffusion investigation; integrate only accessible/suitable hosted services; label limits | **Met** — only ProteinMPNN wired conditionally + protocol-tested; others documented as not integrated; live NIM unverified. |
| Tool outputs source of truth; no fabricated results; evidence/limitations surfaced | **Met** — prompt rules, evidence cards, explicit limitations, mock fixtures clearly non-scientific. |
| Official bio APIs, rate limits, missing records, caching, identifiers/references | **Met** — official APIs live-checked, cache + NCBI throttle implemented/tested, evidence preserved. |
| Required docs + integration tests + Phase 9 report | **Met** — four required docs, README updates, test scripts and this report added. |

## 7. Recommended next steps (user action)

1. Add free-tier keys **locally only** in `web/.env.local` (never paste in chat): start with
   `NVIDIA_API_KEY` + a verified tool-capable `NVIDIA_MODEL` from the live catalog, then optionally
   `GEMINI_API_KEY` + free-tier model.
2. With the app running, run:
   `node scripts\test-ai-gateway.mjs --base=http://127.0.0.1:3000 --chat` and test a real tool workflow
   in the UI. If NVIDIA is enabled, test ProteinMPNN on a small PDB entry such as 1M17.
3. For Ollama Cloud generation, add credits/plan only if you choose to; otherwise configure NVIDIA or
   Gemini as the primary provider (`AI_PROVIDER_ORDER=nvidia,ollama-cloud`).
4. Review the provider terms and Render env table in `docs/DEPLOYMENT_GUIDE.md` before manually
   syncing/deploying Render.
