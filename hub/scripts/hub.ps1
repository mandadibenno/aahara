<#
.SYNOPSIS
  Manage the Ojas home hub.
.EXAMPLE
  .\hub.ps1 status | logs [service] | restart | stop | start | update | probe | watchdog
#>
param([Parameter(Position = 0)][string]$Command = "status", [Parameter(Position = 1)][string]$Arg = "")
$hub = Split-Path -Parent $PSScriptRoot
Set-Location $hub
$log = Join-Path $hub "watchdog.log"

function DockerUp { docker info *> $null; return ($LASTEXITCODE -eq 0) }

switch ($Command) {
  "status" {
    if (-not (DockerUp)) { Write-Host "Docker is not running." -ForegroundColor Yellow; break }
    docker compose ps --format "table {{.Service}}\t{{.Status}}"
    try { $h = Invoke-RestMethod http://127.0.0.1:8790/health -TimeoutSec 5; Write-Host "`nAgent: running, paired = $($h.paired)" } catch { Write-Host "`nAgent: not answering" -ForegroundColor Yellow }
    $root = (Select-String -Path .env -Pattern '^HUB_ROOT=(.+)$').Matches.Groups[1].Value
    if ($root) {
      $rec = Join-Path $root "recordings"
      $size = (Get-ChildItem $rec -Recurse -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum
      $free = (Get-PSDrive $root.Substring(0, 1)).Free
      Write-Host ("Recordings: {0:N1} GB   Free on {1}: {2:N0} GB" -f ($size / 1GB), $root.Substring(0, 2), ($free / 1GB))
    }
  }
  "logs" { if ($Arg) { docker compose logs --tail 100 -f $Arg } else { docker compose logs --tail 50 -f agent } }
  "restart" { docker compose restart }
  "stop" { docker compose stop }
  "start" { docker compose up -d }
  "update" { docker compose pull; docker compose up -d --build }
  "probe" { docker compose run --rm agent probe }
  "watchdog" {
    # Runs every 5 minutes from Task Scheduler. Starts Docker if needed and restarts unhealthy services.
    $stamp = Get-Date -Format s
    if (-not (DockerUp)) {
      Start-Process "$Env:ProgramFiles\Docker\Docker\Docker Desktop.exe" -ErrorAction SilentlyContinue
      Add-Content $log "$stamp docker not running; started Docker Desktop"
      break
    }
    docker compose up -d *> $null
    $bad = docker ps --filter "label=com.docker.compose.project=ojas-hub" --filter "health=unhealthy" --format "{{.Label ""com.docker.compose.service""}}"
    foreach ($s in $bad) { docker compose restart $s *> $null; Add-Content $log "$stamp restarted unhealthy $s" }
    if ((Test-Path $log) -and (Get-Item $log).Length -gt 1MB) { Get-Content $log -Tail 500 | Set-Content $log }
  }
  default { Write-Host "Commands: status, logs [service], restart, stop, start, update, probe, watchdog" }
}
