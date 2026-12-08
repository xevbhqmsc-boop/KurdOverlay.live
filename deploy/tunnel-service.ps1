param(
  [switch]$Once
)

# ---------------------------------------------------------------------------
# KurdOverlay public tunnel service
#
# Keeps the public trycloudflare URL alive for as long as the machine is on:
#   * gateway on 127.0.0.1:8080  (HTTP -> 3000, /ws -> 8091)
#   * cloudflared quick tunnel    (https://<random>.trycloudflare.com)
#
# The script is meant to be started by a Scheduled Task (at logon), so it does
# not depend on any interactive shell session. It writes the current public URL
# to deploy/public-url.txt and health-checks it every 30s; when the URL stops
# answering it restarts cloudflared and publishes the new URL.
# ---------------------------------------------------------------------------

$ErrorActionPreference = 'Continue'

$deploy = $PSScriptRoot
$logs = Join-Path $deploy 'logs'
if (-not (Test-Path $logs)) { New-Item -ItemType Directory -Path $logs -Force | Out-Null }

$python = (Get-Command python).Source
$cloudflared = Join-Path $deploy 'cloudflared.exe'
$urlFile = Join-Path $deploy 'public-url.txt'
$logFile = Join-Path $logs 'tunnel-service.log'
$tunnelLog = Join-Path $logs 'cloudflared.log'
$tunnelOld = Join-Path $logs 'cloudflared.prev.log'
$tunnelOut = Join-Path $logs 'cloudflared.out.log'
$gwOut = Join-Path $logs 'gateway.out.log'
$gwErr = Join-Path $logs 'gateway.err.log'

function Write-Log($msg) {
  $line = "[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg
  Add-Content -Path $logFile -Value $line -Encoding UTF8
  Add-Content -Path (Join-Path $logs 'public.log') -Value $line -Encoding UTF8
}

function Test-Port($port) {
  return [bool](Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue)
}

# Only one instance may run (scheduled task + manual start must not fight).
$mutex = New-Object System.Threading.Mutex($false, 'Global\KurdOverlayTunnelService')
if (-not $mutex.WaitOne(0)) {
  Write-Log 'another instance is already running - exiting'
  exit 0
}

function Start-Gateway {
  if (Test-Port 8080) { return $true }
  Write-Log 'START gateway on 8080'
  try {
    Start-Process -FilePath $python `
      -ArgumentList ('"' + (Join-Path $deploy 'gateway.py') + '"') `
      -WorkingDirectory $deploy -WindowStyle Hidden `
      -RedirectStandardOutput $gwOut -RedirectStandardError $gwErr | Out-Null
  } catch {
    Write-Log "gateway start failed: $($_.Exception.Message)"
    return $false
  }
  for ($i = 0; $i -lt 20; $i++) {
    Start-Sleep -Milliseconds 500
    if (Test-Port 8080) { Write-Log 'gateway is up'; return $true }
  }
  Write-Log 'gateway did not open port 8080'
  return $false
}

function Start-Tunnel {
  Write-Log 'START cloudflared quick tunnel -> http://127.0.0.1:8080'

  # rotate the previous log so the new URL is easy to find
  if (Test-Path $tunnelLog) {
    Move-Item -Path $tunnelLog -Destination $tunnelOld -Force -ErrorAction SilentlyContinue
  }

  $p = Start-Process -FilePath $cloudflared `
    -ArgumentList 'tunnel --no-autoupdate --url http://127.0.0.1:8080' `
    -WorkingDirectory $deploy -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput $tunnelOut -RedirectStandardError $tunnelLog

  $found = $null
  for ($i = 0; $i -lt 80; $i++) {
    Start-Sleep -Milliseconds 500
    if ($p.HasExited) { break }
    if (Test-Path $tunnelLog) {
      $text = Get-Content $tunnelLog -Raw -ErrorAction SilentlyContinue
      if ($text) {
        $m = [regex]::Matches($text, 'https://[a-z0-9-]+\.trycloudflare\.com')
        if ($m.Count -gt 0) { $found = $m[$m.Count - 1].Value; break }
      }
    }
  }

  if ($found) {
    Set-Content -Path $urlFile -Value $found -Encoding UTF8
    Write-Log "PUBLIC URL $found (pid $($p.Id))"
  } else {
    Write-Log "WARN no public URL detected (cloudflared exited: $($p.HasExited))"
  }
  return $p
}

function Test-Public($u) {
  if (-not $u) { return $false }
  try {
    $r = Invoke-WebRequest -Uri ($u + '/config') -UseBasicParsing -TimeoutSec 20
    return ($r.StatusCode -eq 200)
  } catch {
    return $false
  }
}

Write-Log '===== tunnel service starting ====='

$cf = $null
$url = $null
$fails = 0

while ($true) {
  try {
    if (-not (Test-Port 8080)) { Start-Gateway | Out-Null }

    if ($null -eq $cf -or $cf.HasExited) {
      if ($null -ne $cf) { Write-Log "cloudflared exited (code $($cf.ExitCode)) - restarting" }
      $cf = Start-Tunnel
      $url = $null
      if (Test-Path $urlFile) { $url = (Get-Content $urlFile -Raw -ErrorAction SilentlyContinue) }
      if ($url) { $url = $url.Trim() }
      $fails = 0
    }

    if ($Once) {
      Write-Log "single run mode - leaving tunnel running (pid $($cf.Id))"
      exit 0
    }

    Start-Sleep -Seconds 30

    if ($null -ne $cf -and -not $cf.HasExited -and $url) {
      if (Test-Public $url) {
        if ($fails -gt 0) { Write-Log 'health recovered' }
        $fails = 0
      } else {
        $fails++
        Write-Log "health check failed ($fails/3) for $url"
        if ($fails -ge 3) {
          Write-Log 'tunnel looks dead - restarting cloudflared'
          try { Stop-Process -Id $cf.Id -Force -ErrorAction SilentlyContinue } catch {}
          Start-Sleep -Seconds 3
          $cf = $null
          $url = $null
          $fails = 0
        }
      }
    }
  } catch {
    Write-Log "loop error: $($_.Exception.Message)"
    Start-Sleep -Seconds 10
  }
}
