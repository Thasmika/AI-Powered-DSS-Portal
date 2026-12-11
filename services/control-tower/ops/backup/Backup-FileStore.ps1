<#
.SYNOPSIS
  Archives the SOP Library file store to a zip file with a SHA-256 check file.
.DESCRIPTION
  The folder is FILE_STORE_ROOT from the settings file (.env), or storage\file-store on a
  developer PC. Writes dss-files-<yyyyMMdd-HHmmss>.zip plus a .sha256 file.
  Stored files are never changed after upload, so the archive is safe while the API runs.
.EXAMPLE
  .\Backup-FileStore.ps1 -OutputFolder 'E:\DSS Backups\Files' -KeepDays 35
#>
[CmdletBinding()]
param(
  [string]$EnvFile,
  [string]$FileStoreRoot,
  [string]$OutputFolder,
  [int]$KeepDays = 30
)

. "$PSScriptRoot\DssBackup.Common.ps1"
if (-not $EnvFile) { $EnvFile = $script:DefaultEnvFile }
if (-not $OutputFolder) { $OutputFolder = $script:DefaultBackupFolder }
if (-not $FileStoreRoot) { $FileStoreRoot = Get-DefaultFileStoreRoot (Read-DssEnv $EnvFile) }
if (-not (Test-Path -LiteralPath $FileStoreRoot)) { throw "File store folder not found: $FileStoreRoot" }
$FileStoreRoot = (Resolve-Path -LiteralPath $FileStoreRoot).Path

New-Item -ItemType Directory -Force -Path $OutputFolder | Out-Null
$timer = [System.Diagnostics.Stopwatch]::StartNew()
$files = @(Get-ChildItem -LiteralPath $FileStoreRoot -Recurse -File)
$zipFile = Join-Path $OutputFolder "dss-files-$(Get-Stamp).zip"
[System.IO.Compression.ZipFile]::CreateFromDirectory($FileStoreRoot, $zipFile, 'Optimal', $false)

$hash = Write-HashFile $zipFile
Remove-OldBackups $OutputFolder 'dss-files-*.zip' $KeepDays

[pscustomobject]@{
  FileStore    = $FileStoreRoot
  File         = $zipFile
  FileCount    = $files.Count
  SourceBytes  = ($files | Measure-Object Length -Sum).Sum
  ZipBytes     = (Get-Item -LiteralPath $zipFile).Length
  Sha256       = $hash
  TotalSeconds = [math]::Round($timer.Elapsed.TotalSeconds, 1)
}
