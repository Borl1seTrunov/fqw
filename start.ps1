
$ErrorActionPreference = "Stop"

Set-Location $PSScriptRoot

# --------------------------------------------------
# Helpers
# --------------------------------------------------

function Test-Builder {
    param([string]$Name)

    # Run Docker through cmd.exe to prevent PowerShell
    # from converting native stderr into NativeCommandError.
    & cmd.exe /d /c "docker buildx inspect `"$Name`" >nul 2>&1"

    return ($LASTEXITCODE -eq 0)
}

function Invoke-Docker {
    param(
        [Parameter(ValueFromRemainingArguments = $true)]
        [string[]]$Arguments
    )

    & docker @Arguments

    if ($LASTEXITCODE -ne 0) {
        throw "Docker command failed with exit code $LASTEXITCODE"
    }
}

# --------------------------------------------------
# Arguments
# --------------------------------------------------

$rebuild = $false

if ($args.Count -gt 1 -or ($args.Count -eq 1 -and $args[0] -ne "--rebuild")) {
    Write-Host "Usage: .\start.ps1 [--rebuild]" -ForegroundColor Red
    exit 2
}

if ($args.Count -eq 1) {
    $rebuild = $true
}

# --------------------------------------------------
# Docker context and builder
# --------------------------------------------------

Invoke-Docker context show
$context = (docker context show).Trim()

if ($LASTEXITCODE -ne 0) {
    throw "Failed to get Docker context"
}

$builder = "fqw-recovery-$context"

Write-Host "Docker context: $context"
Write-Host "Builder: $builder"

# --------------------------------------------------
# Rebuild preparation
# --------------------------------------------------

if ($rebuild) {

    Write-Host "`nPulling Python image..."

    Invoke-Docker pull python:3.12-slim-bookworm

    if (-not (Test-Builder $builder)) {

        Write-Host "Creating Buildx builder..."

        Invoke-Docker buildx create `
            --name $builder `
            --driver docker-container `
            --driver-opt default-load=true
    }
}

# --------------------------------------------------
# Compose configuration
# --------------------------------------------------

$composeFiles = @(
    "--env-file",
    "frontend/.env",
    "-f",
    "compose.yaml"
)

# --------------------------------------------------
# CUDA detection
# --------------------------------------------------

$cuda = $false

try {
    & nvidia-smi -L 2>$null

    if ($LASTEXITCODE -eq 0) {

        $gpuOutput = & nvidia-smi -L 2>$null

        if ($LASTEXITCODE -eq 0 -and $gpuOutput -match '^GPU ') {

            Write-Host "`nChecking CUDA inside Docker..."

            & docker run --rm --gpus 1 python:3.12-slim-bookworm python -c "import ctypes; raise SystemExit(int(ctypes.CDLL('libcuda.so.1').cuInit(0) != 0))"

            if ($LASTEXITCODE -eq 0) {
                $cuda = $true
            }
        }
    }
}
catch {
    $cuda = $false
}

if ($cuda) {
    Write-Host "SIFT: CUDA" -ForegroundColor Green
    $composeFiles += @("-f", "compose.gpu.yaml")
}
else {
    Write-Host "SIFT: CPU" -ForegroundColor Yellow
}

# --------------------------------------------------
# Build
# --------------------------------------------------

if ($rebuild) {

    Write-Host "`nBootstrapping Buildx..."

    Invoke-Docker buildx inspect --bootstrap $builder

    Write-Host "`nBuilding db and frontend..."

    Invoke-Docker compose @composeFiles build `
        --builder $builder `
        --pull `
        --no-cache `
        db frontend

    Write-Host "`nBuilding api..."

    Invoke-Docker compose @composeFiles build `
        --builder $builder `
        --pull `
        --no-cache `
        api
}
else {

    if (Test-Builder $builder) {

        Write-Host "`nUsing existing builder: $builder"

        Invoke-Docker compose @composeFiles build `
            --builder $builder
    }
    else {

        Write-Host "`nBuilder not found. Using default Docker builder."

        Invoke-Docker compose @composeFiles up -d --build --wait

        Write-Host "`nAll services started successfully!" -ForegroundColor Green
        exit 0
    }
}

# --------------------------------------------------
# Start containers
# --------------------------------------------------

Write-Host "`nStarting containers..."

Invoke-Docker compose @composeFiles up -d --no-build --wait

Write-Host "`nAll services started successfully!" -ForegroundColor Green
