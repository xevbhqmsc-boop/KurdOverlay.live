# =============================================================================
# KurdOverlay — install cloudflared as a Windows service (needs Administrator)
#
# Run AFTER setup-named-tunnel.ps1 succeeded.
# The service starts at boot as LocalSystem, so the site comes back without
# anybody logging in, and the public URL never changes again.
#
# Usage (elevated PowerShell):
#   powershell -NoProfile -ExecutionPolicy Bypass -File "<path>\install-cloudflared-service.ps1"
#   ... -DisableQuickTunnel      # also disables the old random trycloudflare task
#
# Remove the service later:
#   sc.exe stop cloudflared
#   cloudflared.exe service uninstall
# =============================================================================
[CmdletBinding()]
param(
  [string]$TunnelName = 'kurdoverlay',
  [switch]$DisableQuickTunnel
)

$ErrorActionPreference = 'Stop'
$deploy  = $PSScriptRoot
$root    = Split-Path -Parent $deploy
$logDir  = Join-Path $deploy 'logs'
$logFile = Join-Path $logDir 'cloudflared-service.log'
$userCf  = Join-Path $env:USERPROFILE '.cloudflared'
$svcCf   = 'C:\Windows\System32\config\systemprofile\.cloudflared'
$exeDir  = 'C:\Cloudflared\bin'

if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }
function Say($m, $color = 'Gray') {
  $line = "[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $m
  Write-Host $line -ForegroundColor $color
  Add-Content -Path $logFile -Value $line -Encoding UTF8
}

# ------------------------------------------------------------------ admin?
$id = [Security.Principal.WindowsIdentity]::GetCurrent()
if (-not (New-Object Security.Principal.WindowsPrincipal($id)).IsInRole(
      [Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Say "ERROR: run this script as Administrator." 'Red'
  exit 1
}

# ------------------------------------------------------- find the tunnel id
$userConfig = Join-Path $userCf 'config.yml'
if (-not (Test-Path $userConfig)) { throw "missing $userConfig - run setup-named-tunnel.ps1 first" }
$cfgText = Get-Content $userConfig -Raw
if ($cfgText -notmatch 'tunnel:\s*([0-9a-f\-]{36})') { throw "no tunnel id in $userConfig" }
$tunnelId = $matches[1]
$credSrc  = Join-Path $userCf "$tunnelId.json"
$certSrc  = Join-Path $userCf 'cert.pem'
if (-not (Test-Path $credSrc)) { throw "missing credentials: $credSrc" }
Say "tunnel $tunnelId"

# ------------------------------------------------------------- copy files
New-Item -ItemType Directory -Path $exeDir -Force | Out-Null
Copy-Item (Join-Path $deploy 'cloudflared.exe') (Join-Path $exeDir 'cloudflared.exe') -Force
$exe = Join-Path $exeDir 'cloudflared.exe'
Say "cloudflared copied to $exe"

New-Item -ItemType Directory -Path $svcCf -Force | Out-Null
Copy-Item $credSrc (Join-Path $svcCf "$tunnelId.json") -Force
if (Test-Path $certSrc) { Copy-Item $certSrc (Join-Path $svcCf 'cert.pem') -Force }

# config with ABSOLUTE paths under systemprofile (what LocalSystem can read)
$hostname = 'kurdoverlay.dpdns.org'
if ($cfgText -match 'hostname:\s*(\S+)') { $hostname = $matches[1] }
$svcConfig = @"
tunnel: $tunnelId
credentials-file: $svcCf\$tunnelId.json

ingress:
  - hostname: $hostname
    service: http://127.0.0.1:8080
  - service: http_status:404

logfile: C:\Cloudflared\cloudflared.log
loglevel: info
"@
$svcConfigPath = Join-Path $svcCf 'config.yml'
Set-Content -Path $svcConfigPath -Value $svcConfig -Encoding ascii
Say "wrote $svcConfigPath (hostname $hostname)"

# --------------------------------------------------------- install service
$svc = Get-Service -Name 'cloudflared' -ErrorAction SilentlyContinue
if ($svc) {
  Say "service already installed - updating ImagePath"
} else {
  Say "installing the Windows service"
  & $exe service install | ForEach-Object { Say "  $_" }
  Start-Sleep -Seconds 2
}

$svc = Get-Service -Name 'cloudflared' -ErrorAction SilentlyContinue
if (-not $svc) { throw "service 'cloudflared' was not created" }

# make sure the service runs OUR config
$regPath = "HKLM:\SYSTEM\CurrentControlSet\Services\$($svc.Name)"
$imagePath = "`"$exe`" --config=`"$svcConfigPath`" tunnel run"
try { Stop-Service -Name $svc.Name -Force -ErrorAction SilentlyContinue } catch {}
Set-ItemProperty -Path $regPath -Name 'ImagePath' -Value $imagePath
Set-Service -Name $svc.Name -StartupType Automatic
Say "ImagePath = $imagePath"

Start-Service -Name $svc.Name
Start-Sleep -Seconds 8
$svc = Get-Service -Name $svc.Name
Say ("service status: {0}" -f $svc.Status) $(if ($svc.Status -eq 'Running') { 'Green' } else { 'Red' })

# ------------------------------------------------------------------ verify
$ok = $false
for ($i = 0; $i -lt 8; $i++) {
  try {
    $r = Invoke-WebRequest -UseBasicParsing -Uri "https://$hostname/api/status" -TimeoutSec 8
    if ($r.StatusCode -eq 200) { $ok = $true; break }
  } catch { Start-Sleep -Seconds 3 }
}
Say ("https://$hostname/api/status -> " + $(if ($ok) { '200 OK' } else { 'not answering yet' })) $(if ($ok) { 'Green' } else { 'Yellow' })

# --------------------------------------------------- old quick tunnel task
if ($DisableQuickTunnel) {
  $t = Get-ScheduledTask -TaskName 'KurdOverlayTunnel' -ErrorAction SilentlyContinue
  if ($t) {
    Disable-ScheduledTask -TaskName 'KurdOverlayTunnel' | Out-Null
    Say "disabled scheduled task KurdOverlayTunnel (the running instance keeps going until you stop it)" 'Yellow'
  }
}

Set-Content -Path (Join-Path $deploy 'public-url.txt') -Value "https://$hostname" -Encoding ascii
Say "public-url.txt updated"
Say "done."
