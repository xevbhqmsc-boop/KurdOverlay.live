# Elevated verification helper — dumps the boot tasks to logs\boot-tasks-verify.log
$root = Split-Path -Parent $PSScriptRoot
$out  = Join-Path $root 'logs\boot-tasks-verify.log'
$lines = @()
$lines += "== $((Get-Date).ToString('s')) =="
$lines += "user=$([Security.Principal.WindowsIdentity]::GetCurrent().Name)"
$found = Get-ScheduledTask -ErrorAction SilentlyContinue | Where-Object { $_.TaskName -like 'KurdOverlay*' }
if (-not $found) {
  $lines += "NO KurdOverlay* tasks found"
} else {
  foreach ($t in $found) {
    $lines += "--- $($t.TaskName) ---"
    $lines += "  state     : $($t.State)"
    $lines += "  user      : $($t.Principal.UserId) / $($t.Principal.LogonType) / $($t.Principal.RunLevel)"
    foreach ($tr in $t.Triggers) {
      $lines += "  trigger   : $($tr.CimClass.CimClassName) enabled=$($tr.Enabled) delay=$($tr.Delay)"
    }
    $lines += "  action    : $($t.Actions[0].Execute) $($t.Actions[0].Arguments)"
    $lines += "  settings  : restart=$($t.Settings.RestartCount)/$($t.Settings.RestartInterval) limit=$($t.Settings.ExecutionTimeLimit) multi=$($t.Settings.MultipleInstances)"
    try {
      $info = Get-ScheduledTaskInfo -TaskName $t.TaskName -ErrorAction Stop
      $lines += "  lastRun   : $($info.LastRunTime) result=$($info.LastTaskResult) nextRun=$($info.NextRunTime)"
    } catch { $lines += "  lastRun   : n/a" }
  }
}
$lines += "== done =="
Set-Content -Path $out -Value $lines -Encoding UTF8
