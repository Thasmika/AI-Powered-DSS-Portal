<#
.SYNOPSIS
  Restore drill: backs up the database and file store, restores both into scratch places,
  checks that nothing is missing and records the timings.
.DESCRIPTION
  1. Backup-Database.ps1 on the source (SourceUrlSetting, by default DATABASE_URL).
  2. Backup-FileStore.ps1 on the file store.
  3. Restore-Database.ps1 into the scratch database (TargetUrlSetting, by default
     RESTORE_DATABASE_URL = dss_control_tower_restore_test).
  4. Restore-FileStore.ps1 into a new folder under the output folder.
  5. Compares the row count of every table and the file count and size, then removes the
     restored folder. The results go to restore-drill-<yyyyMMdd-HHmmss>.json.
.EXAMPLE
  .\Invoke-RestoreDrill.ps1
#>
[CmdletBinding()]
param(
  [string]$EnvFile,
  [string]$SourceUrlSetting = 'DATABASE_URL',
  [string]$TargetUrlSetting = 'RESTORE_DATABASE_URL',
  [string]$FileStoreRoot,
  [string]$OutputFolder
)

. "$PSScriptRoot\DssBackup.Common.ps1"
if (-not $EnvFile) { $EnvFile = $script:DefaultEnvFile }
if (-not $OutputFolder) { $OutputFolder = Join-Path $script:DefaultBackupFolder 'drill' }
$settings = Read-DssEnv $EnvFile
$source = Get-DssDatabase $settings $SourceUrlSetting
$target = Get-DssDatabase $settings $TargetUrlSetting
if ($source.Database -eq $target.Database -and $source.Host -eq $target.Host) {
  throw 'The drill must restore into a different database than it backs up'
}
if ($target.Database -notmatch $script:ScratchDatabasePattern) {
  throw "The drill only restores into a scratch database (_test, _restore_test or _shadow), not '$($target.Database)'"
}
if (-not $FileStoreRoot) { $FileStoreRoot = Get-DefaultFileStoreRoot $settings }

function Get-TableCounts {
  param($Database)
  $tables = Invoke-MySqlQuery $Database (
    "SELECT table_name FROM information_schema.tables WHERE table_schema = DATABASE() " +
    "AND table_type = 'BASE TABLE' ORDER BY table_name")
  $sql = ($tables | ForEach-Object { "SELECT '$_', COUNT(*) FROM ``$_``" }) -join ' UNION ALL '
  $counts = [ordered]@{}
  foreach ($row in Invoke-MySqlQuery $Database $sql) {
    $name, $count = $row -split "`t"
    $counts[$name] = [long]$count
  }
  return $counts
}

$stamp = Get-Stamp
$drill = [System.Diagnostics.Stopwatch]::StartNew()
Write-Host "Backing up database $($source.Database)..."
$dbBackup = & "$PSScriptRoot\Backup-Database.ps1" -EnvFile $EnvFile -UrlSetting $SourceUrlSetting -OutputFolder $OutputFolder -KeepDays 0
Write-Host "Backing up file store $FileStoreRoot..."
$fileBackup = & "$PSScriptRoot\Backup-FileStore.ps1" -EnvFile $EnvFile -FileStoreRoot $FileStoreRoot -OutputFolder $OutputFolder -KeepDays 0
Write-Host "Restoring into database $($target.Database)..."
$dbRestore = & "$PSScriptRoot\Restore-Database.ps1" -BackupFile $dbBackup.File -EnvFile $EnvFile -TargetUrlSetting $TargetUrlSetting
$restoredFolder = Join-Path $OutputFolder "restored-files-$stamp"
Write-Host "Restoring files into $restoredFolder..."
$fileRestore = & "$PSScriptRoot\Restore-FileStore.ps1" -BackupFile $fileBackup.File -TargetFolder $restoredFolder

Write-Host 'Comparing row counts...'
$compare = [System.Diagnostics.Stopwatch]::StartNew()
$sourceCounts = Get-TableCounts $source
$targetCounts = Get-TableCounts $target
$differences = @(
  foreach ($table in (@($sourceCounts.Keys) + @($targetCounts.Keys) | Sort-Object -Unique)) {
    $a = $sourceCounts[$table]; $b = $targetCounts[$table]
    if ($a -ne $b) { [pscustomobject]@{ Table = $table; Source = $a; Restored = $b } }
  }
)
$filesMatch = $fileRestore.FileCount -eq $fileBackup.FileCount -and $fileRestore.Bytes -eq $fileBackup.SourceBytes
Remove-Item -LiteralPath $restoredFolder -Recurse -Force
$compareSeconds = $compare.Elapsed.TotalSeconds

$result = [ordered]@{
  ranAt              = (Get-Date).ToString('s')
  computer           = $env:COMPUTERNAME
  sourceDatabase     = $source.Database
  restoredDatabase   = $target.Database
  tables             = $sourceCounts.Count
  rows               = ($sourceCounts.Values | Measure-Object -Sum).Sum
  largestTables      = $sourceCounts.GetEnumerator() | Sort-Object Value -Descending | Select-Object -First 5 |
                         ForEach-Object { [ordered]@{ table = $_.Key; rows = $_.Value } }
  dumpBytes          = $dbBackup.DumpBytes
  databaseZipBytes   = $dbBackup.ZipBytes
  files              = $fileBackup.FileCount
  fileBytes          = $fileBackup.SourceBytes
  fileZipBytes       = $fileBackup.ZipBytes
  seconds            = [ordered]@{
    databaseBackup  = $dbBackup.TotalSeconds
    fileBackup      = $fileBackup.TotalSeconds
    databaseRestore = $dbRestore.TotalSeconds
    fileRestore     = $fileRestore.TotalSeconds
    compare         = [math]::Round($compareSeconds, 1)
    total           = [math]::Round($drill.Elapsed.TotalSeconds, 1)
  }
  rowCountsMatch     = $differences.Count -eq 0
  rowDifferences     = $differences
  filesMatch         = $filesMatch
}
$resultFile = Join-Path $OutputFolder "restore-drill-$stamp.json"
$result | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $resultFile -Encoding UTF8

Write-Host ''
Write-Host "Restore drill $(if ($result.rowCountsMatch -and $filesMatch) { 'PASSED' } else { 'FAILED' })"
Write-Host "  $($result.tables) tables, $($result.rows) rows, $($result.files) files"
Write-Host "  Database backup $($dbBackup.TotalSeconds) s, restore $($dbRestore.TotalSeconds) s"
Write-Host "  File backup $($fileBackup.TotalSeconds) s, restore $($fileRestore.TotalSeconds) s"
Write-Host "  Results: $resultFile"
if (-not ($result.rowCountsMatch -and $filesMatch)) { exit 1 }
