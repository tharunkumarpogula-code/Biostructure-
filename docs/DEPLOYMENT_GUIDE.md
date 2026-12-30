# Deployment Guide

This guide covers running BioStructure locally, configuring the optional multi-provider AI gateway,
and deploying on the existing Render free-tier setup. No paid infrastructure, GPU server, local
model weights or plan upgrade is required. Keys stay in server environment variables and must never
be committed, pasted into chat, or exposed with a `NEXT_PUBLIC_*` prefix.

## 1. Prerequisites

- Node.js 20+ (tested with Node 24; Render uses Node 22)
- Python 3.12 + [uv](https://docs.astral.sh/uv/) for the PyMOL service (`pymol-open-source` has no
  Python 3.13 wheels)
- Internet access for the scientific APIs and whichever AI provider(s) you enable
- At least one configured AI provider key + tool-capable model:
  - Ollama Cloud: API key from <https://ollama.com/settings/keys>. The account needs usage credits
    or a plan for generation; metadata checks work without credits but `/api/chat` returns 402.
  - NVIDIA NIM (optional): free developer API key from <https://build.nvidia.com>; choose a chat
    model currently listed at <https://integrate.api.nvidia.com/v1/models>.
  - Google Gemini (optional): key from Google AI Studio; verify the model is available to your
    project and check free-tier limits/data-use terms.
  - Hugging Face (optional): `HF_TOKEN` from <https://huggingface.co/settings/tokens>. Per 2026 docs
    Free accounts do not include monthly Inference Providers credits; PRO/paid credits are needed.
- No NVIDIA, HF or Gemini key was present in the development environment; those paths remain live-
  unverified until you add your own keys and run the smoke checks below.

## 2. Local setup

### 2.1 PyMOL render service

```powershell
cd services\pymol
uv venv .venv --python 3.12
uv pip install --python .venv\Scripts\python.exe -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn server:app --host 127.0.0.1 --port 8765 --workers 1
```

`GET http://127.0.0.1:8765/health` should return healthy.

### 2.2 Web app

```powershell
cd web
npm install
Copy-Item .env.example .env.local
# Edit .env.local with server-side keys and model names
npm run dev
# or production-style local verification:
npm run build
npm run start -- -p 3000
```

Minimum gateway variables in `web\.env.local`:

```dotenv
LLM_PROVIDER=gateway
AI_PROVIDER_ORDER=ollama-cloud,nvidia,huggingface,google
AI_REQUEST_TIMEOUT_MS=120000
AI_MAX_RETRIES=2
AI_RATE_LIMIT_PER_MINUTE=20

# Default provider (existing)
OLLAMA_API_KEY=<your key>
OLLAMA_MODEL=<tool-capable model, e.g. gpt-oss:120b>
OLLAMA_BASE_URL=https://ollama.com/api
OLLAMA_THINK=false
OLLAMA_REQUEST_TIMEOUT_MS=120000

PYMOL_URL=http://127.0.0.1:8765
```

The older `LLM_PROVIDER=ollama-cloud` still works: when `AI_PROVIDER_ORDER` is unset, a recognised
`LLM_PROVIDER` value is placed first and the remaining configured providers act as fallbacks.

Optional providers (uncomment only what you want):

```dotenv
# NVIDIA NIM - verify model in the live catalog before use
NVIDIA_API_KEY=<your key>
NVIDIA_MODEL=nvidia/nemotron-3.5-lightning-30b-a3b
NVIDIA_BASE_URL=https://integrate.api.nvidia.com/v1
NVIDIA_REQUEST_TIMEOUT_MS=120000

# Optional hosted BioNeMo NIM tool (ProteinMPNN); automatically disabled without a key
NVIDIA_BIOLOGY_TOOLS=true
NVIDIA_BIOLOGY_BASE_URL=https://health.api.nvidia.com/v1
NVIDIA_BIOLOGY_TIMEOUT_MS=180000

# Hugging Face - only with appropriate credits
HF_TOKEN=<your token>
HF_MODEL=<router model id from https://router.huggingface.co/v1/models>
HF_BASE_URL=https://router.huggingface.co/v1
HF_REQUEST_TIMEOUT_MS=120000

# Google Gemini
GEMINI_API_KEY=<your key>
GEMINI_MODEL=gemini-helium
GEMINI_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
GEMINI_NATIVE_BASE_URL=https://generativelanguage.googleapis.com/v1beta
GEMINI_REQUEST_TIMEOUT_MS=120000
```

