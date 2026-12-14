#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

echo "=========================================="
echo " BioStructure Codespaces setup"
echo " Root: $ROOT"
echo "=========================================="

echo
echo "== Installing system packages for PyMOL and Ollama =="
sudo apt-get update
sudo apt-get install -y \
  python3 python3-venv python3-pip \
  curl ca-certificates openssl \
  xvfb xauth \
  libgl1 libgl1-mesa-dri libglx-mesa0 libglu1-mesa libglew2.2 libosmesa6 \
  libglib2.0-0 libx11-6 libxrender1 libxext6 libsm6 libice6 \
  libfontconfig1 libfreetype6 libpng16-16 libjpeg62-turbo libtiff6 libwebp7 \
  libxi6 libxmu6 libxpm4 libxft2 libxml2 libgomp1

echo
echo "== Installing Ollama (no systemd required) =="
if ! command -v ollama >/dev/null 2>&1; then
  curl -L --fail --retry 3 https://ollama.com/download/ollama-linux-amd64.tgz -o /tmp/ollama.tgz
  sudo tar -C /usr/local -xzf /tmp/ollama.tgz
  rm -f /tmp/ollama.tgz
fi
ollama --version || true

echo
echo "== Creating the PyMOL Python environment =="
PYTHON_BIN="$(command -v python3.12 || command -v python3)"
"$PYTHON_BIN" -m venv services/pymol/.venv
services/pymol/.venv/bin/python -m pip install --upgrade pip
services/pymol/.venv/bin/pip install -r services/pymol/requirements.txt

echo
echo "== Installing the Next.js dependencies =="
cd web
npm install
cd ..

echo
echo "=========================================="
echo " Setup complete."
echo " Start the app with:"
echo "   bash .devcontainer/start.sh"
echo "=========================================="
