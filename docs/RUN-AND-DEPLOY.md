# Running and Deploying BioStructure Agent

This guide covers two things:

1. **Running it on your own machine** (the normal way, completely free).
2. **Putting it online for free**, with the trade-offs of each option.

The app is not a normal static website. It needs three things running at the same time:
a local LLM (Ollama), a Python/PyMOL render service, and the Next.js web app. That shape
determines which hosts can run it.

> **Current cloud path:** the Render demo now uses a hosted OpenAI-compatible LLM
> (Groq or Gemini) plus a Dockerized PyMOL service. See
> [`RENDER-CLOUD-DEMO.md`](RENDER-CLOUD-DEMO.md) for the exact steps. The options below
> remain useful background and local fallbacks.

---

## 1. Run it locally (recommended)

### 1.1 What you need

- Windows, macOS or Linux.
- **Node.js 20+** (tested on 24).
- **Python 3.12** plus **uv** (PyMOL has no 3.13 wheels).
- **Ollama** with a tool-capable model (`qwen3.5:4b` is the default).
- Internet access for the scientific databases.
- Optional: an NVIDIA/AMD GPU for faster model inference. CPU works but is slow.

### 1.2 First-time install (PowerShell, Windows)

```powershell
# From the repository root
cd services\pymol
uv venv .venv --python 3.12
uv pip install --python .venv\Scripts\python.exe -r requirements.txt

cd ..\..\web
npm install
```

### 1.3 Start Ollama

```powershell
ollama serve
ollama pull qwen3.5:4b
```

`ollama serve` is unnecessary if the Ollama desktop app is already running.

### 1.4 Start the app

```powershell
# From the repository root
.\start.ps1
```

The script opens two terminals (PyMOL on `:8765`, Next.js on `:3000`) and then the
browser. Ollama must already be running.

If you prefer manual terminals:

```powershell
# Terminal A
cd services\pymol
.\.venv\Scripts\python.exe -m uvicorn server:app --host 127.0.0.1 --port 8765 --workers 1

# Terminal B
cd web
npm run dev
```

Open <http://localhost:3000>.

### 1.5 Verify

```powershell
curl.exe http://127.0.0.1:8765/health
curl.exe http://127.0.0.1:3000/api/health
```

In the app, both lamps in the header should be green. If port 3000 is already used,
Next.js picks 3001 or asks; use the URL printed in its terminal.

### 1.6 Stop

Press `Ctrl+C` in each terminal, or close the windows. The services are independent.

### 1.7 Common startup problems

| Problem | Fix |
| --- | --- |
| `Python venv missing` | Re-run the `uv venv` / `uv pip install` steps with Python 3.12. |
| `pymol` import fails | You are probably on Python 3.13; recreate the venv with 3.12. |
| Header lamps red | Start Ollama and the uvicorn service; check the two health URLs. |
| Model list says "detecting…" | `ollama list`; pull a model; refresh. |
| Port already in use | `netstat -ano | findstr :3000` (or `:8765`) and stop the PID. |
| Browser viewer blank | Check WebGL support and the browser console; try Chrome/Edge. |
| Turns take 1–2 minutes | Normal for a 4B model on CPU. A GPU or a smaller model helps. |

### 1.8 Production mode locally

```powershell
cd web
npm run build
npm start
```

Keep the PyMOL service running with `--workers 1` and no `--reload`.

---

## 2. What "deploy" actually requires

| Component | Can it run on a normal free web host? | Why |
| --- | --- | --- |
| Next.js UI + API routes | Yes, mostly | Node serverless/container. Needs long request support for SSE. |
| PyMOL service | No on most PaaS | Needs Python + PyMOL + OpenGL/Xvfb; memory and startup limits. |
| Ollama + 4B model | No on most free PaaS | Needs several GB of RAM/disk and sustained CPU/GPU. |

So a full free deployment means either:

