<#
  The real two-computer sync test, on one computer: two debug builds of the app,
  each with its own notes folder and app folder (THOUGHTDESK_DATA_DIR and
  THOUGHTDESK_APP_DIR, debug builds only), the local test relay (server/, test
  mode, its storage in the scratch folder), and Playwright driving both windows
  over WebView2's remote debugging (tests/real/sync-real.spec.ts).

    pwsh scripts/sync-real.ps1                 build, start everything, run the test, stop everything, delete the scratch folder
    pwsh scripts/sync-real.ps1 -Keep           the same, but the scratch folder stays for a look
    pwsh scripts/sync-real.ps1 -Phase Start    start only (prints the scratch folder); then -Phase Stop -Root <it>

  Nothing here touches the installed app's folders (%APPDATA% and %LOCALAPPDATA%
  \app.thoughtdesk.desktop): the run fails if anything in them changed.
#>
param(
  [ValidateSet('Run', 'Start', 'Stop')] [string]$Phase = 'Run',
  [string]$Root,
  [long]$LimitBytes = 8000000,
  [switch]$Keep,
  [switch]$NoBuild,
  [string]$Shots = "$env:USERPROFILE\agent-tools\td"
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot -Parent
$tempBase = Join-Path $env:LOCALAPPDATA 'Temp'
$owner = @("$env:APPDATA\app.thoughtdesk.desktop", "$env:LOCALAPPDATA\app.thoughtdesk.desktop")
$ports = 8788, 1420, 9301, 9302

function Assert-Scratch([string]$dir) {
  $full = [IO.Path]::GetFullPath($dir)
  if (-not (Split-Path $full -Leaf).StartsWith('td-sync-test-') -or (Split-Path $full -Parent) -ne $tempBase) {
    throw "Not a scratch folder: $full"
  }
  $full
}

function Get-OwnerSnapshot {
  foreach ($d in $owner) {
    if (-not (Test-Path $d)) { "missing $d"; continue }
    foreach ($i in @(Get-Item $d -Force) + @(Get-ChildItem $d -Recurse -Force -ErrorAction SilentlyContinue)) {
      '{0}|{1}' -f $i.FullName, $i.LastWriteTimeUtc.Ticks
    }
  }
}

function Test-PortsFree {
  $busy = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $ports -contains $_.LocalPort }
  if ($busy) { throw "Ports in use: $(($busy | ForEach-Object { "$($_.LocalPort) (pid $($_.OwningProcess))" }) -join ', ')" }
}

function Wait-Url([string]$url, [int]$seconds = 120) {
  $until = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $until) {
    try { Invoke-WebRequest $url -UseBasicParsing -TimeoutSec 3 | Out-Null; return } catch {
      if ($_.Exception.Response) { return } # any answer means it's up
    }
    Start-Sleep -Milliseconds 500
  }
  throw "Nothing answered at $url"
}

