# Weekly backup of the pos_dev database, keeping the newest 4.
# When a 5th good backup exists, the oldest is deleted (1, 2, 3, 4 -> 5 comes, 1 goes).
# Only C:\POS_BACKUPS\weekly is managed; older manual backups are never touched.
$ErrorActionPreference = 'Stop'
$Keep = 4
$Dir = 'C:\POS_BACKUPS\weekly'
$Container = 'pos-pg-dev'
$Docker = Join-Path $env:LOCALAPPDATA 'Programs\DockerDesktop\resources\bin\docker.exe'
if (-not (Test-Path $Docker)) { $Docker = 'docker' }

New-Item -ItemType Directory -Force $Dir | Out-Null
$Log = Join-Path $Dir 'backup.log'
function Write-Log($Text) { Add-Content -Path $Log -Value "$(Get-Date -Format s) $Text" }

try {
  $Stamp = Get-Date -Format 'yyyy-MM-dd_HHmm'
  $Final = Join-Path $Dir "pos_dev_$Stamp.dump"
  $Partial = "$Final.partial"

  # Dump inside the container, then copy the file out (binary-safe).
  & $Docker exec $Container pg_dump -U postgres -Fc -f /tmp/weekly.dump pos_dev
  if ($LASTEXITCODE -ne 0) { throw "pg_dump failed ($LASTEXITCODE)" }
  & $Docker cp "${Container}:/tmp/weekly.dump" $Partial
  if ($LASTEXITCODE -ne 0) { throw "copy out failed ($LASTEXITCODE)" }
  & $Docker exec $Container rm -f /tmp/weekly.dump | Out-Null

  # A backup counts only if PostgreSQL can read its table of contents.
  & $Docker cp $Partial "${Container}:/tmp/verify.dump"
  $Toc = & $Docker exec $Container pg_restore --list /tmp/verify.dump
  $Ok = $LASTEXITCODE -eq 0 -and ($Toc | Select-String 'TABLE DATA').Count -gt 0
  & $Docker exec $Container rm -f /tmp/verify.dump | Out-Null
  if (-not $Ok) { Remove-Item $Partial; throw 'backup failed verification' }
  Move-Item $Partial $Final

  # Rotate: keep the newest $Keep good backups.
  $Old = Get-ChildItem $Dir -Filter 'pos_dev_*.dump' | Sort-Object Name -Descending | Select-Object -Skip $Keep
  foreach ($File in $Old) { Remove-Item $File.FullName; Write-Log "removed $($File.Name)" }
  Write-Log "ok $(Split-Path $Final -Leaf) $([math]::Round((Get-Item $Final).Length / 1KB)) KB"
} catch {
  Write-Log "FAILED: $_"
  exit 1
}
