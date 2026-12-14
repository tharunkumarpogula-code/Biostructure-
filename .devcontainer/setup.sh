#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if grep -q '^VERSION_ID="20.04"' /etc/os-release 2>/dev/null; then
  echo "ERROR: This Codespace is using the old Ubuntu 20.04 image."
  echo "This build needs Debian 12 with Python 3.12."
  echo "Rebuild the container (Ctrl+Shift+P -> Codespaces: Rebuild Container)"
  echo "or delete and recreate the Codespace from codespaces-local."
  exit 1
fi

echo "=========================================="
echo " BioStructure Codespaces setup"
echo " Root: $ROOT"
echo "=========================================="

echo
echo "== Installing system packages for PyMOL and Ollama =="
# Codespaces base images can contain unrelated third-party apt repos with
# missing keys. Those must not block the packages we actually need.
sudo apt-get update || true
sudo apt-get install -y \
  python3 python3-venv python3-pip \
  build-essential cmake pkg-config \
  curl ca-certificates openssl zstd \
  xvfb xauth \
  libgl1 libgl1-mesa-dri libglx-mesa0 libglu1-mesa libglew2.2 libosmesa6 \
  libglib2.0-0 libx11-6 libxrender1 libxext6 libsm6 libice6 \
  libfontconfig1 libfreetype6 libpng16-16 libjpeg62-turbo libtiff6 libwebp7 \
  libxi6 libxmu6 libxpm4 libxft2 libxml2 libgomp1

echo
echo "== Installing Ollama (no systemd required) =="
if ! command -v ollama >/dev/null 2>&1; then
  echo "Downloading Ollama (about 1.7 GB)..."
  curl -fL --retry 3 --retry-delay 2 \
    https://ollama.com/download/ollama-linux-amd64.tar.zst \
    -o /tmp/ollama.tar.zst
  zstd -d -c /tmp/ollama.tar.zst | sudo tar -xf - -C /usr/local
  rm -f /tmp/ollama.tar.zst
fi
ollama --version || true

echo
echo "== Creating the PyMOL Python environment =="
PYTHON_BIN="$(command -v python3.12 || command -v python3 || true)"
if [ -z "$PYTHON_BIN" ] || ! "$PYTHON_BIN" -c 'import sys; raise SystemExit(0 if sys.version_info >= (3, 12) else 1)'; then
  echo "ERROR: Python 3.12 is required."
  echo "This Codespace is using an old base image. Rebuild the container,"
  echo "or delete and recreate the Codespace from the codespaces-local branch."
  "$PYTHON_BIN" --version 2>/dev/null || true
  exit 1
fi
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
