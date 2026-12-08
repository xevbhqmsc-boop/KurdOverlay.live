# =============================================================================
# KurdOverlay — create a STABLE named Cloudflare Tunnel (no admin needed)
#
# Prerequisite: the domain is already added to your Cloudflare account
# (e.g. kurdoverlay.dpdns.org with Cloudflare nameservers, status = Active).
#
# Usage:
#   .\setup-named-tunnel.ps1 -Hostname kurdoverlay.dpdns.org
#   .\setup-named-tunnel.ps1 -Hostname overlay.mydomain.com -TunnelName kurdoverlay
#
# What it does (idempotent, safe to re-run):
#   1. cloudflared tunnel login      (opens the browser once)
#   2. cloudflared tunnel create     (skipped if it already exists)
#   3. cloudflared tunnel route dns  (skipped if the record exists)
#   4. writes %USERPROFILE%\.cloudflared\config.yml -> http://127.0.0.1:8080
#   5. runs the tunnel for ~20s and checks the public URL answers
#
# It does NOT touch the running quick tunnel, and installs nothing as a service.
# After it passes, run install-cloudflared-service.ps1 as Administrator.
# =============================================================================
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$Hostname,
  [string]$TunnelName = 'kurdoverlay',
  [int]$OriginPort = 8080
)

$ErrorActionPreference = 'Stop'
$deploy  = $PSScriptRoot
$cf      = Join-Path $deploy 'cloudflared.exe'
$userCf  = Join-Path $env:USERPROFILE '.cloudflared'
$logDir  = Join-Path $deploy 'logs'
$logFile = Join-Path $logDir 'named-tunnel-setup.log'

if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }
function Say($m, $color = 'Gray') {
  $line = "[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $m
  Write-Host $line -ForegroundColor $color
  Add-Content -Path $logFile -Value $line -Encoding UTF8
}

if (-not (Test-Path $cf)) { throw "cloudflared.exe not found: $cf" }
if ($Hostname -notmatch '^[a-z0-9]([a-z0-9\-\.]*[a-z0-9])?$') { throw "invalid hostname: $Hostname" }
New-Item -ItemType Directory -Path $userCf -Force | Out-Null

# ---------------------------------------------------------------- 1) login
$cert = Join-Path $userCf 'cert.pem'
if (-not (Test-Path $cert)) {
  Say "opening the browser for Cloudflare login - pick the zone that owns $Hostname" 'Cyan'
  & $cf tunnel login
  if (-not (Test-Path $cert)) { throw "login did not produce cert.pem - aborted" }
}
Say "cert.pem OK"

# --------------------------------------------------------- 2) create tunnel
function Get-Tunnels {
  # `cloudflared tunnel list` prints a table: ID  NAME  CREATED  CONNECTIONS
  # (the --output flag changed meaning across versions, so parse the table)
  $raw = (& $cf tunnel list 2>$null | Out-String)
  $list = @()
  foreach ($line in ($raw -split "`r?`n")) {
    if ($line -match '^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\s+(\S+)') {
      $list += [pscustomobject]@{ id = $matches[1]; name = $matches[2] }
    }
  }
  return $list
}

$tun = Get-Tunnels | Where-Object { $_.name -eq $TunnelName } | Select-Object -First 1
if (-not $tun) {
  Say "creating tunnel '$TunnelName'" 'Cyan'
  & $cf tunnel create $TunnelName | ForEach-Object { Say "  $_" }
  $tun = Get-Tunnels | Where-Object { $_.name -eq $TunnelName } | Select-Object -First 1
}
if (-not $tun) { throw "could not create or find tunnel '$TunnelName'" }
$tunnelId = $tun.id
Say "tunnel id: $tunnelId"

$cred = Join-Path $userCf "$tunnelId.json"
if (-not (Test-Path $cred)) { throw "credentials file missing: $cred (re-run with a new -TunnelName)" }

# ------------------------------------------------------------ 3) DNS route
Say "routing $Hostname -> tunnel '$TunnelName'" 'Cyan'
$routeOut = (& $cf tunnel route dns $TunnelName $Hostname 2>&1 | Out-String)
if ($routeOut -match 'already exists|record.*exists') { Say "  DNS record already exists - kept" }
else { Say ("  " + ($routeOut.Trim() -replace "`r?`n", ' ')) }

# ------------------------------------------------------- 4) config.yml (user)
$configPath = Join-Path $userCf 'config.yml'
$config = @"
tunnel: $tunnelId
credentials-file: $cred

ingress:
  - hostname: $Hostname
    service: http://127.0.0.1:$OriginPort
  - service: http_status:404
"@
Set-Content -Path $configPath -Value $config -Encoding ascii
Say "wrote $configPath"

# --------------------------------------------------------- 5) live check
Say "starting the tunnel for a 20s live check..." 'Cyan'
$proc = Start-Process -FilePath $cf `
  -ArgumentList @('tunnel', '--config', $configPath, 'run') `
  -PassThru -WindowStyle Hidden
$ok = $false
try {
  for ($i = 0; $i -lt 10; $i++) {
    Start-Sleep -Seconds 2
    try {
      $r = Invoke-WebRequest -UseBasicParsing -Uri "https://$Hostname/api/status" -TimeoutSec 8
      if ($r.StatusCode -eq 200) { $ok = $true; break }
    } catch {}
  }
} finally {
  Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
}

if ($ok) {
  Say "SUCCESS: https://$Hostname answers 200" 'Green'
  Say "next: run install-cloudflared-service.ps1 as Administrator (one command)" 'Yellow'
} else {
  Say "the hostname did not answer yet. Usually DNS propagation (2-5 min)." 'Yellow'
  Say "re-test manually:  curl.exe -s -o NUL -D - https://$Hostname/api/status" 'Yellow'
}
