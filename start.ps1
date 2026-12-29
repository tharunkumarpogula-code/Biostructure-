# Start the BioStructure stack (PyMOL service + Next.js) and open the browser.
# The LLM runs through Ollama Cloud using OLLAMA_API_KEY, OLLAMA_MODEL and
# OLLAMA_BASE_URL from web\.env.local (or the process environment).
$ErrorActionPreference = "Continue"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$pymol = Join-Path $root "services\pymol"
$web = Join-Path $root "web"

if (-not (Test-Path (Join-Path $pymol ".venv\Scripts\python.exe"))) {
    Write-Host "Python venv missing. Run:" -ForegroundColor Yellow
    Write-Host "  cd services\pymol; uv venv .venv --python 3.12; uv pip install --python .venv\Scripts\python.exe -r requirements.txt"
    exit 1
}

if (-not (Test-Path (Join-Path $web "node_modules"))) {
    Write-Host "Installing web dependencies..." -ForegroundColor Cyan
    Push-Location $web
    npm install
    Pop-Location
}

if (-not (Test-Path (Join-Path $web ".env.local"))) {
    Write-Host "web\.env.local is missing. Copy web\.env.example and set OLLAMA_API_KEY and OLLAMA_MODEL." -ForegroundColor Yellow
}

Write-Host "Starting PyMOL render service on :8765" -ForegroundColor Cyan
Start-Process powershell -ArgumentList @(
    "-NoExit", "-Command",
    "cd '$pymol'; Write-Host 'PyMOL render service' -ForegroundColor Green; .\.venv\Scripts\python.exe -m uvicorn server:app --host 127.0.0.1 --port 8765 --workers 1"
)

Start-Sleep -Seconds 3

Write-Host "Starting web app on :3000" -ForegroundColor Cyan
Start-Process powershell -ArgumentList @(
    "-NoExit", "-Command",
    "cd '$web'; Write-Host 'BioStructure web app' -ForegroundColor Green; npm run dev"
)

Start-Sleep -Seconds 8
Start-Process "http://localhost:3000"
Write-Host "Launched. The app uses Ollama Cloud configured in web\.env.local (no local model)." -ForegroundColor Green