To change provider priority, edit `AI_PROVIDER_ORDER` (comma-separated ids:
`ollama-cloud`, `nvidia`, `huggingface`, `google`, `openai`). Only providers with both key and model
configured are used. Example: `AI_PROVIDER_ORDER=nvidia,ollama-cloud,google`.

Database cache and politeness settings:

```dotenv
BIO_CACHE_TTL_SECONDS=3600
BIO_CACHE_MAX_ENTRIES=200
NCBI_MIN_INTERVAL_MS=400
```

Set `BIO_CACHE_TTL_SECONDS=0` to disable cache. `AI_RATE_LIMIT_PER_MINUTE=0` disables the chat rate
limit. All counters and limits are in-memory per server process.

Legacy OpenAI-compatible variables (`LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`, optional
`LLM_HTTP_REFERER`/`LLM_APP_TITLE`) remain supported and are appended as provider `openai` when
configured.

### 2.3 Verify locally

```powershell
curl.exe http://127.0.0.1:8765/health
curl.exe http://127.0.0.1:3000/api/health
curl.exe http://127.0.0.1:3000/api/models
curl.exe http://127.0.0.1:3000/api/usage

# Core endpoint smoke (credential-safe)
node scripts\test-ai-gateway.mjs --base=http://127.0.0.1:3000

# Optional live default-model chat smoke (may consume provider quota)
node scripts\test-ai-gateway.mjs --base=http://127.0.0.1:3000 --chat
```

Interpret `/api/health` honestly:

- `llm.ok` / `ready=true` requires at least one configured provider passing its read-only probe and
  PyMOL healthy.
- Ollama `/usage` verifies the key; `/chat` can still return 402 without credits.
- NVIDIA health checks the public model catalog and **does not validate the key**; it reports
  `authValidated: false`. The key is validated on first actual chat.
- Hugging Face and Gemini probes validate token/key + model listing but not remaining quota.

## 3. Verification and test commands

Run before deployment and after changing providers/tools:

```powershell
cd web
npm run lint
npm run build
cd ..
node scripts\test-gateway-fallback.mjs       # local protocol mock tests; requires web build
node scripts\test-ai-gateway-tools.mjs       # tool bridge + live RCSB lookup + cache; needs network
node scripts\test-proteinmpnn-protocol.mjs   # optional ProteinMPNN protocol fixtures; needs network
node scripts\test-ai-gateway.mjs --base=http://127.0.0.1:3000
node scripts\test-ai-gateway.mjs --base=http://127.0.0.1:3000 --chat
# Existing provider-specific tests remain available:
node --env-file=web\.env.local scripts\test-ollama-cloud.mjs
$env:APP_URL = "http://127.0.0.1:3000"; powershell -File scripts\test-render.ps1
```

`scripts/test-gateway-fallback.mjs` starts local mock protocol providers and temporary production
servers on free localhost ports. Its fixture text is **not** scientific data; it exercises health,
model listing, 402 fallback, malformed/empty-stream fallback, timeout fallback, all-provider failure
and HTTP 429 rate limiting. `scripts/test-ai-gateway-tools.mjs` uses a mock LLM fixture to exercise
OpenAI-compatible tool calling but fetches live official RCSB PDB data for PDB 1M17 to verify
evidence and cache reuse. `scripts/test-proteinmpnn-protocol.mjs` tests optional-tool gating and the
documented ProteinMPNN request schema against local protocol fixtures (with a live RCSB backbone
download); its fixture sequence/scores are test data only and do **not** verify NVIDIA NIM access.
Do not point these test servers/harnesses at production.

