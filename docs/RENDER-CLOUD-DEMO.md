# Render cloud deployment (Ollama Cloud + PyMOL)

> **Multi-provider AI gateway update:** the default remains Ollama Cloud, and `render.yaml` now
> configures `LLM_PROVIDER=gateway` with optional NVIDIA NIM, Hugging Face and Google Gemini keys
> (`sync: false`), gateway timeout/retry/rate-limit/cache settings and optional NVIDIA BioNeMo tools.
> No production Render deployment was triggered by the gateway work. See
> [`DEPLOYMENT_GUIDE.md`](DEPLOYMENT_GUIDE.md) for the current environment and verification steps.

This is the prepared production-style layout:

```text
Browser
  │
  ▼
Render Web Service 1 — Next.js app
  │  OLLAMA_API_KEY (server-side only)
  ▼
Ollama Cloud — https://ollama.com/api (native /chat, /usage, /show)

Render Web Service 2 — Docker + FastAPI + PyMOL
  ▲
  └── PYMOL_URL + PYMOL_TOKEN
```

The user's PC is **not** part of this path. No GPU, Ollama daemon, model file or local model runtime
is needed. The app uses Ollama Cloud for every LLM completion and keeps all scientific tools,
database requests and PyMOL rendering intact.

## Before you deploy

1. Create an Ollama Cloud API key at <https://ollama.com/settings/keys>.
2. Make sure the account has **usage credits or an active plan**. The current migration test key
   authenticated and could read metadata but returned **HTTP 402** on chat because the account had
   no credits. The app reports this safely, but inference will not work until credits/plan are active.
3. Choose a **tool-capable** model. Do not hardcode one silently: check `/api/show` and set
   `OLLAMA_MODEL`. For example, `gpt-oss:120b` advertised `completion`, `tools`, `thinking` on
   Ollama Cloud:

   ```powershell
   $headers = @{ Authorization = "Bearer $env:OLLAMA_API_KEY" }
   Invoke-RestMethod -Uri "https://ollama.com/api/show" -Method Post `
     -Headers $headers -ContentType "application/json" `
     -Body (@{ model = "gpt-oss:120b" } | ConvertTo-Json)
   ```

   If `capabilities` lacks `tools`, the model cannot drive the scientific tools.

## Fastest path: use the Blueprint

The repository root contains `render.yaml`. It defines both services and one shared,
auto-generated `PYMOL_TOKEN`.

1. If a half-created service named `biostructure-pymol` already exists, delete it first. A service
   created as **Python 3** cannot later be changed to **Docker**.
2. Render Dashboard → **New** → **Blueprint**.
3. Connect the repository. Render reads `render.yaml`.
4. Render prompts for the two unsynced variables:
   - `OLLAMA_API_KEY` — paste the Ollama Cloud key;
   - `OLLAMA_MODEL` — enter a tool-capable model name, e.g. `gpt-oss:120b`.
   Leave the generated `PYMOL_TOKEN` alone.
5. Click **Apply** / **Create**.
6. Wait for both services to deploy. The first PyMOL Docker build takes several minutes because it
   installs PyMOL, Mesa and Xvfb.
7. Open `https://biostructure.onrender.com/api/health`. Expected shape when both services and the
   key/model are valid:

   ```json
   {
     "llm": {
       "ok": true,
       "provider": "ollama-cloud",
       "label": "Ollama Cloud",
       "model": "gpt-oss:120b",
       "detail": "gpt-oss:120b"
     },
     "pymol": { "ok": true, "detail": "3.2.0a" },
     "ready": true
   }
   ```

   The example model is illustrative; use your actual `OLLAMA_MODEL`.

8. Open `https://biostructure.onrender.com/api/models`. It should show the configured model with
   `supportsTools: true` when `/api/show` advertises tools.

The Blueprint assumes the Next.js service is named `biostructure` and the PyMOL service is
`biostructure-pymol`. If an existing Next.js service has a different name or URL, adjust the
`name:` value in `render.yaml` or use the manual steps below.

> `/api/health` validates the key through the read-only `/api/usage` endpoint and the model through
> `/api/show`. It cannot know whether the account has credits without making a billable chat request.
> Always run the chat smoke test below; HTTP 402 is surfaced clearly to the user.

## Manual setup

### 1. Create the PyMOL Render service

1. Render Dashboard → **New** → **Web Service**.
2. Connect the repository.
3. Set:
   - **Name:** `biostructure-pymol`
   - **Language:** Docker
   - **Root Directory:** `services/pymol`
   - **Dockerfile Path:** `Dockerfile`
   - **Plan:** Free
   - **Region:** same region as the Next.js service
   - **Health Check Path:** `/health`
4. Add environment variables:
   - `PYMOL_TOKEN` — generate a long random string and save it; the Next.js service must use the
     exact same value. For example in PowerShell:
     `-join ((48..57)+(65..90)+(97..122) | Get-Random -Count 40 | ForEach-Object {[char]$_})`
   - `ALLOWED_ORIGINS` — `https://biostructure.onrender.com` (optional; server-to-server calls do
     not need CORS, but it keeps the service tidy).
