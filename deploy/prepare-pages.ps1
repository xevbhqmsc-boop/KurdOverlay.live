[CmdletBinding()]
param(
  [string]$OutputPath
)

$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$source = (Resolve-Path (Join-Path $repoRoot 'tikoverlay.live')).Path

if (-not $OutputPath) {
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmssfff'
  $OutputPath = Join-Path $env:LOCALAPPDATA ("KurdOverlay\pages-output-" + $stamp)
}

$destination = [System.IO.Path]::GetFullPath($OutputPath)
$sourcePrefix = $source.TrimEnd('\') + '\'
$repoPrefix = $repoRoot.TrimEnd('\') + '\'
if ($destination.Equals($source, [System.StringComparison]::OrdinalIgnoreCase) -or
    $destination.StartsWith($sourcePrefix, [System.StringComparison]::OrdinalIgnoreCase) -or
    $destination.Equals($repoRoot, [System.StringComparison]::OrdinalIgnoreCase) -or
    $destination.StartsWith($repoPrefix, [System.StringComparison]::OrdinalIgnoreCase) -or
    $destination.Equals([System.IO.Path]::GetPathRoot($destination), [System.StringComparison]::OrdinalIgnoreCase)) {
  throw 'OutputPath must be a non-root directory outside the repository; source files are never modified.'
}
if (Test-Path -LiteralPath $destination) {
  throw "OutputPath already exists; choose a new empty path: $destination"
}
if ([System.IO.Path]::GetPathRoot($destination) -ne [System.IO.Path]::GetPathRoot($source)) {
  throw 'Use an output path on the same drive as tikoverlay.live so the script can create hard links without duplicating media.'
}

$limit = 25 * 1024 * 1024
$files = Get-ChildItem -LiteralPath $source -Force -Recurse -File
$included = New-Object System.Collections.Generic.List[System.IO.FileInfo]
$oversized = New-Object System.Collections.Generic.List[System.IO.FileInfo]
$development = New-Object System.Collections.Generic.List[string]
$rewrittenFiles = 0
$challengeScriptsRemoved = 0
$utf8NoBom = [System.Text.UTF8Encoding]::new($false)

foreach ($file in $files) {
  $relative = $file.FullName.Substring($source.Length).TrimStart('\')
  $segments = $relative -split '\\'

  if ($segments -contains 'node_modules' -or
      $segments -contains '.git' -or
      $segments -contains '__pycache__' -or
  $relative -match '^cdn-cgi\\challenge-platform\\' -or
  $segments -contains 'actions-section-extracted' -or
      $file.Name -ieq 'debug.html' -or
      $file.Name -match '\.bak(?:-|$)') {
    $development.Add($relative)
    continue
  }

  if ($file.Length -gt $limit) {
    $oversized.Add($file)
    continue
  }

  $included.Add($file)
}

if ($included.Count -gt 20000) {
  throw "The Pages Wrangler limit is 20,000 files; staging found $($included.Count) eligible files."
}

New-Item -ItemType Directory -Path $destination -Force | Out-Null
foreach ($file in $included) {
  $relative = $file.FullName.Substring($source.Length).TrimStart('\')
  $target = Join-Path $destination $relative
  $parent = Split-Path -Parent $target
  if (-not (Test-Path -LiteralPath $parent)) {
    New-Item -ItemType Directory -Path $parent -Force | Out-Null
  }

  if ($file.Extension -ieq '.html') {
    $content = [System.IO.File]::ReadAllText($file.FullName, [System.Text.Encoding]::UTF8)
    $updatedContent = $content
    $isLegacyApiFile = $relative -in @(
      'widgets\coin-jar\index.html',
      'widgets\goals\like-goal\coin-jar\index.html',
      'widgets\top-combined\index.html'
    )

    if ($isLegacyApiFile) {
      $updatedContent = [System.Text.RegularExpressions.Regex]::Replace(
        $updatedContent,
        'const\s+API_BASE\s*=\s*isLocal\s*\?\s*([''"])http://localhost:3000\1\s*:\s*([''"])https://api\.tikflux\.live\2\s*;',
        'const API_BASE = window.ENV_CONFIG?.API_URL || location.origin;'
      )
      $updatedContent = [System.Text.RegularExpressions.Regex]::Replace(
        $updatedContent,
        'const\s+API_ROOT\s*=\s*isLocal\s*\?\s*([''"])http://localhost:3000\1\s*:\s*([''"])https://api\.tikflux\.live\2\s*;',
        'const API_ROOT = window.ENV_CONFIG?.API_URL || location.origin;'
      )

      if ($updatedContent -ceq $content) {
        throw "Expected a legacy API base URL in '$relative', but it was not found."
      }
    }

    $removedFromFile = 0
    $marker = '__CF$cv$params'
    while ($true) {
      $markerIndex = $updatedContent.IndexOf($marker, [System.StringComparison]::Ordinal)
      if ($markerIndex -lt 0) {
        break
      }

      $scriptStart = $updatedContent.LastIndexOf(
        '<script',
        $markerIndex,
        [System.StringComparison]::OrdinalIgnoreCase
      )
      $scriptEnd = $updatedContent.IndexOf(
        '</script>',
        $markerIndex,
        [System.StringComparison]::OrdinalIgnoreCase
      )
      if ($scriptStart -lt 0 -or $scriptEnd -lt $scriptStart) {
        throw "Could not isolate a stale Cloudflare challenge script in '$relative'."
      }

      $updatedContent = $updatedContent.Remove($scriptStart, $scriptEnd + 9 - $scriptStart)
      $removedFromFile++
    }

    if ($updatedContent -cne $content) {
      Copy-Item -LiteralPath $file.FullName -Destination $target
      [System.IO.File]::WriteAllText($target, $updatedContent, $utf8NoBom)
      if ($isLegacyApiFile) {
        $rewrittenFiles++
      }
      $challengeScriptsRemoved += $removedFromFile
      continue
    }
  }

  try {
    New-Item -ItemType HardLink -Path $target -Target $file.FullName -ErrorAction Stop | Out-Null
  } catch {
    throw "Could not stage '$relative' as a same-drive hard link. No source file was changed. $($_.Exception.Message)"
  }
}

$workerTemplate = [System.IO.File]::ReadAllText(
  (Join-Path $PSScriptRoot 'pages\_worker.js'),
  [System.Text.Encoding]::UTF8
)
$assetPaths = @($included | ForEach-Object {
  $_.FullName.Substring($source.Length).TrimStart('\').Replace('\', '/')
})
$assetJson = ConvertTo-Json -InputObject $assetPaths -Compress
$assetMarker = 'const ASSET_PATHS = new Set([]);'
if (-not $workerTemplate.Contains($assetMarker)) {
  throw 'The Pages Worker asset manifest marker was not found.'
}
$worker = $workerTemplate.Replace(
  $assetMarker,
  "const ASSET_PATHS = new Set($assetJson);"
)
[System.IO.File]::WriteAllText(
  (Join-Path $destination '_worker.js'),
  $worker,
  $utf8NoBom
)

$stagedFiles = Get-ChildItem -LiteralPath $destination -Recurse -File
$stagedOversized = $stagedFiles | Where-Object { $_.Length -gt $limit }
if ($stagedFiles.Count -gt 20000) {
  throw "The staged Wrangler output exceeds 20,000 files: $($stagedFiles.Count)"
}
if ($stagedOversized) {
  throw "Staging contains files over Pages' 25 MiB limit: $($stagedOversized.Count)"
}
$oversizedMiB = ($oversized | Measure-Object -Property Length -Sum).Sum / 1MB
Write-Host ("Static files staged: {0}; total payload: {1:N1} MiB" -f $included.Count, (($included | Measure-Object -Property Length -Sum).Sum / 1MB))
Write-Host ("Omitted for backend fallback (>25 MiB): {0}; total: {1:N1} MiB" -f $oversized.Count, $oversizedMiB)
Write-Host ("Development/Cloudflare challenge files omitted: {0}" -f $development.Count)
Write-Host ("Legacy API base URLs adjusted in staged copies: {0}" -f $rewrittenFiles)
Write-Host ("Stale Cloudflare challenge scripts removed from staged HTML: {0}" -f $challengeScriptsRemoved)
Write-Host ("Pages Wrangler file count, including _worker.js: {0}/20,000" -f $stagedFiles.Count)
if ($oversized.Count -gt 0) {
  Write-Host 'Oversized files will be requested from the Windows backend through the Pages Worker:'
  foreach ($file in $oversized) {
    $relative = $file.FullName.Substring($source.Length).TrimStart('\')
    Write-Host ("  {0:N1} MiB  {1}" -f ($file.Length / 1MB), $relative)
  }
}

Write-Output $destination