## 4. Render deployment (existing free-tier services)

The repository's `render.yaml` keeps the two existing free web services:

1. `biostructure` — Next.js app (`rootDir: web`)
2. `biostructure-pymol` — Docker PyMOL service (`rootDir: services/pymol`)

The blueprint has been updated with `LLM_PROVIDER=gateway`, `AI_PROVIDER_ORDER`, timeout/retry,
rate-limit, cache and optional provider variables. Optional provider keys/models are declared with
`sync: false`, so they must be set in the Render dashboard and are never stored in the repository.

**No production Render deployment was triggered or verified by this work.** If your existing
Render service is not automatically blueprinted from `render.yaml`, add the equivalent env vars in
the Render dashboard. Changes to the blueprint env list may require a manual sync/redeploy.

Required/typical Render env on `biostructure`:

| Variable | Value / action |
| --- | --- |
| `NODE_VERSION` | `22` |
| `LLM_PROVIDER` | `gateway` |
| `AI_PROVIDER_ORDER` | `ollama-cloud,nvidia,huggingface,google` |
| `OLLAMA_API_KEY` | Secret (set in dashboard) |
| `OLLAMA_MODEL` | Tool-capable model (set in dashboard) |
| `OLLAMA_BASE_URL` | `https://ollama.com/api` |
| `OLLAMA_THINK` | `false` |
| `OLLAMA_REQUEST_TIMEOUT_MS` | `120000` |
| `NVIDIA_API_KEY` / `NVIDIA_MODEL` | Optional; set only if enabling NVIDIA |
| `HF_TOKEN` / `HF_MODEL` | Optional; set only if enabling Hugging Face with appropriate credits |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | Optional; set only if enabling Gemini |
| `NVIDIA_BIOLOGY_TOOLS` | `true` only if using an NVIDIA key; hide tool with `false` |
| `AI_REQUEST_TIMEOUT_MS` | `120000` |
| `AI_MAX_RETRIES` | `2` |
| `AI_RATE_LIMIT_PER_MINUTE` | `20` (or lower/higher; `0` disables) |
| `BIO_CACHE_TTL_SECONDS` | `3600` |
| `BIO_CACHE_MAX_ENTRIES` | `200` |
| `PYMOL_URL` | `https://biostructure-pymol.onrender.com` |
| `PYMOL_TOKEN` | Shared generated env group value |
| `DEMO_MODE` | `true` |
| `PYMOL_TIMEOUT_MS` | `240000` |

Notes:

- `PYMOL_URL` is read at build time for the `/renders` rewrite. After changing it, redeploy with a
  cleared build cache.
- Render's free Next.js service (512 MB) is sufficient because inference is remote. PyMOL still
  runs in the separate free Docker service; `DEMO_MODE=true` keeps renders within memory limits.
- Free-tier provider keys are for evaluation/prototyping where terms require it (notably NVIDIA API
  Trial Service terms). Review terms/licensing before commercial production use.
- Do not add paid Render plans, GPU instances, or paid provider credits as part of routine deploy.

### Alternative deployments

- **Vercel / other Node hosts:** deploy `web/`, set the same server-side env vars, point `PYMOL_URL`
  at a separately deployed PyMOL service, and ensure outbound HTTPS access to the database hosts and
  configured AI provider endpoints. The PyMOL service is required separately.
- **Small always-on VM:** run the FastAPI PyMOL service (single worker) and `next start` as
  processes, with env set for the gateway and PyMOL. No local model runtime is needed.
- Multi-instance/serverless deployments reset the in-memory rate limit, usage counters and database
  cache per instance; add shared storage/proxy-level protections if those need to be global.

