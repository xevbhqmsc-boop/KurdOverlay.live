param()

$ErrorActionPreference = 'Continue'
$root = 'C:\Users\tiklinux\Desktop\Neuer Ordner (3)\tikoverlay.live (2)'
$logs = Join-Path $root 'logs'
if (-not (Test-Path $logs)) { New-Item -ItemType Directory -Path $logs | Out-Null }

function Write-Log($msg) {
  $line = "[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg
  Write-Host $line
  Add-Content -Path (Join-Path $logs 'watchdog.log') -Value $line -Encoding UTF8
}

function Start-Server($name, $cmd, $cfg, $envVars, $logFile) {
  $existing = Get-NetTCPConnection -State Listen -LocalPort $cfg.port -ErrorAction SilentlyContinue
  if ($existing) {
    Write-Log "OK $name already running (port $($cfg.port), pid $($existing.OwningProcess))"
    return
  }
  Write-Log "START $name on port $($cfg.port)"
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $cmd
  foreach ($k in $envVars.Keys) { $psi.EnvironmentVariables[$k] = $envVars[$k] }
  $psi.Arguments = $cfg.line
  $psi.WorkingDirectory = $cfg.cwd
  $psi.UseShellExecute = $false
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.CreateNoWindow = $false
  $proc = New-Object System.Diagnostics.Process
  $proc.StartInfo = $psi
  try {
    $proc.Start() | Out-Null
    $proc.StandardOutput.ReadToEndAsync() | Out-Null
    $proc.StandardError.ReadToEndAsync() | Out-Null
    Start-Sleep -Seconds 2
    Add-Content -Path $logFile -Value "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] started pid $($proc.Id)" -Encoding UTF8
  } catch {
    Write-Log "FAIL start $name : $($_.Exception.Message)"
  }
}

# lock so only ONE watchdog instance runs
$lockFile = Join-Path $logs 'watchdog.lock'
$lock = New-Object System.Threading.Mutex($false, 'Global\TikOverlayWatchdog')
if (-not $lock.WaitOne(0)) { Write-Log "Another watchdog instance is running - exiting."; exit 0 }

try {
  while ($true) {
    Start-Server 'frontend-api' 'C:\Program Files\Python314\python.exe' @{line='"server.py"'; cwd=$root; port=3000} @{} (Join-Path $logs 'frontend-api.log')
    Start-Server 'tiktok-service' 'C:\Program Files\nodejs\node.exe' @{line='"server.js"'; cwd=Join-Path $root 'tiktok-service'; port=8091} @{PORT='8091'} (Join-Path $logs 'tiktok-service.log')

    # health check
    $frontendUp = $false
    try { $r = Invoke-WebRequest -Uri 'http://localhost:3000/' -UseBasicParsing -TimeoutSec 5; $frontendUp = ($r.StatusCode -ge 200 -and $r.StatusCode -lt 500) } catch {}
    $tiktokUp = $false
    try { $r2 = Invoke-WebRequest -Uri 'http://localhost:8091/api/session' -UseBasicParsing -TimeoutSec 5; $tiktokUp = ($r2.StatusCode -ge 200 -and $r2.StatusCode -lt 500) } catch {}

    $stamp = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
    Add-Content -Path (Join-Path $logs 'health.log') -Value "[$stamp] frontend=$frontendUp tiktok=$tiktokUp" -Encoding UTF8
    if (-not $frontendUp) {
      Write-Log "HEALTH frontend DOWN - killing stale process on 3000 if any"
      $stale = Get-NetTCPConnection -State Listen -LocalPort 3000 -ErrorAction SilentlyContinue
      if ($stale) { Stop-Process -Id $stale.OwningProcess -Force -ErrorAction SilentlyContinue }
    }
    if (-not $tiktokUp) {
      Write-Log "HEALTH tiktok DOWN - killing stale process on 8091 if any"
      $stale = Get-NetTCPConnection -State Listen -LocalPort 8091 -ErrorAction SilentlyContinue
      if ($stale) { Stop-Process -Id $stale.OwningProcess -Force -ErrorAction SilentlyContinue }
    }

    Start-Sleep -Seconds 30
  }
} finally {
  $lock.ReleaseMutex()
}