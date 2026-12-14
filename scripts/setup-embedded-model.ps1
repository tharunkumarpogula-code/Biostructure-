# Prepare the GGUF file used by the embedded llama.cpp engine.
#
# Embedded mode runs the model inside the Next.js server: no Ollama service and
# no cloud API at request time. The weights stay in ..\models and are
# gitignored. This script copies the model from the local Ollama store if it is
# available, or accepts an explicit GGUF path.
#
# Usage:
#   .\scripts\setup-embedded-model.ps1
#   .\scripts\setup-embedded-model.ps1 -Model qwen3.5:4b
#   .\scripts\setup-embedded-model.ps1 -SourceFile C:\models\my-model.gguf -Target ..\models\my-model.gguf

param(
    [string]$Model = "",
    [string]$Target = "",
    [string]$SourceFile = ""
)

$ErrorActionPreference = "Stop"

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$root = Split-Path -Parent $scriptDir
$web = Join-Path $root "web"
$models = Join-Path $root "models"
$envFile = Join-Path $web ".env.local"

if (-not (Test-Path $envFile)) {
    $lines = @(
        "# Local embedded model",
        "PYMOL_URL=http://127.0.0.1:8765"
    )
} else {
    $lines = Get-Content $envFile
}

function Read-EnvValue([string]$Key) {
    $line = $lines |
        Where-Object { $_ -match "^\s*$([regex]::Escape($Key))\s*=" } |
        Select-Object -First 1
    if (-not $line) { return $null }
    return ($line -split '=', 2)[1].Trim()
}

if (-not $Model) {
    $configuredName = Read-EnvValue "EMBEDDED_MODEL_NAME"
    $ollamaName = Read-EnvValue "OLLAMA_MODEL"
    $Model = if ($configuredName) { $configuredName } elseif ($ollamaName) { $ollamaName } else { "qwen3.5:4b" }
}

$modelLabel = $Model -replace ':', '-'
$modelLabel = $modelLabel -replace '[^A-Za-z0-9._-]', '-'

if (-not $Target) {
    $configuredPath = Read-EnvValue "EMBEDDED_MODEL_PATH"
    if ($configuredPath) {
        $Target = $configuredPath
    } else {
        $Target = "../models/$modelLabel.gguf"
    }
}

$targetPath = if ([System.IO.Path]::IsPathRooted($Target)) {
    $Target
} else {
    Join-Path $web $Target
}
$targetPath = [System.IO.Path]::GetFullPath($targetPath)

New-Item -ItemType Directory -Force -Path $models | Out-Null

if ((Test-Path -LiteralPath $targetPath) -and ((Get-Item -LiteralPath $targetPath).Length -gt 1MB)) {
    Write-Host "Embedded model already present: $targetPath" -ForegroundColor Green
} else {
    if (-not $SourceFile -and (Get-Command ollama -ErrorAction SilentlyContinue)) {
        Write-Host "Looking for $Model in the local Ollama store..." -ForegroundColor Cyan
        $modelfile = & ollama show --modelfile $Model 2>$null
        if ($LASTEXITCODE -eq 0) {
            $fromLine = $modelfile |
                Where-Object { $_ -match '^\s*FROM\s+' } |
                Select-Object -First 1
            if ($fromLine) {
                # The FROM line can list the model and a separate vision
                # projector. The first path is the language model GGUF.
                $firstPath = (($fromLine -replace '^\s*FROM\s+', '').Trim() -split '\s+')[0].Trim('"')
                if (Test-Path -LiteralPath $firstPath) {
                    $SourceFile = $firstPath
                }
            }
        }
    }

    if (-not $SourceFile) {
        Write-Host ""
        Write-Host "No GGUF file found for embedded mode." -ForegroundColor Yellow
        Write-Host "Expected: $targetPath" -ForegroundColor Yellow
        Write-Host ""
        Write-Host "Choose one of these:" -ForegroundColor Cyan
        Write-Host "  1. If Ollama already has the model, run: ollama pull $Model"
        Write-Host "     then run this script again."
        Write-Host "  2. Download a Qwen3.5-compatible GGUF and save it at the path above."
        Write-Host "  3. Run this script with -SourceFile <path-to-your.gguf>."
        Write-Host ""
        Write-Host "Ollama is only used here to obtain the weights. The app itself does not use Ollama in embedded mode." -ForegroundColor DarkGray
        exit 1
    }

    if (-not (Test-Path -LiteralPath $SourceFile)) {
        Write-Host "Source GGUF not found: $SourceFile" -ForegroundColor Red
        exit 1
    }

    Write-Host "Copying model weights (one time)..." -ForegroundColor Cyan
    Write-Host "  from: $SourceFile"
    Write-Host "  to:   $targetPath"
    Copy-Item -LiteralPath $SourceFile -Destination $targetPath -Force
}

$file = Get-Item -LiteralPath $targetPath
if ($file.Length -lt 1MB) {
    Write-Host "The model file is unexpectedly small: $targetPath" -ForegroundColor Red
    exit 1
}

$modelName = [System.IO.Path]::GetFileNameWithoutExtension($targetPath)
$rootModels = [System.IO.Path]::GetFullPath($models)
$envModelPath = if ($targetPath.StartsWith($rootModels, [System.StringComparison]::OrdinalIgnoreCase)) {
    "../models/" + [System.IO.Path]::GetFileName($targetPath)
} else {
    $targetPath
}

$desired = [ordered]@{
    "LLM_PROVIDER"         = "embedded"
    "EMBEDDED_MODEL_PATH"  = $envModelPath
    "EMBEDDED_MODEL_NAME"  = $modelName
}

$seen = @{}
$out = @(
    foreach ($line in $lines) {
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
)

foreach ($key in $desired.Keys) {
    if (-not $seen.ContainsKey($key)) {
        $out += "$key=$($desired[$key])"
    }
}

if (-not ($out | Where-Object { $_ -match '^\s*PYMOL_URL\s*=' })) {
    $out += "PYMOL_URL=http://127.0.0.1:8765"
}

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllLines($envFile, @($out), $utf8NoBom)

$sizeGb = [math]::Round($file.Length / 1GB, 2)
Write-Host "Embedded model ready: $modelName ($sizeGb GB)" -ForegroundColor Green
Write-Host "Wrote LLM_PROVIDER=embedded and model paths to $envFile" -ForegroundColor Green
Write-Host "Restart the web app to load it." -ForegroundColor Yellow
