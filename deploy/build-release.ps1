param(
    [string]$Version = (Get-Content (Join-Path $PSScriptRoot '..\package.json') -Raw | ConvertFrom-Json).version
)

# Builds the linux/amd64 image and exports it as a versioned archive for the shared server.
$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..')
$image = "localhost/dxr-productivity-hub:$Version"
$dist = Join-Path $root 'dist'
$archive = Join-Path $dist "dxr-productivity-hub-$Version.tar"

if ($Version -eq 'latest') { throw 'Use an explicit version, never "latest".' }
New-Item -ItemType Directory -Force $dist | Out-Null

Push-Location $root
try {
    podman build --format docker --platform linux/amd64 -t $image -f Containerfile .
    if ($LASTEXITCODE) { throw 'podman build failed' }
    podman save -o $archive $image
    if ($LASTEXITCODE) { throw 'podman save failed' }
} finally { Pop-Location }

$hash = (Get-FileHash $archive -Algorithm SHA256).Hash.ToLower()
"$hash  $(Split-Path $archive -Leaf)" | Set-Content (Join-Path $dist "dxr-productivity-hub-$Version.tar.sha256")
Write-Host "Image:   $image"
Write-Host "Archive: $archive"
Write-Host "SHA256:  $hash"
Write-Host "Remember to set Image=$image in deploy/quadlet/dxr-productivity-hub.container."
