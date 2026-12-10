param(
  [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Push-Location $Root

if (-not $NoBrowser) {
  Start-Job -ScriptBlock {
    param($url)
    for ($i = 0; $i -lt 30; $i++) {
      try {
        $r = Invoke-WebRequest -UseBasicParsing $url -TimeoutSec 2
        if ($r.StatusCode -eq 200) {
          Start-Process "http://127.0.0.1:3780"
          break
        }
      } catch {}
      Start-Sleep -Milliseconds 500
    }
  } -ArgumentList "http://127.0.0.1:3780/api/health" | Out-Null
}

try {
  node server/desktop-supervisor.mts
} finally {
  Pop-Location
}
