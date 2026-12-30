# Running and Deploying BioStructure Agent

BioStructure has two runtime pieces on your side:

1. the **Next.js** app (UI, API routes, agent, scientific tools);
2. the **PyMOL** service (FastAPI + `pymol-open-source`, headless rendering).

LLM inference is **not** run locally. The agent calls the official **Ollama Cloud API** at
`https://ollama.com/api` using a server-side bearer key. No local Ollama daemon, GPU, model
download or `node-llama-cpp` binary is required.

> **Multi-provider AI gateway update:** Ollama Cloud remains the default, and an optional
> provider-independent gateway now supports NVIDIA NIM, Hugging Face and Google Gemini as
> env-configured fallbacks, plus an optional hosted ProteinMPNN tool. See
> [`DEPLOYMENT_GUIDE.md`](DEPLOYMENT_GUIDE.md), [`CLOUD_AI_ARCHITECTURE.md`](CLOUD_AI_ARCHITECTURE.md) and
> [`AI_PROVIDER_AND_COST_ANALYSIS.md`](AI_PROVIDER_AND_COST_ANALYSIS.md) for the current setup;
> the Ollama-specific commands below remain valid.

---

## 1. Run it locally

### 1.1 What you need

- Windows, macOS or Linux.
- **Node.js 20+** (tested on 24).
- **Python 3.12** plus **uv** (PyMOL has no 3.13 wheels).
- An **Ollama Cloud API key** from <https://ollama.com/settings/keys>.
- **Ollama Cloud usage credits or an active plan.** Without them, metadata and `/api/usage` work
  but `/api/chat` returns HTTP 402.
- A **tool-capable Ollama Cloud model** name set in `OLLAMA_MODEL`.
- Internet access for Ollama Cloud, the scientific databases and coordinate hosts.

### 1.2 First-time install

```powershell
# From the repository root
cd services\pymol
uv venv .venv --python 3.12
uv pip install --python .venv\Scripts\python.exe -r requirements.txt

cd ..\..\web
npm install
Copy-Item .env.example .env.local
```

Edit `web\.env.local`:

```dotenv
LLM_PROVIDER=ollama-cloud
OLLAMA_API_KEY=<your Ollama Cloud key>
OLLAMA_MODEL=<tool-capable cloud model, e.g. gpt-oss:120b>
OLLAMA_BASE_URL=https://ollama.com/api
OLLAMA_THINK=false
OLLAMA_REQUEST_TIMEOUT_MS=120000
PYMOL_URL=http://127.0.0.1:8765
```

The key is server-side only and is never sent to the browser. Do not commit `.env.local`.

To see the models available to your account and inspect a model's capabilities:

```powershell
$headers = @{ Authorization = "Bearer $env:OLLAMA_API_KEY" }
Invoke-RestMethod -Uri "https://ollama.com/api/tags" -Headers $headers

Invoke-RestMethod -Uri "https://ollama.com/api/show" -Method Post `
  -Headers $headers -ContentType "application/json" `
  -Body (@{ model = "gpt-oss:120b" } | ConvertTo-Json)
```

Pick a model whose `capabilities` include `tools`. `OLLAMA_MODEL` is intentionally configurable; the
code does not hardcode a model.

### 1.3 Start

```powershell
# From the repository root
.\start.ps1
```

The script opens two terminals (PyMOL on `:8765`, Next.js on `:3000`) and then the browser. It warns
if `web\.env.local` is missing.

Manual alternative:

```powershell
# Terminal A
cd services\pymol
.\.venv\Scripts\python.exe -m uvicorn server:app --host 127.0.0.1 --port 8765 --workers 1

# Terminal B
cd web
npm run dev
```

Open <http://localhost:3000>. The first request goes to Ollama Cloud, not a local model.

### 1.4 Verify

```powershell
curl.exe http://127.0.0.1:8765/health
curl.exe http://127.0.0.1:3000/api/health
curl.exe http://127.0.0.1:3000/api/models
```

`/api/health` checks:

- `llm`: Ollama Cloud key accepted by the read-only `/api/usage` endpoint, and `OLLAMA_MODEL`
  available via `/api/show`;
- `pymol`: the render service `/health` responds.

The LLM lamp cannot detect an exhausted credit balance without making a billable chat request. Send a
test chat or run `scripts\test-ollama-cloud.mjs`; HTTP 402 is surfaced as a clear account/credits
error.

