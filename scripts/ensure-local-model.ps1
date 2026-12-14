# Ensure the local open-source model is available in Ollama and point the app at it.
#
# The model weights stay in Ollama's local model store. They are not copied
# into this repository: GitHub rejects files over 100 MB, and a Render free
# instance cannot run a local LLM. The project calls the model by name over
# Ollama's local HTTP API.
#
# Usage:
#   .\scripts\ensure-local-model.ps1
#   .\scripts\ensure-local-model.ps1 -Model qwen3.5:4b

param(
    [string]$Model = ""
)

$ErrorActionPreference = "Stop"

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$root = Split-Path -Parent $scriptDir
$web = Join-Path $root "web"
$envFile = Join-Path $web ".env.local"
$ollamaUrl = "http://127.0.0.1:11434"

# Keep an existing choice from .env.local when no -Model was passed.
if (-not $Model) {
    $configured = $null
    if (Test-Path $envFile) {
        $line = Get-Content $envFile |
            Where-Object { $_ -match '^\s*OLLAMA_MODEL\s*=' } |
            Select-Object -First 1
        if ($line) {
            $configured = ($line -split '=', 2)[1].Trim()
        }
    }
    $Model = if ($configured) { $configured } else { "qwen3.5:4b" }
}

function Test-Ollama {
    try {
        $response = Invoke-WebRequest -UseBasicParsing -Uri "$ollamaUrl/api/tags" -TimeoutSec 3
        return $response.StatusCode -eq 200
    } catch {
        return $false
    }
}

if (-not (Get-Command ollama -ErrorAction SilentlyContinue)) {
    Write-Host "Ollama is not installed." -ForegroundColor Red
    Write-Host "Install it from https://ollama.com/download, then run this script again."
    exit 1
}

if (-not (Test-Ollama)) {
    Write-Host "Starting Ollama..." -ForegroundColor Cyan
    Start-Process -FilePath "ollama" -ArgumentList "serve" -WindowStyle Hidden
    $ready = $false
    for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Seconds 1
        if (Test-Ollama) {
            $ready = $true
            break
        }
    }
    if (-not $ready) {
        Write-Host "Ollama did not start. Open the Ollama app and try again." -ForegroundColor Red
        exit 1
    }
}

$tags = (Invoke-WebRequest -UseBasicParsing -Uri "$ollamaUrl/api/tags" -TimeoutSec 10).Content |
    ConvertFrom-Json
$present = $tags.models | Where-Object { $_.name -eq $Model -or $_.model -eq $Model }

if (-not $present) {
    Write-Host "Downloading $Model (one time)..." -ForegroundColor Cyan
    & ollama pull $Model
    if ($LASTEXITCODE -ne 0) {
        Write-Host "Could not download $Model." -ForegroundColor Red
        exit 1
    }
} else {
    Write-Host "Model ready: $Model" -ForegroundColor Green
}

# Update only the local-model keys; keep PYMOL_URL and anything else the user set.
$desired = [ordered]@{
    "LLM_PROVIDER" = "ollama"
    "OLLAMA_URL"   = $ollamaUrl
    "OLLAMA_MODEL" = $Model
    "OLLAMA_THINK" = "false"
}

if (Test-Path $envFile) {
    $lines = Get-Content $envFile
} else {
    $lines = @(
        "# Local model runtime",
        "PYMOL_URL=http://127.0.0.1:8765"
    )
}

$seen = @{}
$out = foreach ($line in $lines) {
    $trimmed = $line.Trim()
    if ($trimmed -match '^#') {
        $line
        continue
    }
    if ($trimmed -match '^([A-Za-z_][A-Za-z0-9_]*)\s*=') {
        $key = $matches[1]
        if ($desired.Contains($key)) {
            $seen[$key] = $true
            "$key=$($desired[$key])"
            continue
        }
    }
    $line
}

foreach ($key in $desired.Keys) {
    if (-not $seen.ContainsKey($key)) {
        $out += "$key=$($desired[$key])"
    }
}

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllLines($envFile, @($out), $utf8NoBom)

Write-Host "Wrote local model settings to $envFile" -ForegroundColor Green
Write-Host "Restart the web app to pick them up." -ForegroundColor Yellow
