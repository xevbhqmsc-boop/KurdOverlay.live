# =============================================================================
# KurdOverlay — start the services at BOOT (before anyone logs in)
#
# Must be run as Administrator (right-click > Run as administrator), or:
#   Start-Process powershell -Verb RunAs -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','<this file>'
#
# Why: the existing KurdOverlayTunnel / KurdOverlayWatchdog tasks use a
# "at logon" trigger, so after a Windows Update reboot the site stays down
# until tiklinux signs in. These two extra tasks run as SYSTEM at startup.
# They cannot create duplicates: the scripts take Global\ mutexes, so the
# logon tasks simply exit when the boot instance is already running.
#
# Remove with:
#   Unregister-ScheduledTask -TaskName KurdOverlayBootWatchdog,KurdOverlayBootTunnel -Confirm:$false
# =============================================================================

$ErrorActionPreference = 'Stop'
$root = 'C:\Users\tiklinux\Desktop\Neuer Ordner (3)\tikoverlay.live (2)'
$log  = Join-Path $root 'logs\boot-task-install.log'

if (-not (Test-Path (Split-Path $log -Parent))) { New-Item -ItemType Directory -Path (Split-Path $log -Parent) -Force | Out-Null }

function Say($m) {
  $line = "[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $m
  Write-Host $line
  try { Add-Content -Path $log -Value $line -Encoding UTF8 } catch {}
}

Say "start (pid $PID)"

$id = [Security.Principal.WindowsIdentity]::GetCurrent()
$pr = New-Object Security.Principal.WindowsPrincipal($id)
Say "user=$($id.Name) admin=$($pr.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator))"
if (-not $pr.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Say "ERROR: run this script as Administrator."
  exit 1
}

try {

$ps1 = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -RestartCount 999 `
  -RestartInterval (New-TimeSpan -Minutes 1) `
  -MultipleInstances IgnoreNew

$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest

$jobs = @(
  @{ Name = 'KurdOverlayBootWatchdog'; Script = (Join-Path $root 'watchdog.ps1') },
  @{ Name = 'KurdOverlayBootTunnel';   Script = (Join-Path $root 'deploy\tunnel-service.ps1') }
)

foreach ($j in $jobs) {
  if (-not (Test-Path $j.Script)) { Say "MISSING $($j.Script) - skipped"; continue }

  $trigger = New-ScheduledTaskTrigger -AtStartup
  try { $trigger.Delay = 'PT45S' } catch {}

  $action = New-ScheduledTaskAction -Execute $ps1 `
    -Argument ('-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}"' -f $j.Script) `
    -WorkingDirectory $root

  Register-ScheduledTask -TaskName $j.Name -Action $action -Trigger $trigger `
    -Principal $principal -Settings $settings -Force | Out-Null

  $t = Get-ScheduledTask -TaskName $j.Name
  Say ("registered {0} | user={1} | state={2} | trigger={3}" -f `
        $t.TaskName, $t.Principal.UserId, $t.State, $t.Triggers[0].CimClass.CimClassName)
}

Say "done. verify with: Get-ScheduledTask -TaskName 'KurdOverlay*' | ft TaskName,State"

} catch {
  Say "FAILED: $($_.Exception.Message)"
  Say ($_.ScriptStackTrace -replace "`r?`n", ' | ')
  exit 1
}