- keep the heavy parts on a machine you control (your PC or a free VM), or
- split the app: UI on one host, PyMOL on another, LLM via a hosted API.

---

## 3. Option A — Keep it local, share with a free tunnel (easiest)

Best for a demo or a collaborator. Your machine does all the work; the internet only
gets a temporary HTTPS URL.

1. Start Ollama, PyMOL and Next.js as in section 1.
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
**Security:** the app has no login. Anyone with the URL can use your model and PyMOL and
consume your CPU/GPU. Stop the tunnel when finished, or put Cloudflare Access (free tier)
in front of it.

For a stable hostname, create a named Cloudflare Tunnel and attach a domain. Cloudflare's
free plan covers DNS and TLS.

---

## 4. Option B — Vercel + Hugging Face Space + hosted LLM

Split the three pieces across free tiers.

### 4.1 PyMOL service on Hugging Face Spaces (Docker, free CPU)

Hugging Face Spaces can run a Docker container with Python and PyMOL. Create a **Docker**
Space and use a `Dockerfile` like:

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
`https://<user>-<space>.hf.space`; rendered images are then at
`https://<user>-<space>.hf.space/renders/<file>.png`.

Notes:

- The free CPU tier is typically 2 vCPU and 16 GB RAM, with cold starts and sleep after
  inactivity. Check the current limits.
- The cache and renders directories are ephemeral; they reset when the Space restarts.
- PyMOL rendering is CPU-bound; a quad view may take several seconds.

### 4.2 Next.js on Vercel (Hobby, free)

1. Push the repository to GitHub.
2. Import it in Vercel.
3. Set **Root Directory** to `web`.
4. Add environment variables:

   ```
   PYMOL_URL=https://<user>-<space>.hf.space
   OLLAMA_URL=https://<your-llm-endpoint>
   OLLAMA_MODEL=<model-name>
   ```

5. Deploy. Vercel builds and serves the UI and the `/api/*` routes.

Important limits:

- **Function duration.** The chat route sets `maxDuration = 300`, but the Hobby plan may
  clamp it well below that (currently around 60 s, depending on plan/region). A slow 4B
  model can exceed that. Lower the turn time, use a faster hosted model, or use a
  container host instead of serverless.
- **Render timeout.** `/api/render` allows 240 s; the same serverless limit applies.
- **Rewrites.** `next.config.ts` reads `PYMOL_URL` when the app is built, so set the
  variable before deploying and redeploy after changing it.
- **No persistent disk.** Do not rely on local files for state.

### 4.3 The LLM

The code currently speaks only the **Ollama API**. Three ways to host it:

1. **Ollama Cloud / a remote Ollama server.** Set `OLLAMA_URL` and, if the endpoint needs
   authentication, add an `Authorization` header in `lib/ollama.ts`.
2. **A free OpenAI-compatible provider** (Groq, Google AI Studio, OpenRouter free models,
   etc.). These need a small adapter: convert the project's message/tool schema to the
   provider's format and convert the streamed tool calls back into `AgentEvent`s. Tool
   calling support and rate limits vary; a model without tools cannot drive the app.
3. **Your own machine through a tunnel.** Run Ollama locally, expose it with
   `cloudflared`, and point `OLLAMA_URL` at the tunnel. This is free but the machine must
   stay on, and exposing an unauthenticated Ollama endpoint is risky.

### 4.4 Summary of Option B

- UI: free and reliable on Vercel.
- Render service: free but slow/cold-starting on HF Spaces.
- LLM: the hard part; either pay for a hosted model, use a free API with an adapter, or
  tunnel to your own machine.
- Chat turns may hit serverless time limits.

---

## 5. Option C — Oracle Cloud Always Free VM (full stack, always on)

This is the most complete free option if you are willing to administer a Linux server.

1. Create an **Always Free** Ampere A1 instance (typically up to 4 OCPU / 24 GB RAM,
   subject to regional capacity) with Ubuntu.