```powershell
# Full cloud smoke test (key, model, tags, minimal inference)
node --env-file=web\.env.local scripts\test-ollama-cloud.mjs

# Also exercise the running app endpoints
$env:APP_URL = "http://127.0.0.1:3000"
node --env-file=web\.env.local scripts\test-ollama-cloud.mjs
```

The script exits `0` when every check passes, `1` on a failure, and `2` when a check is skipped or
blocked by account credits/rate limits. It never prints the API key.

### 1.5 Stop

Press `Ctrl+C` in each terminal, or close the windows. The services are independent.

### 1.6 Common problems

| Problem | Fix |
| --- | --- |
| `Python venv missing` | Re-run the `uv venv` / `uv pip install` steps with Python 3.12. |
| `pymol` import fails | You are probably on Python 3.13; recreate the venv with 3.12. |
| Health says `OLLAMA_API_KEY is not set` | Set `OLLAMA_API_KEY` in `web\.env.local`, then restart Next.js. |
| Health says `authentication failed` | The key is missing, revoked or wrong. Create/rotate it in Ollama Cloud settings. |
| Health says model unavailable | Check the exact `OLLAMA_MODEL` name with `/api/tags`; model names are case/punctuation sensitive. |
| Health says `tool calling not advertised` | Pick a model whose `/api/show` capabilities include `tools`. |
| Chat error mentions HTTP 402 / credits | Add usage credits or activate an Ollama Cloud plan. Metadata checks still pass with zero credits. |
| Chat error mentions HTTP 429 | Wait for the rate/usage window to reset or check your Ollama Cloud plan. |
| Timeout / network error | Check outbound HTTPS access to `ollama.com`; raise `OLLAMA_REQUEST_TIMEOUT_MS` if needed. |
| PyMOL lamp red | Start uvicorn on port 8765 or fix `PYMOL_URL`. |
| Render says Unauthorized on Render | The Next.js and PyMOL `PYMOL_TOKEN` values differ. Set the same value on both services. |
| Port already in use | `netstat -ano | findstr :3000` (or `:8765`) and stop the PID. |
| Browser viewer blank | Check WebGL support and the browser console; try Chrome/Edge. |

### 1.7 Production mode locally

```powershell
cd web
npm run build
npm run start -- -p 3000
```

Keep PyMOL running with `--workers 1` and no `--reload`.

### 1.8 Lint and build checks

```powershell
cd web
npm run lint
npm run build
```

---

## 2. What deployment requires

| Component | Hosting requirement |
| --- | --- |
| Next.js UI + API routes | Node host with long-lived HTTP/SSE support. No GPU or large RAM. |
| PyMOL service | Python + PyMOL + OpenGL/Xvfb; a Docker service is the simplest path. |
| Ollama Cloud inference | Outbound HTTPS to `https://ollama.com/api`; no local model runtime. |

Render is the prepared deployment target. An alternative split (Vercel for Next.js + a Hugging Face
Docker Space for PyMOL) is possible if you set the same Ollama Cloud variables and `PYMOL_URL`.

---

## 3. Render (recommended)

The repository contains `render.yaml` with both services and a shared generated `PYMOL_TOKEN`.
See [RENDER-CLOUD-DEMO.md](RENDER-CLOUD-DEMO.md) for click-by-click Blueprint and manual steps.

Required Next.js service variables on Render:

| Variable | Required | Value |
| --- | --- | --- |
| `OLLAMA_API_KEY` | Yes | Your Ollama Cloud key (secret). |
| `OLLAMA_MODEL` | Yes | Tool-capable model, e.g. `gpt-oss:120b` after checking `/api/show`. |
| `OLLAMA_BASE_URL` | Yes | `https://ollama.com/api` |
| `LLM_PROVIDER` | Recommended | `ollama-cloud` |
| `OLLAMA_THINK` | No | `false` (default) |
| `OLLAMA_REQUEST_TIMEOUT_MS` | No | `120000` (default) |
| `PYMOL_URL` | Yes | `https://<your-pymol-service>.onrender.com` |
| `PYMOL_TOKEN` | Yes | Same value as the PyMOL service. |
| `DEMO_MODE` | No | `true` to keep the free PyMOL service within 512 MB. |
| `PYMOL_TIMEOUT_MS` | No | `240000` (default) |

