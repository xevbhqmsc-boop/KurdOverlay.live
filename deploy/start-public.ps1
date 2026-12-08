param(
  [switch]$Once
)

# Keeps the public tunnel alive and keeps deploy/public-url.txt in sync.
# The dashboard (port 3000) and the TikTok service (port 8091) are kept
# alive by the existing watchdog.ps1.

$ErrorActionPreference = 'Continue'
$deploy = $PSScriptRoot
$logs = Join-Path $deploy 'logs'
if (-not (Test-Path $logs)) { New-Item -ItemType Directory -Path $logs | Out-Null }

$python = (Get-Command python).Source
$cloudflared = Join-Path $deploy 'cloudflared.exe'
$urlFile = Join-Path $deploy 'public-url.txt'
$tunnelLog = Join-Path $logs 'cloudflared.log'
$tunnelOut = Join-Path $logs 'cloudflared.out.log'

function Write-Log($msg) {
  $line = "[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg
  Write-Host $line
  Add-Content -Path (Join-Path $logs 'public.log') -Value $line -Encoding UTF8
}

function Test-Port($port) {
  return [bool](Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue)
}

function Start-Gateway {
  if (Test-Port 8080) { return }
  Write-Log "START gateway on 8080"
  Start-Process -FilePath $python `
    -ArgumentList ('"' + (Join-Path $deploy 'gateway.py') + '"') `
    -WorkingDirectory $deploy -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $logs 'gateway.out.log') `
    -RedirectStandardError (Join-Path $logs 'gateway.err.log') | Out-Null
  Start-Sleep -Seconds 2
}

function Start-Tunnel {
  Write-Log "START cloudflared quick tunnel -> http://127.0.0.1:8080"
  Remove-Item $tunnelLog, $tunnelOut -Force -ErrorAction SilentlyContinue
  $p = Start-Process -FilePath $cloudflared `
    -ArgumentList 'tunnel --no-autoupdate --url http://127.0.0.1:8080' `
    -WorkingDirectory $deploy -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput $tunnelOut `
    -RedirectStandardError $tunnelLog

  $url = $null
  for ($i = 0; $i -lt 80; $i++) {
    Start-Sleep -Milliseconds 500
    if (Test-Path $tunnelLog) {
      $text = Get-Content $tunnelLog -Raw -ErrorAction SilentlyContinue
      if ($text) {
        $m = [regex]::Match($text, 'https://[a-z0-9-]+\.trycloudflare\.com')
        if ($m.Success) { $url = $m.Value; break }
      }
    }
  }

  if ($url) {
    Set-Content -Path $urlFile -Value $url -Encoding UTF8
    Write-Log "PUBLIC URL $url"
  } else {
    Write-Log "WARN no public URL detected (see deploy/logs/cloudflared.log)"
  }
  return $p
}

Write-Log "public launcher starting"

while ($true) {
  Start-Gateway
  $p = Start-Tunnel

  if ($Once) {
    Write-Log "single run mode - leaving tunnel running (pid $($p.Id))"
    exit 0
  }

  while (-not $p.HasExited) { Start-Sleep -Seconds 10 }

  Write-Log "cloudflared exited (code $($p.ExitCode)) - restarting in 5s"
  Start-Sleep -Seconds 5
}
