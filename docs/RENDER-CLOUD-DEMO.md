# Render cloud demo

This is the production-style layout for the free demo:

```text
Browser
  │
  ▼
Render Web Service 1 — Next.js app
  │  LLM_API_KEY (OpenRouter, server-side only)
  ▼
OpenAI-compatible cloud LLM

Render Web Service 2 — Docker + FastAPI + PyMOL
  ▲
  └── PYMOL_URL + PYMOL_TOKEN
```

The user's PC is **not** part of this path. Local embedded and Ollama modes still
work; the cloud mode is additive and selected with environment variables.

## Fastest path: use the Blueprint

The repository includes `render.yaml` at its root. It defines both services and one
shared, auto-generated `PYMOL_TOKEN`, so you do not have to create the Docker service
by hand or copy the token between services.

1. If a half-created service named `biostructure-pymol` already exists, delete it
   first. In particular, a service created with **Python 3** cannot be changed to
   Docker later.
2. Render Dashboard → **New** → **Blueprint**.
3. Connect the `Biostructure-` repository. Render reads `render.yaml`.
4. When Render prompts for `LLM_API_KEY`, paste your OpenRouter key (`sk-or-v1-...`).
   Leave the generated `PYMOL_TOKEN` alone.
5. Click **Apply** / **Create**.
6. Wait for both services to deploy. The first PyMOL Docker build takes several
   minutes because it downloads PyMOL, Mesa, and Xvfb.
7. Open `https://biostructure.onrender.com/api/health`. Expect both `"ok": true`
   values and `"ready": true`:

```json
{
  "llm": { "ok": true, "provider": "openai", "model": "openai/gpt-oss-120b" },
  "pymol": { "ok": true, "detail": "3.2.0a" },
  "ready": true
}
```

The Blueprint assumes the Next.js service is named exactly `biostructure` and the
PyMOL service is named exactly `biostructure-pymol`. If your existing Next.js
service has a different name, change the `name:` value in `render.yaml` before
applying the Blueprint, or delete the old service and let the Blueprint create
`biostructure`.

The manual steps below remain available if you prefer to configure each service in
the dashboard.

## 1. Which LLM to use

Use **OpenRouter** for the demo. It gives one OpenAI-compatible API for many
open-weight and proprietary models, and its prepaid credits make a 1M-token demo
budget very cheap.

### OpenRouter (recommended)

| Render variable | Value |
| --- | --- |
| `LLM_PROVIDER` | `openai` |
| `LLM_BASE_URL` | `https://openrouter.ai/api/v1` |
| `LLM_API_KEY` | your OpenRouter key |
| `LLM_MODEL` | `openai/gpt-oss-120b` |
| `LLM_HTTP_REFERER` | `https://biostructure.onrender.com` |
| `LLM_APP_TITLE` | `BioStructure Agent` |

`LLM_PROVIDER=openai` means "use the OpenAI-compatible protocol"; it does not mean
the OpenAI company. `LLM_HTTP_REFERER` and `LLM_APP_TITLE` are optional OpenRouter
attribution headers; the app only sends them when the base URL is
`openrouter.ai`.

Suggested models:

| Model | Input / 1M | Output / 1M | Notes |
| --- | ---: | ---: | --- |
| `openai/gpt-oss-120b` | $0.09 | $0.36 | Open-weight, reliable tool calling |
| `openai/gpt-oss-20b` | $0.03 | $0.13 | Cheaper, less reliable on long agent loops |
| `qwen/qwen4-35b-a3b` | $0.024 | $0.144 | 1M context, tool calling |
| `deepseek/deepseek-v4-flash` | $0.09 | $0.18 | Cheap, tool calling |
| `nvidia/nemotron-3.5-lightning:free` | free | free | Free but rate-limited |
| `openrouter/free` | free | free | Router; model varies, rate-limited |

At roughly 12K–18K tokens per agent question, **1M tokens is about 55–80 demo
prompts**. With `openai/gpt-oss-120b`, 1M tokens costs well under $1. A $5–$10
OpenRouter credit balance is enough for a long demo.

Free OpenRouter models do not require credits, but they have low request limits
and may be queued. Use a paid model for a smooth demo.

### Groq (free alternative)

| Render variable | Value |
| --- | --- |
| `LLM_PROVIDER` | `openai` |
| `LLM_BASE_URL` | `https://api.groq.com/openai/v1` |
| `LLM_API_KEY` | your Groq key |
| `LLM_MODEL` | `openai/gpt-oss-120b` |

Groq is fast and free, but its free plan allows only **8,000 tokens per minute**.
The agent retries automatically, so answers can take 1–2 minutes.

### Gemini (alternative)

| Render variable | Value |
| --- | --- |
| `LLM_PROVIDER` | `openai` |
| `LLM_BASE_URL` | `https://generativelanguage.googleapis.com/v1beta/openai` |
| `LLM_API_KEY` | your Gemini API key |
| `LLM_MODEL` | `gemini-3.5-flash-lite` |

