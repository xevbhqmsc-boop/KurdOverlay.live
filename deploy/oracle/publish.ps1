# =============================================================================
# KurdOverlay â€” build a deploy bundle and upload it to the Oracle VM
#
#   .\publish.ps1 -Target ubuntu@140.238.x.x -Key C:\Users\me\.ssh\kurd.key
#   .\publish.ps1 -Target ubuntu@140.238.x.x -Key ... -IncludeReleases
#   .\publish.ps1 -LocalOnly            # just build the .tar.gz, no upload
#
# What goes in the bundle:
#   server.py, supporters_data.json, alert_catalog.json
#   tiktok-service/   (no .env, no node_modules, no *.log)
#   tikoverlay.live/  (no releases/ unless -IncludeReleases)
#   deploy/           (gateway.py + oracle/, no cloudflared.exe, no logs/)
#   data/             (consistent SQLite snapshot + gift-gallery.json)
#
# What NEVER goes in the bundle:
#   .env, any key/token, node_modules, logs, backups, desktop/, events.log
# =============================================================================
[CmdletBinding()]
param(
  [string]$Target = "",
  [string]$Key = "",
  [switch]$IncludeReleases,
  [switch]$LocalOnly,
  [string]$RemoteDir = "/opt/kurdoverlay",
  [string]$OutDir = ""
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)   # ...\tikoverlay.live (2)
if (-not (Test-Path (Join-Path $Root 'server.py'))) {
  $Root = 'C:\Users\tiklinux\Desktop\Neuer Ordner (3)\tikoverlay.live (2)'
}
if (-not $OutDir) { $OutDir = Join-Path $env:TEMP 'kurdoverlay-publish' }

function Step($msg) { Write-Host "`n== $msg" -ForegroundColor Cyan }
function Ok($msg)   { Write-Host "   $msg" -ForegroundColor DarkGray }

function Invoke-Robocopy {
  param([string]$Src, [string]$Dst, [string[]]$Extra)
  $null = New-Item -ItemType Directory -Path $Dst -Force
  if (-not $Extra) { $Extra = @() }
  & robocopy $Src $Dst /E /R:1 /W:1 /NFL /NDL /NJH /NJS /NP @Extra | Out-Null
  # robocopy: 0-7 = success, >=8 = failure
  if ($LASTEXITCODE -ge 8) { throw "robocopy failed ($LASTEXITCODE) for $Src" }
  $global:LASTEXITCODE = 0
}

$stage = Join-Path $OutDir 'stage'
Step "staging in $stage"
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Path $stage -Force | Out-Null

# ---------------------------------------------------------------- static site
Step "static site (tikoverlay.live)"
$siteExcl = @('/XF', '*.map')
if (-not $IncludeReleases) { $siteExcl += @('/XD', 'releases') }
Invoke-Robocopy -Src (Join-Path $Root 'tikoverlay.live') -Dst (Join-Path $stage 'tikoverlay.live') -Extra $siteExcl

# -------------------------------------------------------------- node service
Step "tiktok-service (code only)"
Invoke-Robocopy -Src (Join-Path $Root 'tiktok-service') -Dst (Join-Path $stage 'tiktok-service') `
  -Extra @('/XD', 'node_modules', '/XF', '.env', '*.log', '*.bak*', 'edge_check.js')

# --------------------------------------------------------------------- deploy
Step "deploy (gateway + oracle units)"
Invoke-Robocopy -Src (Join-Path $Root 'deploy') -Dst (Join-Path $stage 'deploy') `
  -Extra @('/XD', 'logs', '/XF', 'cloudflared.exe', 'public-url.txt')

# ----------------------------------------------------------------------- data
Step "data (consistent SQLite snapshot)"
$dataOut = Join-Path $stage 'data'
New-Item -ItemType Directory -Path $dataOut -Force | Out-Null
$snapScript = Join-Path $OutDir 'snapshot_db.py'
@'
import os, sqlite3, sys
src_path, dst_path = sys.argv[1], sys.argv[2]
uri = "file:" + src_path.replace("\\", "/") + "?mode=ro"
src = sqlite3.connect(uri, uri=True)
dst = sqlite3.connect(dst_path)
src.backup(dst)
dst.execute("PRAGMA journal_mode=DELETE")
ok = dst.execute("PRAGMA integrity_check").fetchone()[0]
dst.close(); src.close()
print("snapshot integrity:", ok, os.path.getsize(dst_path), "bytes")
'@ | Set-Content -Path $snapScript -Encoding utf8
& python $snapScript (Join-Path $Root 'data\tikflux.db') (Join-Path $dataOut 'tikflux.db')
if ($LASTEXITCODE -ne 0) { throw "sqlite snapshot failed" }
foreach ($f in @('gift-gallery.json')) {
  $p = Join-Path $Root "data\$f"
  if (Test-Path $p) { Copy-Item $p (Join-Path $dataOut $f) }
}

