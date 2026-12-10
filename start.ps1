# Start the BioStructure Agent stack (PyMOL service + Next.js) and open the browser.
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
Write-Host "Launched. Ollama must be running separately." -ForegroundColor Green
