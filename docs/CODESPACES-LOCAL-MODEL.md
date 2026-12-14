# GitHub Codespaces: local Qwen with PC off

This runs the **full BioStructure stack** in a GitHub Codespace:

- Next.js web app
- Ollama serving the local Qwen model
- FastAPI + PyMOL render service
- Public HTTPS URL for the web app

It uses **no paid API and no credit card**. The model is the open-weight
`qwen3.5:4b` pulled by Ollama inside the Codespace.

## The honest limits

GitHub Codespaces free includes **120 core-hours per month**.

- A 4-core / 16 GB Codespace gives about **30 hours/month**.
- A 2-core / 8 GB Codespace gives about **60 hours/month**, but the 4B model is
  slower.
- The Codespace **stops after 30 minutes of inactivity**.
- The public URL **dies when the Codespace stops**.
- This is not permanent always-on hosting. It is a no-card way to demo with your
  PC off.

For a permanent public demo, Render + a free cloud LLM is better. For the exact
local model, Oracle Always Free needs a card.

## Create the Codespace

1. Open the repository on GitHub:
   `https://github.com/tharunkumarpogula-code/Biostructure-`
2. Switch to the branch **`codespaces-local`**.
3. Click **Code** → **Codespaces** → **Create codespace on codespaces-local**.
4. Choose **4 cores, 16 GB RAM** if GitHub asks.
5. Wait for the container to build and `.devcontainer/setup.sh` to finish.
   The first setup installs PyMOL, Ollama, Node packages, and Python packages.
   It downloads about 1.7 GB for Ollama on top of the normal container image,
   so allow 10-15 minutes on the first run.
6. In the Codespace terminal, run:

```bash
bash .devcontainer/start.sh
```

The first run will:

- start Ollama
- pull `qwen3.5:4b` (about 2.5 GB)
- start PyMOL on `127.0.0.1:8765`
- write `web/.env.local`
- build the Next.js app
- start the web app on port `3000`

Wait until Next.js says it is ready.

## Open the public URL

1. Open the **Ports** tab in VS Code.
2. Find port `3000`.
3. If its visibility is **Private**, right-click → **Port Visibility** → **Public**.
4. Open the forwarded URL. It looks like:

```text
https://<codespace-name>-3000.app.github.dev
```

That is your public HTTPS link.

## Test

Ask:

> Show me the EGFR kinase domain bound to erlotinib.

Expected:

1. UniProt lookup
2. PDB search
3. 3D viewer loads
4. PyMOL render appears
5. Answer with evidence cards

The first answer is slow because Ollama loads the 4B model. Later answers are
faster.

## Stop the Codespace

When you are done:

1. Stop the terminal with `Ctrl+C`.
2. In the Codespaces menu, choose **Stop codespace**.

Do not leave it running idle. It consumes your free core-hours.

## Start it again later

The model and dependencies stay cached in the Codespace storage. Run:

```bash
bash .devcontainer/start.sh
```

If you changed code and need a clean rebuild:

```bash
REBUILD=1 bash .devcontainer/start.sh
```

## Troubleshooting

**Setup fails with a Yarn/GPG error, `libtiff6`, or Python 3.12**

The Codespace was created with the old Ubuntu 20.04 universal image. The
current branch uses the Debian 12 Python 3.12 image instead.

Fix it with **Ctrl+Shift+P** → **Codespaces: Rebuild Container**. If that does
not work, delete the Codespace and create a new one from `codespaces-local`,
then run `bash .devcontainer/setup.sh` again.

**Setup did not finish**

Re-run it from the Codespace terminal:

```bash
bash .devcontainer/setup.sh
```

It is safe to rerun. It skips Ollama if it is already installed and refreshes
the Python and Node packages.

**Port 3000 is not public**

Ports tab → right-click 3000 → Port Visibility → Public.

**Ollama failed**

Check:

```bash
tail -n 100 /tmp/ollama.log
ollama list
```

Start it manually:

```bash
nohup ollama serve >/tmp/ollama.log 2>&1 &
ollama pull qwen3.5:4b
```

**PyMOL failed**

Check:

```bash
tail -n 100 /tmp/pymol.log
```

The first PyMOL render initializes the library, so `/health` can say
`pymol_ready:false` until the first render.

**The model name does not exist**

Use another tool-capable Ollama model:

```bash
OLLAMA_MODEL=qwen2.5-coder:1.5b bash .devcontainer/start.sh
```

The 1.5B model is faster but less reliable at tool calling.

**Next.js build fails**

Run:

```bash
cd web
npm install
PYMOL_URL=http://127.0.0.1:8765 npm run build
```

## Security note

The BioStructure app does not have user authentication. Keep the Codespace URL
private, or add authentication before sharing it widely.

The PyMOL service is bound to `127.0.0.1` and is only reachable through the
Next.js proxy. It is not exposed as a second public port.
