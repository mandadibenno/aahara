#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Sets up the Ojas home hub on this Windows laptop (Docker Desktop + WSL2, NVIDIA GPU).

.DESCRIPTION
  Safe to run again at any time; every step checks what is already done.
  1. Checks the NVIDIA driver, WSL2 and Docker Desktop (installs WSL/Docker with your confirmation).
  2. Creates D:\OjasHub (recordings, configs) and hub\.env.
  3. Pairs the hub with Ojas using a code from the app (Ojas -> Connected -> Hub).
  4. Starts Frigate, Home Assistant, MQTT and the Ojas agent with automatic restart.
  5. Keeps the laptop awake on mains power and adds a watchdog that runs every 5 minutes.
  6. Shares the agent privately over HTTPS with Tailscale (your devices only), if installed.

.EXAMPLE
  .\install.ps1 -PairCode ABCD-1234
#>
param(
  [string]$PairCode = "",
  [string]$HubRoot = "D:\OjasHub",
  [switch]$SkipPower
)
$ErrorActionPreference = "Stop"
$hub = Split-Path -Parent $PSScriptRoot
Set-Location $hub
function Step($t) { Write-Host "`n== $t" -ForegroundColor Cyan }
function Ok($t) { Write-Host "  OK  $t" -ForegroundColor Green }
function Warn($t) { Write-Host "  !!  $t" -ForegroundColor Yellow }

Step "GPU"
try { $gpu = & nvidia-smi --query-gpu=name,driver_version --format=csv,noheader; Ok $gpu } catch { Warn "nvidia-smi not found. Frigate will run without GPU decoding (set FRIGATE_HWACCEL= in .env)." }

Step "WSL2"
$wslOk = $false
try { wsl --status *> $null; if ($LASTEXITCODE -eq 0) { $wslOk = $true } } catch {}
if (-not $wslOk) {
  Warn "WSL2 is not installed. Docker Desktop needs it."
  if ((Read-Host "  Install WSL2 now? A restart is needed afterwards (y/n)") -eq "y") {
    wsl --install --no-distribution
    Warn "Restart Windows, then run this script again."
    exit 0
  } else { throw "WSL2 is required." }
}
Ok "WSL2 available"

Step "Docker Desktop"
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  Warn "Docker Desktop is not installed."
  if ((Read-Host "  Install Docker Desktop with winget now? (y/n)") -eq "y") {
    winget install -e --id Docker.DockerDesktop
    Warn "Open Docker Desktop once, accept its terms, and in Settings turn on 'Start Docker Desktop when you sign in'. Then run this script again."
    exit 0
  } else { throw "Docker Desktop is required." }
}
$tries = 0
while ($true) {
  docker info --format '{{.ServerVersion}}' *> $null
  if ($LASTEXITCODE -eq 0) { break }
  if ($tries -eq 0) { Start-Process "$Env:ProgramFiles\Docker\Docker\Docker Desktop.exe" -ErrorAction SilentlyContinue; Write-Host "  Waiting for Docker to start..." }
  if (++$tries -gt 36) { throw "Docker didn't start. Open Docker Desktop and try again." }
  Start-Sleep 5
}
Ok "Docker $(docker info --format '{{.ServerVersion}}')"

Step "Folders on $HubRoot"
foreach ($d in "recordings", "frigate-config", "homeassistant", "agent-data") { New-Item -ItemType Directory -Force -Path (Join-Path $HubRoot $d) | Out-Null }
$cams = Join-Path $HubRoot "agent-data\cameras.yaml"
if (-not (Test-Path $cams)) { Copy-Item (Join-Path $hub "cameras.example.yaml") $cams; Warn "Edit $cams with your camera addresses (RTSP), then run: .\scripts\hub.ps1 probe" }
$free = [math]::Round((Get-PSDrive ($HubRoot.Substring(0, 1))).Free / 1GB)
Ok "$HubRoot ready ($free GB free)"

