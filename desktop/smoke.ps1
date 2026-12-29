# Starts a built app folder, checks that its page and its server answer, closes it and checks that nothing stays running.
param([Parameter(Mandatory)][string]$App)
$ErrorActionPreference = 'Stop'
$App = [IO.Path]::GetFullPath($App)
$p = Start-Process "$App\Shapes.exe" -PassThru
try {
  $port = $null
  foreach ($i in 1..80) {
    Start-Sleep -Milliseconds 500
    $kids = (Get-CimInstance Win32_Process -Filter "ParentProcessId=$($p.Id) and Name='node.exe'").ProcessId
    if ($kids) { $port = (Get-NetTCPConnection -State Listen -OwningProcess $kids -ErrorAction SilentlyContinue | Select-Object -First 1).LocalPort }
    if ($port) { break }
  }
  if (-not $port) { throw 'the server did not start' }
  $u = "http://127.0.0.1:$port"
  foreach ($path in '/', '/api/build', '/api/projects', '/api/library', '/api/events', '/api/storage', '/api/feedback', '/chat/login', '/printer/panel', '/node_modules/three/build/three.module.js') {
    $r = Invoke-WebRequest "$u$path" -TimeoutSec 30; "$($r.StatusCode) $path"
  }
  $r = Invoke-WebRequest $u -Headers @{ Origin = 'http://example.com' } -SkipHttpErrorCheck
  if ($r.StatusCode -ne 403) { throw "a foreign page got $($r.StatusCode)" }
} finally {
  if (Test-Path "$App\data\server.log") { Get-Content "$App\data\server.log" -Tail 20 }
  if (-not $p.HasExited) { $null = $p.CloseMainWindow(); if (-not $p.WaitForExit(10000)) { Stop-Process -Id $p.Id -Force } }
}
Start-Sleep 2
$left = @(Get-Process | Where-Object { $_.Path -like "$App\*" }).Count
if ($left) { throw "$left processes still run" }
'closed, nothing left running'
