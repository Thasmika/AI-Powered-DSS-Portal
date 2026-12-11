<#
.SYNOPSIS
  Backs up the DSS Control Tower database to a zipped mysqldump file with a SHA-256 check file.
.DESCRIPTION
  Reads the database address from the settings file (.env) and writes
  dss-db-<database>-<yyyyMMdd-HHmmss>.sql.zip plus a .sha256 file to the output folder.
  Uses one consistent snapshot (--single-transaction), so the API can keep running.
  Run it before Backup-FileStore.ps1, so the file archive holds every file the database names.
.EXAMPLE
  .\Backup-Database.ps1 -OutputFolder 'E:\DSS Backups\Database' -KeepDays 35
#>
[CmdletBinding()]
param(
  [string]$EnvFile,
  [string]$UrlSetting = 'DATABASE_URL',
  [string]$OutputFolder,
  [int]$KeepDays = 30
)

. "$PSScriptRoot\DssBackup.Common.ps1"
if (-not $EnvFile) { $EnvFile = $script:DefaultEnvFile }
if (-not $OutputFolder) { $OutputFolder = $script:DefaultBackupFolder }

# mysqldump writes a trigger whose body ends in ";" (the audit_logs triggers) in a form the
# mysql client cannot read back, so the triggers are written here instead, after the data
# and without a DEFINER, so they belong to whoever restores them.
function Get-TriggerScript {
  param($Database)
  $rows = Invoke-MySqlQuery $Database (
    "SELECT TO_BASE64(CONCAT('CREATE TRIGGER ``', TRIGGER_NAME, '`` ', ACTION_TIMING, ' ', " +
    "EVENT_MANIPULATION, ' ON ``', EVENT_OBJECT_TABLE, '`` FOR EACH ROW ', " +
    "TRIM(TRAILING ';' FROM TRIM(ACTION_STATEMENT)))) FROM information_schema.TRIGGERS " +
    "WHERE TRIGGER_SCHEMA = DATABASE() ORDER BY EVENT_OBJECT_TABLE, ACTION_ORDER")
  $lines = @('', '-- Triggers (written by Backup-Database.ps1)', 'DELIMITER ;;')
  foreach ($row in $rows) {
    $statement = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String(($row -replace '\\n', '')))
    $lines += "$statement;;"
  }
  $lines += 'DELIMITER ;'
  return $lines
}

$database = Get-DssDatabase (Read-DssEnv $EnvFile) $UrlSetting
New-Item -ItemType Directory -Force -Path $OutputFolder | Out-Null

$timer = [System.Diagnostics.Stopwatch]::StartNew()
$sqlFile = Join-Path $OutputFolder "dss-db-$($database.Database)-$(Get-Stamp).sql"
$zipFile = "$sqlFile.zip"
$options = New-MySqlOptionFile $database
try {
  Invoke-MySqlTool (Find-MySqlTool 'mysqldump') @(
    "--defaults-extra-file=$options",
    '--single-transaction',
    '--quick',
    '--no-tablespaces',
    '--set-gtid-purged=OFF',
    '--skip-triggers',
    "--result-file=$sqlFile",
    $database.Database
  )
  [System.IO.File]::AppendAllText(
    $sqlFile, ((Get-TriggerScript $database) -join "`n") + "`n", (New-Object System.Text.UTF8Encoding $false))
  $dumpSeconds = $timer.Elapsed.TotalSeconds

  $zip = [System.IO.Compression.ZipFile]::Open($zipFile, 'Create')
  try {
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
      $zip, $sqlFile, [System.IO.Path]::GetFileName($sqlFile), 'Optimal') | Out-Null
  } finally {
    $zip.Dispose()
  }
  $sqlBytes = (Get-Item -LiteralPath $sqlFile).Length
} finally {
  Remove-QuietFile $options
  Remove-QuietFile $sqlFile
}

$hash = Write-HashFile $zipFile
Remove-OldBackups $OutputFolder "dss-db-$($database.Database)-*.sql.zip" $KeepDays

[pscustomobject]@{
  Database     = $database.Database
  File         = $zipFile
  DumpBytes    = $sqlBytes
  ZipBytes     = (Get-Item -LiteralPath $zipFile).Length
  Sha256       = $hash
  DumpSeconds  = [math]::Round($dumpSeconds, 1)
  TotalSeconds = [math]::Round($timer.Elapsed.TotalSeconds, 1)
}
