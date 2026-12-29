# Builds the desktop app (docs/desktop.md) into a folder that runs by itself:
#   .\desktop\build.ps1 [-Out C:\Users\you\Shapes] [-Shortcut]
# Run it again to update: code is replaced; app\projects, data\ (login, printer, window) and library files the user
# changed stay as they are. -Shortcut puts "Shapes Desktop" on the desktop.
param([string]$Out = (Join-Path $HOME 'Shapes'), [switch]$Shortcut)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
if (Test-Path "$PSScriptRoot\export") { throw 'Export the desktop source first (desktop/export/export.js) and build it there.' }
$Out = [IO.Path]::GetFullPath($Out)
if ("$Out\".StartsWith("$repo\", 'OrdinalIgnoreCase')) { throw "Choose a folder outside the repo: the app's Claude would read this repo's notes." }
if ((Test-Path $Out) -and (Get-ChildItem $Out -Force | Select-Object -First 1) -and -not (Test-Path "$Out\Shapes.exe")) { throw "$Out exists and is not a Shapes folder." }
if (Get-Process Shapes -ErrorAction SilentlyContinue | Where-Object Path -eq "$Out\Shapes.exe") { throw 'Shapes Desktop is running: close it first.' }

$cargo = (Get-Command cargo -ErrorAction SilentlyContinue).Source ?? "$HOME\.cargo\bin\cargo.exe"
if (-not (Test-Path $cargo)) { throw 'Rust is not installed: https://rustup.rs' }
$node = (Get-Command node).Source
# the compiler writes the folders it built in into the program: leave this PC's (and its user's name) out
$flags = $env:CARGO_ENCODED_RUSTFLAGS
$env:CARGO_ENCODED_RUSTFLAGS = ("--remap-path-prefix=$($env:CARGO_HOME ?? "$HOME\.cargo")=cargo", "--remap-path-prefix=$repo=shapes", "--remap-path-prefix=$HOME=home") -join [char]0x1f
Push-Location $PSScriptRoot
try { & $cargo build --release --locked --quiet; if ($LASTEXITCODE) { throw 'cargo build failed' } } finally { Pop-Location; $env:CARGO_ENCODED_RUSTFLAGS = $flags }

$app = "$Out\app"
New-Item -ItemType Directory -Force "$Out\runtime", "$app\projects", "$app\library", "$Out\data" | Out-Null
foreach ($d in 'viewer', 'lib', 'node_modules') {
  robocopy "$repo\$d" "$app\$d" /MIR /MT:16 /XD __pycache__ .cache /R:1 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "copying $d failed ($LASTEXITCODE)" }
}
Copy-Item "$repo\package.json", "$repo\CHANGELOG.json" $app
Copy-Item $node "$Out\runtime\node.exe"
Copy-Item "$PSScriptRoot\target\release\Shapes.exe" "$Out\Shapes.exe"
& $node "$PSScriptRoot\stage.js" $repo $app
if ($LASTEXITCODE) { throw 'stage.js failed' }

if ($Shortcut) {
  $l = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'Shapes Desktop.lnk'))
  $l.TargetPath = "$Out\Shapes.exe"; $l.WorkingDirectory = $Out; $l.Save()
}
Write-Host "Shapes Desktop is in $Out  (start Shapes.exe)"
exit 0