2. Open only ports 80/443 in the security list. Keep 3000, 8765 and 11434 private.
3. Install Node 20, Python 3.12, uv, Ollama, and pull `qwen3.5:4b`.
4. Install PyMOL. On ARM, use conda-forge (`pymol-open-source`) or build it; x86 wheels
   are not enough. This is the main technical hurdle.
5. Clone the repository, install the web dependencies, and set `.env.local` with
   `OLLAMA_URL=http://127.0.0.1:11434` and `PYMOL_URL=http://127.0.0.1:8765`.
6. Run the three processes under systemd (or Docker Compose) so they restart on boot.
7. Put Caddy or Nginx in front of the Next.js app and enable TLS (Let's Encrypt).
8. Add authentication (Caddy `basic_auth`, Cloudflare Access, or an auth proxy). The app
   itself has no login.

**Pros:** genuinely free, always on, full functionality, persistent disk.
**Cons:** server administration; ARM/PyMOL build; free capacity can be unavailable;
requires card verification; no managed support.

---

## 6. Option D — GitHub Codespaces (temporary cloud run)

Good for testing the app in a cloud environment without deploying it permanently.

1. Open the repository in a Codespace (2-core free tier; monthly core-hour quota applies).
2. Install Python 3.12/uv, the Python requirements, Node dependencies, and Ollama.
3. Pull a small model and start all three services.
4. Make port 3000 public from the Ports panel, or use the forwarded URL.
5. Stop the Codespace when done; free hours are limited.

**Pros:** no local install, real Linux environment.
**Cons:** temporary, CPU-only inference is slow, quota-limited, model downloads count
against time.

---

## 7. Hosts that are not a good fit for the full stack

- **Vercel alone** — cannot run PyMOL or Ollama.
- **Render free web service** — typically 512 MB RAM and spins down; PyMOL/Next with a
  model will not fit.
- **Netlify / Cloudflare Pages** — static/serverless only; no long-running Python/PyMOL.
- **Railway / Koyeb free tiers** — small memory and trial credits; possible for the UI,
  not for the full stack.
- **Fly.io** — no longer a reliable permanent free tier for new accounts.

---

## 8. Environment variables when deployed

| Variable | Where | Meaning |
| --- | --- | --- |
| `OLLAMA_URL` | Next.js server | Reachable Ollama or compatible endpoint |
| `OLLAMA_MODEL` | Next.js server | Default model name |
| `OLLAMA_THINK` | Next.js server | `true` to allow reasoning tokens (slower) |
| `PYMOL_URL` | Next.js server + build | Reachable render service |

The browser never receives these values. If you change `PYMOL_URL`, rebuild or redeploy
because `next.config.ts` uses it in `rewrites()`.

---

## 9. Security checklist for any public deployment

- The app has **no authentication**. Add a login or access proxy before sharing.
- Do not expose ports 8765 (PyMOL) or 11434 (Ollama) directly. Only the web app should
  be public.
- The PyMOL service enables CORS for all origins; keep it on a private network or behind
  the Next.js proxy.
- Rate-limit public access; model inference and ray tracing are expensive.
- Treat database text as untrusted input; the tools are read-only, but prompt injection
  is still possible.
- Use HTTPS everywhere (Cloudflare, Caddy, Vercel and HF provide it automatically).

---

## 10. Recommendation

| Goal | Best option |
| --- | --- |
| Use it yourself | **Local** (`.\start.ps1`) — free, fastest, private |
| Demo to a friend today | **Local + Cloudflare quick tunnel** — free, no code changes |
| Public portfolio demo | **Vercel + HF Space + free LLM API** — free tiers, needs an adapter and accepts time limits |
| Always-on personal server | **Oracle Always Free VM** — free, full stack, most setup |
| Quick cloud test | **GitHub Codespaces** — temporary and quota-limited |

For most people the local setup is the right answer: it is the only option that keeps the
complete experience (local model, live viewer, PyMOL plates) fast and free.