`OLLAMA_MODEL` is read at runtime and can be changed in the Render Environment screen followed by a
service restart. `PYMOL_URL` is read at build time by `next.config.ts` for the `/renders/*` rewrite;
changing it requires a redeploy with a cleared build cache.

---

## 4. Other deployment notes

### 4.1 Vercel + Hugging Face Space (alternative)

- **PyMOL** can run in a Hugging Face Docker Space if the container listens on port `7860` and binds
  `0.0.0.0`; use `services/pymol/Dockerfile` as the starting point and expose `/health`.
- **Next.js** on Vercel: set `OLLAMA_API_KEY`, `OLLAMA_MODEL`, `OLLAMA_BASE_URL=https://ollama.com/api`,
  `PYMOL_URL=https://<space-host>` and `LLM_PROVIDER=ollama-cloud`.
- Serverless duration limits can clamp `/api/chat` (`maxDuration = 300`) and `/api/render`. Use a
  container host if long multi-tool turns are cut off.
- Rewrites use `PYMOL_URL` at build time; set it before deploying.

### 4.2 Oracle Cloud / VPS

A small always-on VM can run the same two local processes plus Ollama Cloud. Install Node 20+,
Python 3.12, `uv`, and the PyMOL requirements; set `OLLAMA_*` and `PYMOL_URL`; run uvicorn with one
worker and Next.js in production mode. Keep 8765 private and put TLS/authentication in front of the
public app. No GPU or local model is needed.

### 4.3 Hosts that are a poor fit

- **Vercel alone** cannot run the PyMOL Python service.
- **Netlify / Cloudflare Pages** are static/serverless only; no long-running Python/PyMOL.
- A host is only ruled out by PyMOL, not by LLM memory requirements anymore.

---

## 5. Environment variable reference

| Variable | Where | Required | Meaning |
| --- | --- | --- | --- |
| `OLLAMA_API_KEY` | Next.js server | Yes | Ollama Cloud bearer key; never expose to the browser. |
| `OLLAMA_MODEL` | Next.js server | Yes | Tool-capable Ollama Cloud model name. |
| `OLLAMA_BASE_URL` | Next.js server | No | Defaults to `https://ollama.com/api`. |
| `OLLAMA_THINK` | Next.js server | No | `false` default; disable reasoning tokens where supported. |
| `OLLAMA_REQUEST_TIMEOUT_MS` | Next.js server | No | Per-request timeout; default `120000`. |
| `LLM_PROVIDER` | Next.js server | No | `ollama-cloud` default; optional `openai` compatibility fallback. |
| `PYMOL_URL` | Next.js server + build | No locally | Renderer endpoint; default `http://127.0.0.1:8765`. |
| `PYMOL_TOKEN` | Next.js + PyMOL | On Render | Shared secret for PyMOL endpoints. |
| `DEMO_MODE` | Next.js server | No | One 640×480 render per request on the free tier. |
| `PYMOL_TIMEOUT_MS` | Next.js server | No | PyMOL request timeout; default `240000`. |
| `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` | Next.js server | No | Legacy optional OpenAI-compatible provider only. |

Never commit real keys. The browser never receives these server-side values. If you change
`PYMOL_URL`, rebuild or redeploy because `next.config.ts` uses it in `rewrites()`.

---

## 6. Security checklist for any public deployment

- The app has **no authentication**. Add a login or access proxy before sharing publicly.
- Do not expose PyMOL (`8765`) directly; only the web app should be public.
- PyMOL enables CORS for configured origins; keep it protected by `PYMOL_TOKEN` and a private
  network path where possible.
- Rate-limit public access; Ollama Cloud inference and ray tracing cost money/CPU.
- Treat database text as untrusted input; the tools are read-only, but prompt injection is still
  possible.
- Use HTTPS everywhere and rotate `OLLAMA_API_KEY` / `PYMOL_TOKEN` if exposed.

---

## 7. Recommendation

| Goal | Best option |
| --- | --- |
| Use it locally | `.\start.ps1` with Ollama Cloud env vars and local PyMOL |
| Public demo | Render Blueprint (`render.yaml`) with Ollama Cloud + Docker PyMOL |
| Alternative demo | Vercel + Hugging Face Docker Space + Ollama Cloud |
| Always-on personal server | Small VPS / Oracle VM running Next.js + PyMOL; inference stays on Ollama Cloud |

There is no local-model deployment mode anymore. For the Render walkthrough, continue to
[RENDER-CLOUD-DEMO.md](RENDER-CLOUD-DEMO.md).
