# PC-off mode: what can run without your computer

There are two different things in this project:

1. **BioStructure Agent** — the public web app (chat, databases, 3D viewer,
   PyMOL renders).
2. **Local Qwen model** — the GGUF model that runs on your PC.

They are not the same hosting problem.

## The short answer

| Mode | PC off? | Cost / card | Which LLM |
| --- | --- | --- | --- |
| Local model + Cloudflare tunnel | No | $0, no card | Qwen on your PC |
| BioStructure on Render free + cloud LLM | Yes | $0, no card | Free cloud model |
| BioStructure + local Qwen on Oracle | Yes | $0, **card required** | Qwen on the VM |
| Paid VPS | Yes | Paid | Qwen on the VPS |

**There is no free, no-card, always-on server with enough RAM to run the 1.5B
GGUF model.** Render free has 512 MB. Oracle Always Free has enough RAM but asks
for a card. That is the honest limit.

So:

- If you want **PC off**, use **cloud mode** on Render. The app works, but the LLM
  is a free cloud API, not the local Qwen file.
- If you want the **exact local Qwen model**, keep the PC on and use the
  Cloudflare tunnel.

## Current Render state

The Next.js service at `https://biostructure-9nlq.onrender.com` is running and
the cloud LLM answers:

```text
POST /api/chat  ->  CLOUD_OK
```

The PyMOL renderer is the broken part. Its `/render` endpoint returns:

```json
{"detail":"Unauthorized"}
```

That is a **PYMOL_TOKEN mismatch**: the PyMOL service and the Next.js service
have different token values. The health route only checks that `/health`
responds, so it can show green even when the token is wrong.

## Fix the PyMOL token on Render

1. Open <https://dashboard.render.com/>.
2. Open the **PyMOL** service (`biostructure-pymol`).
3. Go to **Environment**.
4. Find `PYMOL_TOKEN`, reveal it, and copy the value.
5. Go back to the **Next.js** service whose URL is
   `https://biostructure-9nlq.onrender.com`.
6. Open **Environment**.
7. Set `PYMOL_TOKEN` to the same value.
8. Verify:
   - `PYMOL_URL=https://biostructure-pymol.onrender.com`
   - `DEMO_MODE=true`
9. Save. If Render asks, choose **Manual Deploy** and
   **Clear build cache & deploy** (needed if `PYMOL_URL` changed, because
   `next.config.ts` reads it at build time).
10. Wait for the deploy.

Then test:

```text
https://biostructure-9nlq.onrender.com/api/health
```

The PyMOL detail should become `3.2.0a` or `ready`, not `unknown`.

Test a render:

```powershell
$body = @{ source = "pdb:4HJO"; views = "front"; width = 640; height = 480 } | ConvertTo-Json
Invoke-WebRequest -Uri "https://biostructure-9nlq.onrender.com/api/render" `
  -Method Post -ContentType "application/json" -Body $body -UseBasicParsing
```

A successful response contains `"images"`.

## Free cloud LLM instead of paid OpenRouter

The current cloud model is `openai/gpt-oss-120b` on OpenRouter. It works, but it
is a paid model. A permanent $0 setup needs a free provider.

### Groq (free)

Create a free key at <https://console.groq.com/>. In Render, set:

```text
LLM_PROVIDER=openai
LLM_BASE_URL=https://api.groq.com/openai/v1
LLM_API_KEY=<your Groq key>
LLM_MODEL=openai/gpt-oss-120b
```

Groq's free plan is about 8,000 tokens per minute. The agent retries `429`
automatically, so a long answer can take 1–2 minutes.

### Gemini (free)

Create a free key at <https://aistudio.google.com/>. In Render, set:

```text
LLM_PROVIDER=openai
LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
LLM_API_KEY=<your Gemini key>
LLM_MODEL=gemini-3.5-flash-lite
```

If that model name is not available to your project, copy the exact current
Flash model code from AI Studio.

Never paste the key into chat or commit it. Put it only in Render's Environment
screen.

## What still will not work PC-off

- The local `llm-test` CLI.
- The local `local-web` Cloudflare tunnel.
- The exact local Qwen GGUF, unless you move to a card-backed Oracle VM or a paid
  server.
- The local PyMOL service on `127.0.0.1:8765` — the cloud app uses the Render
  PyMOL service instead.

## Recommended setup

Keep both modes:

- **PC on:** local embedded Qwen + local PyMOL, fully free.
- **PC off:** Render Next.js + Render PyMOL + free cloud LLM.

The app already selects the mode from environment variables. No code fork is
needed.

## If you want the exact local model with PC off

Use the GitHub Codespaces setup in
[CODESPACES-LOCAL-MODEL.md](CODESPACES-LOCAL-MODEL.md). It runs the full stack
with Ollama and PyMOL, no card, but it is limited to roughly 30 hours/month on a
4-core Codespace and stops after 30 minutes idle.