If that Gemini model is unavailable to your project, open AI Studio → Models and
copy the exact code of a current Flash model.

**Never paste an API key into chat or commit it.** Put it directly into Render's
environment-variable screen.

## 2. Create the PyMOL Render service

Do this only after the Dockerfile has been pushed to `main`.

1. Render Dashboard → **New** → **Web Service**.
2. Connect the `Biostructure-` repository.
3. Set:
   - **Name:** `biostructure-pymol`
   - **Language:** Docker
   - **Root Directory:** `services/pymol`
   - **Dockerfile Path:** `Dockerfile`
   - **Plan:** Free
   - **Region:** the same region as the Next.js service
   - **Health Check Path:** `/health`
4. Add environment variables:
   - `PYMOL_TOKEN` — generate a long random string and save it; the Next.js
     service must use the exact same value. For example, in PowerShell:
     `-join ((48..57)+(65..90)+(97..122) | Get-Random -Count 40 | ForEach-Object {[char]$_})`
   - `ALLOWED_ORIGINS` — `https://biostructure.onrender.com` (optional; the
     server-to-server calls do not need CORS, but it keeps the service tidy).
5. Click **Create Web Service** and wait for the first build. The first build
   downloads PyMOL and Mesa, so it can take several minutes.
6. Open `https://<your-pymol-service>.onrender.com/health`. It should return
   `{"status":"ok",...}`. The first request may take 30–60 seconds while the free
   instance wakes up.

Do **not** attach a persistent disk. The container writes coordinates and PNGs to
`/tmp/biostructure/`, which is writable and disappears on restart. That is fine for
a demo.

## 3. Configure the existing Next.js service

In the Render dashboard, open the existing `biostructure` web service → **Environment**.

Add or update:

```text
LLM_PROVIDER=openai
LLM_BASE_URL=https://openrouter.ai/api/v1
LLM_API_KEY=<your OpenRouter key>
LLM_MODEL=openai/gpt-oss-120b
LLM_HTTP_REFERER=https://biostructure.onrender.com
LLM_APP_TITLE=BioStructure Agent
PYMOL_URL=https://<your-pymol-service>.onrender.com
PYMOL_TOKEN=<the same random string as the PyMOL service>
DEMO_MODE=true
PYMOL_TIMEOUT_MS=240000
```

Keep the existing build/start settings for the Next.js service. If it is rooted at
`web`, the usual commands are:

```text
Build Command: npm install && npm run build
Start Command: npm run start -- -p $PORT
```

Then:

1. **Manual Deploy** → **Clear build cache & deploy**.
   `PYMOL_URL` is read by `next.config.ts` at build time, so a normal restart is not
   enough after changing it.
2. Wait for the deploy to finish.
3. Open `https://biostructure.onrender.com/api/health`. Expected shape:

```json
{
  "llm": { "ok": true, "provider": "openai", "model": "openai/gpt-oss-120b", "detail": "openai/gpt-oss-120b" },
  "pymol": { "ok": true, "detail": "3.2.0a" },
  "ready": true
}
```

4. Open `https://biostructure.onrender.com/api/models`. It should return the
   configured model, not an empty list.

## 4. Smoke test

Ask:

> Show me the EGFR kinase domain bound to erlotinib.

Expected sequence:

1. The agent resolves EGFR through UniProt.
2. It finds an experimental PDB structure and loads it into the 3D viewer.
3. It calls PyMOL and returns one ray-traced image.
4. The evidence cards show the database records.
5. The header lamps show **LLM ready** and **PyMOL ready**.

The first cloud request of the day may be slow because Render free services sleep.
Subsequent requests are faster.

## 5. Free-tier limits and what to expect

- Render free web services have **512 MB RAM**, low CPU, and spin down when idle.
- `DEMO_MODE=true` reduces renders to **640 × 480**, one front view. This keeps
  PyMOL inside the 512 MB memory budget.
- Large multi-chain complexes or surface renders can still be slow. If PyMOL is
  repeatedly OOM-killed, move the same Docker image to Google Cloud Run's free
  tier (more memory and CPU within the monthly quota) or use a paid Render instance.
- Cloud LLM free tiers have rate limits. For a public demo, set a spending cap in
  the provider console.
- The app currently has no user authentication. Keep the demo link private, set a
  provider spending limit, and add authentication before a broad public launch.

## 6. Switching back to local mode

On your PC, keep `web/.env.local` as it is. Embedded mode needs:

```text
LLM_PROVIDER=embedded
EMBEDDED_MODEL_PATH=../models/qwen3.5-4b.gguf
EMBEDDED_MODEL_NAME=qwen3.5-4b
PYMOL_URL=http://127.0.0.1:8765
```

If you prefer Ollama instead:

```text
LLM_PROVIDER=ollama
OLLAMA_URL=http://127.0.0.1:11434
OLLAMA_MODEL=qwen3.5:4b
PYMOL_URL=http://127.0.0.1:8765
```

With no LLM variables at all, the app now defaults to embedded mode. The cloud
variables above are only for Render.