Step "Settings (.env)"
$envFile = Join-Path $hub ".env"
if (-not (Test-Path $envFile)) {
  Copy-Item (Join-Path $hub ".env.example") $envFile
  # Reuse the web app's public settings if present (publishable key only, never a secret key).
  $web = Join-Path (Split-Path $hub) "web\.env.local"
  if (Test-Path $web) {
    $key = (Select-String -Path $web -Pattern '^VITE_SUPABASE_PUBLISHABLE_KEY=(.+)$').Matches.Groups[1].Value
    if ($key -like "sb_publishable_*") { (Get-Content $envFile) -replace '^OJAS_PUBLISHABLE_KEY=.*', "OJAS_PUBLISHABLE_KEY=$key" | Set-Content -Encoding utf8 $envFile }
  }
  (Get-Content $envFile) -replace '^HUB_ROOT=.*', ("HUB_ROOT=" + ($HubRoot -replace '\\', '/')) | Set-Content -Encoding utf8 $envFile
}
if ((Get-Content $envFile) -match '^OJAS_PUBLISHABLE_KEY=\s*$') { Warn "Set OJAS_PUBLISHABLE_KEY in $envFile (the web app's publishable key)." }
Ok ".env present"

Step "Build"
docker compose build agent
if ($LASTEXITCODE -ne 0) { throw "Build failed." }
Ok "Agent image built"

Step "Pairing"
$state = Join-Path $HubRoot "agent-data\hub.json"
if (Test-Path $state) { Ok "Already paired" }
elseif ($PairCode) {
  docker compose run --rm agent pair $PairCode
  if ($LASTEXITCODE -ne 0) { throw "Pairing failed. Get a new code in Ojas -> Connected -> Hub." }
  Ok "Paired"
} else { Warn "Not paired yet. Get a code in Ojas -> Connected -> Hub and run: .\install.ps1 -PairCode XXXX-XXXX" }

Step "Start"
docker compose up -d
if ($LASTEXITCODE -ne 0) { throw "docker compose up failed." }
Ok "Services started (they restart automatically after crashes and reboots)"

if (-not $SkipPower) {
  Step "Always on (mains power only)"
  powercfg /change standby-timeout-ac 0
  powercfg /change hibernate-timeout-ac 0
  powercfg /setacvalueindex SCHEME_CURRENT SUB_BUTTONS LIDACTION 0
  powercfg /setactive SCHEME_CURRENT
  Ok "No sleep on mains power; closing the lid does nothing while plugged in. Battery settings unchanged."
}

Step "Watchdog"
$watch = Join-Path $PSScriptRoot "hub.ps1"
$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$watch`" watchdog"
$triggers = @(
  (New-ScheduledTaskTrigger -AtLogOn -User $Env:USERNAME),
  (New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5))
)
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 4)
Register-ScheduledTask -TaskName "Ojas hub watchdog" -Action $action -Trigger $triggers -Settings $settings -User $Env:USERNAME -RunLevel Limited -Force | Out-Null
Ok "Checks every 5 minutes: starts Docker if needed and restarts anything unhealthy"

Step "Private HTTPS for the app (Tailscale)"
$ts = Get-Command tailscale -ErrorAction SilentlyContinue
if (-not $ts) { $ts = Get-Item "$Env:ProgramFiles\Tailscale\tailscale.exe" -ErrorAction SilentlyContinue }
if ($ts) {
  & $ts serve --bg --https=443 http://127.0.0.1:8790 | Out-Null
  $dns = ((& $ts status --json | ConvertFrom-Json).Self.DNSName).TrimEnd(".")
  if ($dns) {
    (Get-Content $envFile) -replace '^HUB_PUBLIC_URL=.*', "HUB_PUBLIC_URL=https://$dns" | Set-Content -Encoding utf8 $envFile
    docker compose up -d agent | Out-Null
    Ok "Recordings reachable privately at https://$dns (only on devices signed in to your Tailscale)"
  }
} else {
  Warn "Tailscale not installed. Recordings playback in the app needs it (free): https://tailscale.com/download. Install it here and on both phones, then run this script again."
}

Write-Host "`nDone. Check status any time with: .\scripts\hub.ps1 status" -ForegroundColor Green