function Start-All {
  Test-PortsFree
  $script:Root = Join-Path $tempBase ("td-sync-test-" + (Get-Date -Format 'yyyyMMdd-HHmmss'))
  foreach ($n in 'A', 'B') { foreach ($sub in 'notes', 'app', 'webview') { New-Item -ItemType Directory -Force (Join-Path $Root "$n\$sub") | Out-Null } }
  New-Item -ItemType Directory -Force "$Root\relay", "$Root\logs" | Out-Null
  Get-OwnerSnapshot | Set-Content "$Root\owner-before.txt"

  if (-not $NoBuild) {
    & cargo build --manifest-path "$repo\src-tauri\Cargo.toml" 2>&1 | Out-File "$Root\logs\cargo.log"
    if ($LASTEXITCODE) { throw "cargo build failed (see $Root\logs\cargo.log)" }
  }
  $exe = "$repo\src-tauri\target\debug\thought-desk.exe"
  $state = @{ root = $Root; pids = @{} }

  $env:WRANGLER_SEND_METRICS = 'false'
  $relay = Start-Process cmd.exe -WorkingDirectory "$repo\server" -PassThru -WindowStyle Hidden `
    -ArgumentList '/c', "npx wrangler dev --env dev --port 8788 --var AUTH_MODE:test --var SYNC_LIMIT_BYTES:$LimitBytes --persist-to `"$Root\relay`" > `"$Root\logs\relay.log`" 2>&1"
  $state.pids.relay = $relay.Id

  $env:VITE_SYNC = '1'
  $env:VITE_COWORK_URL = 'localhost:8788'
  $vite = Start-Process cmd.exe -WorkingDirectory $repo -PassThru -WindowStyle Hidden -ArgumentList '/c', "npx vite > `"$Root\logs\vite.log`" 2>&1"
  $state.pids.vite = $vite.Id
  Remove-Item Env:VITE_SYNC, Env:VITE_COWORK_URL

  $state | ConvertTo-Json | Set-Content "$Root\state.json"
  Wait-Url 'http://localhost:1420'
  Wait-Url 'http://localhost:8788/sync/info' 180

  $port = @{ A = 9301; B = 9302 }
  foreach ($n in 'A', 'B') {
    $env:THOUGHTDESK_DATA_DIR = "$Root\$n\notes"
    $env:THOUGHTDESK_APP_DIR = "$Root\$n\app"
    $env:WEBVIEW2_USER_DATA_FOLDER = "$Root\$n\webview"
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=$($port[$n])"
    $p = Start-Process $exe -PassThru -RedirectStandardOutput "$Root\logs\app-$n.out.log" -RedirectStandardError "$Root\logs\app-$n.err.log"
    $state.pids["app$n"] = $p.Id
  }
  Remove-Item Env:THOUGHTDESK_DATA_DIR, Env:THOUGHTDESK_APP_DIR, Env:WEBVIEW2_USER_DATA_FOLDER, Env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
  $state | ConvertTo-Json | Set-Content "$Root\state.json"
  Wait-Url 'http://127.0.0.1:9301/json/version' 60
  Wait-Url 'http://127.0.0.1:9302/json/version' 60
  Write-Host "Started in $Root"
}

function Stop-All([string]$dir) {
  $dir = Assert-Scratch $dir
  $state = Get-Content "$dir\state.json" -Raw | ConvertFrom-Json
  foreach ($p in $state.pids.PSObject.Properties) { & taskkill.exe /PID $p.Value /T /F 2>&1 | Out-Null }
  # Anything still running from the scratch folder (a WebView2 helper, workerd).
  Start-Sleep -Seconds 2
  Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($dir) } | ForEach-Object { & taskkill.exe /PID $_.ProcessId /T /F 2>&1 | Out-Null }
  Start-Sleep -Seconds 1
  $left = Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($dir) }
  if ($left) { Write-Warning "Still running: $(($left | ForEach-Object { "$($_.Name) $($_.ProcessId)" }) -join ', ')" }
  $busy = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $ports -contains $_.LocalPort }
  if ($busy) { Write-Warning "Ports still in use: $(($busy | ForEach-Object LocalPort) -join ', ')" } else { Write-Host "Ports $($ports -join ', ') are free." }

  $before = Get-Content "$dir\owner-before.txt"
  $after = @(Get-OwnerSnapshot)
  $diff = Compare-Object $before $after
  if ($diff) { Write-Warning "The installed app's folders changed:`n$($diff | Out-String)" } else { Write-Host "The installed app's folders are unchanged ($($before.Count) entries)." }
  $diff
}

switch ($Phase) {
  'Start' { Start-All }
  'Stop' { Stop-All $Root | Out-Null }
  'Run' {
    $failed = $true
    try {
      Start-All
      $env:TD_REAL_ROOT = $Root
      $env:TD_REAL_SHOTS = $Shots
      Push-Location $repo
      try { & npx playwright test -c playwright.real.config.ts; $failed = [bool]$LASTEXITCODE } finally { Pop-Location }
    } finally {
      if ($Root -and (Test-Path "$Root\state.json")) {
        $changed = Stop-All $Root
        if ($changed) { $failed = $true }
        if (-not $Keep) { Remove-Item -Recurse -Force $Root -ErrorAction SilentlyContinue; if (Test-Path $Root) { Write-Warning "Couldn't delete $Root" } else { Write-Host "Deleted $Root" } }
      }
    }
    if ($failed) { exit 1 }
  }
}