5. Create the service and wait for the first build.
6. Open `https://<your-pymol-service>.onrender.com/health`. It should return
   `{"status":"ok",...}`. The first request may take 30–60 seconds while the free instance wakes up.

Do **not** attach a persistent disk. Coordinates and PNGs live under `/tmp/biostructure/`, which is
writable and disappears on restart.

### 2. Configure the Next.js service

In Render Dashboard → the `biostructure` web service → **Environment**, add or update:

```text
NODE_VERSION=22
LLM_PROVIDER=ollama-cloud
OLLAMA_BASE_URL=https://ollama.com/api
OLLAMA_API_KEY=<your Ollama Cloud key>
OLLAMA_MODEL=<tool-capable model, e.g. gpt-oss:120b>
OLLAMA_THINK=false
OLLAMA_REQUEST_TIMEOUT_MS=120000
PYMOL_URL=https://<your-pymol-service>.onrender.com
PYMOL_TOKEN=<same random string as the PyMOL service>
DEMO_MODE=true
PYMOL_TIMEOUT_MS=240000
```

Do not set `LLM_PROVIDER=openai` or the legacy `LLM_*` variables for the Ollama Cloud path. Those
remain only as an optional non-local compatibility fallback.

Build/start settings when rooted at `web`:

```text
Build Command: npm install && npm run build
Start Command: npm run start -- -p $PORT
```

Then:

1. **Manual Deploy** → **Clear build cache & deploy**.
   `PYMOL_URL` is read by `next.config.ts` at build time, so a normal restart is not enough after
   changing it.
2. Wait for the deploy to finish.
3. Open `https://biostructure.onrender.com/api/health` and confirm `llm.ok` and `pymol.ok`.
4. Run the smoke test from a machine with the env values available:

   ```powershell
   $env:APP_URL = "https://biostructure.onrender.com"
   node --env-file=web\.env.local scripts\test-ollama-cloud.mjs
   ```

   The script never prints the key. Exit code `0` = all passed; `2` = blocked/skipped (for example
   HTTP 402 no credits); `1` = failure.

## Smoke test

Ask:

> Show me the EGFR kinase domain bound to erlotinib.

Expected sequence:

1. The agent resolves EGFR through UniProt.
2. It finds an experimental PDB structure and loads it into the 3D viewer.
3. It calls PyMOL and returns one ray-traced image.
4. Evidence cards show the database records.
5. The header lamps show **Ollama Cloud ready** and **PyMOL ready**.

The first cloud request of the day may be slow because Render free services sleep. Subsequent
requests are faster. If chat is configured correctly but returns an HTTP 402 error, add Ollama Cloud
credits or activate a plan.

## Troubleshooting Render

| Symptom | Cause / fix |
| --- | --- |
| `llm.ok: false`, `OLLAMA_API_KEY is not set` | Add the variable to the Next.js service and restart/redeploy. |
| `llm.ok: false`, `authentication failed` | Key is wrong/revoked. Replace `OLLAMA_API_KEY`. |
| `llm.ok: false`, model unavailable | Check exact name in `/api/tags`; update `OLLAMA_MODEL` and restart. |
| `llm.ok: true` but chat says HTTP 402 | Account has no inference credits/active plan. Add credits or subscribe; metadata checks alone cannot detect this. |
| Chat says HTTP 429 | Rate or usage limit hit; wait or check the plan. |
| `/api/render` returns `{"detail":"Unauthorized"}` | The `PYMOL_TOKEN` on the Next.js and PyMOL services differs. Copy the exact same value to both and redeploy. |
| PyMOL health shows `unknown` | The app reached `/health` but no version field was returned; check the PyMOL service logs. |
| Images 404 | `PYMOL_URL` is wrong or changed without a rebuild. Set it and **Clear build cache & deploy**. |

## Switching the model later

1. Pick a tool-capable model from `/api/tags` and verify it with `/api/show`.
2. Update `OLLAMA_MODEL` in the Next.js service's Environment screen.
3. Restart or redeploy the Next.js service.
4. Confirm `/api/models` shows the new model with `supportsTools: true`, then run the smoke test.

`/api/models` intentionally returns the one configured `OLLAMA_MODEL` after validating the key and
capabilities; it does not probe every cloud model, avoiding fan-out requests and rate-limit noise.

## Free-tier limits and security

- Render free web services have **512 MB RAM**, low CPU, and spin down when idle.
- `DEMO_MODE=true` reduces renders to **640×480**, one front view, keeping PyMOL within budget.
- Large multi-chain complexes or surface renders can still be slow. If PyMOL is repeatedly OOM-killed,
  move the same Docker image to a host with more memory or use a paid Render instance.
- Ollama Cloud usage is billed/limited by your Ollama Cloud account. Set a spending or usage limit
  there if available.
- The app has **no user authentication**. Keep the demo link private, set provider spending limits,
  and add authentication before a broad public launch.
- Never commit keys or paste them into client-side code. `OLLAMA_API_KEY` and `PYMOL_TOKEN` stay in
  server-side environment variables only.