## 5. Operations, security and troubleshooting

### Useful endpoints

- `GET /api/health` — existing UI-compatible `{llm, pymol, ready}` with per-provider gateway details.
- `GET /api/models` — configured namespaced models, display labels and default.
- `GET /api/usage` — in-memory totals, per-provider counters, recent sanitized events, cache and
  rate-limit/config summary. No prompts or keys. Publicly reachable like the rest of the app.
- `POST /api/chat` — existing SSE stream; HTTP 429 JSON with `Retry-After` when rate-limited.

### Troubleshooting

| Symptom | What to check |
| --- | --- |
| `/api/chat` says `No AI providers are configured` | Set at least one provider key + model and restart/redeploy. Check `/api/usage` config for `configured` flags. |
| Ollama provider health `ok=true` but chat HTTP 402 | Key is valid and model listed, but the account lacks inference credits/plan. Add credits/plan only if intended; otherwise configure an optional provider. |
| NVIDIA health says model not listed | Verify the exact ID in the live catalog and update `NVIDIA_MODEL`. |
| NVIDIA health `ok=true` but chat 401/403 | Key was not validated by the public catalog probe. Check `NVIDIA_API_KEY` in server env. |
| NVIDIA chat says tool calling unsupported | Choose a tool-capable model in the NVIDIA catalog; model support is not identical across all models. |
| Hugging Face 402/403/429 or free-tier issue | Check account credits/PRO status and router model ID; Free accounts have no monthly inference credits per current docs. |
| Gemini 400/403 in health | Key invalid or model not available to the project. Check `GEMINI_API_KEY`, `GEMINI_MODEL` and Google project access. |
| Gemini 429 at chat | Free-tier RPM/TPM/RPD limit reached; wait or lower usage. Check Google rate-limit docs. |
| `All configured AI providers failed` | See each provider message in the SSE error and `/api/usage` recent events. HTTP 401/403 = credentials, 402/quota = account credits/limits, 404/model = model configuration, timeout/network = connectivity/timeouts, bad_response = malformed/empty provider stream. |
| Rate limit 429 | `AI_RATE_LIMIT_PER_MINUTE` reached for the client IP; wait for `Retry-After` or adjust only as appropriate. |
| PyMOL lamp offline / `ready=false` | Start the PyMOL service, verify `PYMOL_URL` and `PYMOL_TOKEN`, and check `/health` on the renderer. The AI gateway can still be healthy while PyMOL is offline. |
| Provider key accidentally exposed | Revoke/rotate it at the provider immediately; never commit `web/.env.local`. Logs/probes redact keys but cannot undo a leaked key. |

### Security checklist

- Keys only in Render dashboard/env or local gitignored `web/.env.local`; never in chat, source,
  screenshots, `NEXT_PUBLIC_*`, or `render.yaml` values.
- The app has no built-in user authentication; add an access proxy/login before broad public
  exposure, especially with paid/credit-bearing keys.
- Treat `/api/health`, `/api/models` and `/api/usage` as public unless you add auth/proxy rules.
  They expose provider/model names and counters, not credentials.
- In-memory rate limits trust proxy headers (`x-forwarded-for`). Ensure your host strips client-
  spoofed forwarding headers if that matters.
- Review `/api/usage` and provider consoles regularly; token counters are best-effort.

## 6. Rollback

To return to the original single-provider Ollama Cloud behavior, remove optional provider keys/models
from env and set `AI_PROVIDER_ORDER=ollama-cloud` (or `LLM_PROVIDER=ollama-cloud` with no
`AI_PROVIDER_ORDER`). The gateway remains transparent, `/api/models` lists only the Ollama model,
and existing SSE/UI/PyMOL contracts are unchanged. To disable optional BioNeMo tools while keeping
NVIDIA gateway inference, set `NVIDIA_BIOLOGY_TOOLS=false`.