# --------------------------------------------------------------- root entries
Step "root files"
foreach ($f in @('server.py', 'supporters_data.json', 'alert_catalog.json')) {
  $p = Join-Path $Root $f
  if (Test-Path $p) { Copy-Item $p (Join-Path $stage $f) } else { Ok "missing (skipped): $f" }
}

# ------------------------------------------------------------------- the .env
Step "env template"
Copy-Item (Join-Path $PSScriptRoot '.env.example') (Join-Path $stage 'tiktok-service\.env.example')

# sanity: no secrets slipped through
Step "secret check"
$bad = Get-ChildItem $stage -Recurse -File -Force |
       Where-Object { $_.Name -eq '.env' -or $_.Name -match '^\.env\.' -and $_.Name -ne '.env.example' }
if ($bad) { $bad | ForEach-Object { Ok "REMOVING $($_.FullName)" }; $bad | Remove-Item -Force }
$keys = Get-ChildItem $stage -Recurse -File -Include '*.json','*.js','*.py','*.sh','*.yml','*.example' -ErrorAction SilentlyContinue |
        Select-String -Pattern 'TIKTOK_API_KEY\s*=\s*[A-Za-z0-9]{20,}' -ErrorAction SilentlyContinue
if ($keys) { throw "a real TIKTOK_API_KEY value is inside the bundle - aborting" }
Ok "no .env / no API key in bundle"

# -------------------------------------------------------------------- archive
Step "archive"
$stamp  = Get-Date -Format 'yyyyMMdd-HHmmss'
$tarOut = Join-Path $OutDir "kurdoverlay-$stamp.tar.gz"
if (Test-Path $tarOut) { Remove-Item $tarOut -Force }
& tar -czf $tarOut -C $stage .
if ($LASTEXITCODE -ne 0) { throw "tar failed" }
$size = (Get-Item $tarOut).Length
$sha  = (Get-FileHash $tarOut -Algorithm SHA256).Hash
Ok ("{0}  ({1:N1} MB)" -f $tarOut, ($size / 1MB))
Ok "sha256 $sha"

if ($LocalOnly -or -not $Target) {
  Write-Host "`nLocal only. Upload with:" -ForegroundColor Yellow
  Write-Host "  scp -i <key> `"$tarOut`" ubuntu@<IP>:/tmp/" -ForegroundColor Yellow
  return
}

# --------------------------------------------------------------------- upload
$sshOpts = @('-o', 'StrictHostKeyChecking=accept-new')
if ($Key) { $sshOpts += @('-i', $Key) }

Step "upload -> ${Target}:/tmp/"
& scp @sshOpts $tarOut "${Target}:/tmp/"
if ($LASTEXITCODE -ne 0) { throw "scp failed" }

Step "extract on the server"
$remote = @"
set -e
sudo mkdir -p $RemoteDir/app
sudo tar -xzf /tmp/$(Split-Path $tarOut -Leaf) -C $RemoteDir/app
sudo chown -R kurd:kurd $RemoteDir/app
sudo mkdir -p $RemoteDir/backups
echo '--- extracted ---'
ls -la $RemoteDir/app
echo
echo 'next:'
echo '  sudo bash $RemoteDir/app/deploy/oracle/install.sh'
"@
& ssh @sshOpts $Target $remote
if ($LASTEXITCODE -ne 0) { throw "remote extract failed" }

Write-Host "`nDone. Bundle: $tarOut" -ForegroundColor Green
Write-Host "Remember: the API key is NOT in the bundle. Create /opt/kurdoverlay/app/tiktok-service/.env on the server from .env.example." -ForegroundColor Yellow
