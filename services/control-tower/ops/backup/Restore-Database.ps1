<#
.SYNOPSIS
  Restores a Backup-Database.ps1 file into a database, replacing everything in it.
.DESCRIPTION
  The target is read from the settings file (.env), by default RESTORE_DATABASE_URL.
  Names ending in _test, _restore_test or _shadow are scratch databases. Any other target
  (for example the live database after a failure) also needs -ConfirmTarget <database name>.
  The API and worker must be stopped before restoring the live database.
.EXAMPLE
  .\Restore-Database.ps1 -BackupFile 'E:\DSS Backups\Database\dss-db-dss_control_tower-20261118-020000.sql.zip'
.EXAMPLE
  .\Restore-Database.ps1 -BackupFile ... -TargetUrlSetting DATABASE_URL -ConfirmTarget dss_control_tower
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$BackupFile,
  [string]$EnvFile,
  [string]$TargetUrlSetting = 'RESTORE_DATABASE_URL',
  [string]$ConfirmTarget
)

. "$PSScriptRoot\DssBackup.Common.ps1"
if (-not $EnvFile) { $EnvFile = $script:DefaultEnvFile }
$BackupFile = (Resolve-Path -LiteralPath $BackupFile).Path
$target = Get-DssDatabase (Read-DssEnv $EnvFile) $TargetUrlSetting

if ($target.Database -notmatch $script:ScratchDatabasePattern -and $ConfirmTarget -ne $target.Database) {
  throw "Restoring replaces every table in '$($target.Database)'. Add -ConfirmTarget $($target.Database) to go ahead."
}

$timer = [System.Diagnostics.Stopwatch]::StartNew()
Assert-HashFile $BackupFile
$workFolder = Join-Path ([System.IO.Path]::GetTempPath()) ("dss-restore-" + [guid]::NewGuid().ToString('N'))
$options = New-MySqlOptionFile $target
try {
  [System.IO.Compression.ZipFile]::ExtractToDirectory($BackupFile, $workFolder)
  $sqlFile = @(Get-ChildItem -LiteralPath $workFolder -Filter '*.sql' -File)
  if ($sqlFile.Count -ne 1) { throw 'The backup zip must hold exactly one .sql file' }
  $unzipSeconds = $timer.Elapsed.TotalSeconds

  $mysql = Find-MySqlTool 'mysql'
  $name = $target.Database -replace '`', '``'
  Invoke-MySqlTool $mysql @(
    "--defaults-extra-file=$options",
    '-e',
    "DROP DATABASE IF EXISTS ``$name``; CREATE DATABASE ``$name`` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;"
  )
  Invoke-MySqlTool $mysql @("--defaults-extra-file=$options", $target.Database) -InputFile $sqlFile[0].FullName
} finally {
  Remove-QuietFile $options
  if (Test-Path -LiteralPath $workFolder) { Remove-Item -LiteralPath $workFolder -Recurse -Force }
}

[pscustomobject]@{
  Database       = $target.Database
  BackupFile     = $BackupFile
  UnzipSeconds   = [math]::Round($unzipSeconds, 1)
  LoadSeconds    = [math]::Round($timer.Elapsed.TotalSeconds - $unzipSeconds, 1)
  TotalSeconds   = [math]::Round($timer.Elapsed.TotalSeconds, 1)
}
