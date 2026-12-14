param(
    [string]$BaseUrl = "https://biostructure-9nlq.onrender.com",
    [int]$TimeoutSec = 300
)

$ErrorActionPreference = "Stop"
$BaseUrl = $BaseUrl.TrimEnd("/")

function Get-ErrorBody {
    param($ErrorRecord)
    try {
        if ($ErrorRecord.ErrorDetails -and $ErrorRecord.ErrorDetails.Message) {
            return $ErrorRecord.ErrorDetails.Message
        }
    } catch { }
    try {
        $response = $ErrorRecord.Exception.Response
        if ($response) {
            $reader = New-Object System.IO.StreamReader($response.GetResponseStream())
            return $reader.ReadToEnd()
        }
    } catch { }
    return ""
}

Write-Host ""
Write-Host "== Health ==" -ForegroundColor Cyan
Write-Host "$BaseUrl/api/health"
try {
    $health = Invoke-WebRequest -Uri "$BaseUrl/api/health" -UseBasicParsing -TimeoutSec $TimeoutSec
    Write-Host "HTTP $($health.StatusCode)" -ForegroundColor Green
    Write-Host $health.Content
} catch {
    Write-Host "Health request failed: $($_.Exception.Message)" -ForegroundColor Red
    $body = Get-ErrorBody $_
    if ($body) { Write-Host $body }
}

Write-Host ""
Write-Host "== PyMOL render ==" -ForegroundColor Cyan
Write-Host "POST $BaseUrl/api/render  (pdb:4HJO)"
$payload = @{
    source = "pdb:4HJO"
    style = "cartoon"
    color = "spectrum"
    views = "front"
    width = 640
    height = 480
} | ConvertTo-Json

try {
    $render = Invoke-WebRequest `
        -Uri "$BaseUrl/api/render" `
        -Method Post `
        -ContentType "application/json" `
        -Body $payload `
        -UseBasicParsing `
        -TimeoutSec $TimeoutSec

    Write-Host "HTTP $($render.StatusCode)" -ForegroundColor Green
    $json = $render.Content | ConvertFrom-Json
    if ($json.images) {
        Write-Host "Render OK" -ForegroundColor Green
        foreach ($image in $json.images) {
            Write-Host "  $($image.url)"
        }
        if ($json.structure) {
            Write-Host "  source: $($json.structure.source) $($json.structure.id)"
            Write-Host "  chains: $($json.structure.chains)"
            Write-Host "  ligands: $($json.structure.ligands)"
        }
    } else {
        Write-Host "Unexpected response:" -ForegroundColor Yellow
        Write-Host $render.Content
    }
} catch {
    Write-Host "Render request failed: $($_.Exception.Message)" -ForegroundColor Red
    $body = Get-ErrorBody $_
    if ($body) {
        Write-Host $body
        try {
            $err = $body | ConvertFrom-Json
            if ($err.detail -eq "Unauthorized") {
                Write-Host ""
                Write-Host "This is the PYMOL_TOKEN mismatch." -ForegroundColor Yellow
                Write-Host "Set the same PYMOL_TOKEN on the Next.js and PyMOL Render services."
            }
        } catch { }
    }
}

Write-Host ""
Write-Host "Done."
