#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

MODEL="${OLLAMA_MODEL:-qwen3.5:4b}"
TOKEN_FILE="$ROOT/.codespace-pymol-token"
OLLAMA_URL="http://127.0.0.1:11434"
PYMOL_URL="http://127.0.0.1:8765"
PYMOL_PORT="8765"
WEB_PORT="3000"

if ! command -v ollama >/dev/null 2>&1; then
  echo "ERROR: Ollama is not installed."
  echo "Run: bash .devcontainer/setup.sh"
  exit 1
fi

if [ ! -x "$ROOT/services/pymol/.venv/bin/uvicorn" ]; then
  echo "ERROR: The PyMOL Python environment is missing."
  echo "Run: bash .devcontainer/setup.sh"
  exit 1
fi

if [ ! -d "$ROOT/web/node_modules" ]; then
  echo "ERROR: The web dependencies are missing."
  echo "Run: bash .devcontainer/setup.sh"
  exit 1
fi

echo "=========================================="
echo " BioStructure - Codespaces local model"
echo " Model: $MODEL"
echo "=========================================="

echo
echo "== Starting Ollama =="
if ! curl -fsS --max-time 2 --connect-timeout 1 "$OLLAMA_URL/api/tags" >/dev/null 2>&1; then
  nohup ollama serve >/tmp/ollama.log 2>&1 &
  echo "Waiting for Ollama to respond (up to 2 minutes)..."
  for _ in $(seq 1 60); do
    if curl -fsS --max-time 2 --connect-timeout 1 "$OLLAMA_URL/api/tags" >/dev/null 2>&1; then
      break
    fi
    sleep 1
  done
fi

if ! curl -fsS --max-time 2 --connect-timeout 1 "$OLLAMA_URL/api/tags" >/dev/null 2>&1; then
  echo "ERROR: Ollama did not start. See /tmp/ollama.log"
  tail -n 50 /tmp/ollama.log || true
  exit 1
fi

echo
echo "== Checking the model =="
if ! ollama list | awk 'NR > 1 { print $1 }' | grep -qx "$MODEL"; then
  echo "Pulling $MODEL (about 2.5 GB, first run only)..."
  ollama pull "$MODEL"
fi

echo
echo "== Preparing the PyMOL token =="
if [ ! -f "$TOKEN_FILE" ]; then
  openssl rand -hex 24 > "$TOKEN_FILE"
fi
PYMOL_TOKEN="$(cat "$TOKEN_FILE")"

echo
echo "== Starting the PyMOL service =="
mkdir -p /tmp/biostructure/cache /tmp/biostructure/renders
if ! curl -fsS --max-time 2 --connect-timeout 1 "$PYMOL_URL/health" >/dev/null 2>&1; then
  (
    cd "$ROOT/services/pymol"
    export PYMOL_TOKEN
    export PYMOL_CACHE_DIR=/tmp/biostructure/cache
    export PYMOL_RENDER_DIR=/tmp/biostructure/renders
    export LIBGL_ALWAYS_SOFTWARE=1
    export MESA_GL_VERSION_OVERRIDE=3.3
    nohup xvfb-run -a .venv/bin/uvicorn server:app \
      --host 127.0.0.1 --port "$PYMOL_PORT" --workers 1 \
      >/tmp/pymol.log 2>&1 &
  )
  echo "Waiting for PyMOL to start (up to 2 minutes)..."
  for _ in $(seq 1 60); do
    if curl -fsS --max-time 2 --connect-timeout 1 "$PYMOL_URL/health" >/dev/null 2>&1; then
      break
    fi
    sleep 1
  done
fi

if ! curl -fsS --max-time 2 --connect-timeout 1 "$PYMOL_URL/health" >/dev/null 2>&1; then
  echo "ERROR: PyMOL did not start. See /tmp/pymol.log"
  tail -n 50 /tmp/pymol.log || true
  exit 1
fi

echo
echo "== Writing web/.env.local =="
cat > "$ROOT/web/.env.local" <<EOF
LLM_PROVIDER=ollama
OLLAMA_URL=$OLLAMA_URL
OLLAMA_MODEL=$MODEL
OLLAMA_THINK=false
PYMOL_URL=$PYMOL_URL
PYMOL_TOKEN=$PYMOL_TOKEN
DEMO_MODE=true
PYMOL_TIMEOUT_MS=240000
EOF

echo
echo "== Starting the web app =="
cd "$ROOT/web"
if [ "${REBUILD:-0}" = "1" ] || [ ! -d .next ]; then
  echo "Building Next.js (first run only)..."
  PYMOL_URL="$PYMOL_URL" npm run build
fi

echo
echo "=========================================="
echo " Open the Codespaces Ports tab and make"
echo " port $WEB_PORT public if it is not already."
echo " Then open the forwarded URL for port $WEB_PORT."
echo "=========================================="
echo
npm run start -- -p "$WEB_PORT" -H 0.0.0.0
