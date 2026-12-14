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

$ensureModel = Join-Path $root "scripts\ensure-local-model.ps1"
$setupEmbedded = Join-Path $root "scripts\setup-embedded-model.ps1"
$envFile = Join-Path $web ".env.local"
$provider = "embedded"
if (Test-Path $envFile) {
    $providerLine = Get-Content $envFile |
        Where-Object { $_ -match '^\s*LLM_PROVIDER\s*=' } |
        Select-Object -First 1
    if ($providerLine) {
        $provider = ($providerLine -split '=', 2)[1].Trim().ToLower()
    }
}

if ($provider -in @("embedded", "local", "llama")) {
    if (Test-Path $setupEmbedded) {
        Write-Host "Checking the embedded local model..." -ForegroundColor Cyan
        & $setupEmbedded
        if (-not $?) { exit 1 }
    }
} elseif ($provider -eq "ollama" -and (Test-Path $ensureModel)) {
    Write-Host "Checking the local Ollama model..." -ForegroundColor Cyan
    & $ensureModel
    if (-not $?) { exit 1 }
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
if ($provider -in @("embedded", "local", "llama")) {
    Write-Host "Launched. The web app loads the GGUF model directly from .\models (no Ollama, no cloud API)." -ForegroundColor Green
} elseif ($provider -eq "ollama") {
    Write-Host "Launched. The app uses the local Ollama model configured in web\.env.local." -ForegroundColor Green
} else {
    Write-Host "Launched. The app uses the cloud LLM configured in web\.env.local." -ForegroundColor Green
}
