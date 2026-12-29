# Packs the desktop app for a GitHub release: a fresh build (no projects, no login, no printer) as one zip.
#   .\desktop\package.ps1 -Out <empty or new folder outside the repo>
# Writes <Out>\Shapes-Desktop-<version>-windows-x64.zip (with one folder, Shapes, in it) and its .sha256. Commit first: build.json names HEAD.
param([Parameter(Mandatory)][string]$Out)
$ErrorActionPreference = 'Stop'
$Out = [IO.Path]::GetFullPath($Out)
if ((Test-Path $Out) -and (Get-ChildItem $Out -Force | Select-Object -First 1)) { throw "$Out is not empty." }
$repo = Split-Path -Parent $PSScriptRoot
$version = (Get-Content "$repo\package.json" -Raw | ConvertFrom-Json).version
& "$PSScriptRoot\build.ps1" -Out "$Out\Shapes"
if ($LASTEXITCODE) { throw 'build.ps1 failed' }
$name = "Shapes-Desktop-$version-windows-x64.zip"
& "$env:SystemRoot\System32\tar.exe" -a -c -f "$Out\$name" -C $Out Shapes
if ($LASTEXITCODE) { throw 'zip failed' }
"$((Get-FileHash "$Out\$name" -Algorithm SHA256).Hash.ToLower())  $name" | Set-Content "$Out\$name.sha256"
Write-Host "$Out\$name"
exit 0
