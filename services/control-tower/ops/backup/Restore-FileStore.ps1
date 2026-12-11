<#
.SYNOPSIS
  Unpacks a Backup-FileStore.ps1 archive into an empty folder.
.DESCRIPTION
  Never writes into a folder that already holds files. To bring back the live file store,
  stop the API and worker, rename the damaged folder, restore into the original path and
  start them again.
.EXAMPLE
  .\Restore-FileStore.ps1 -BackupFile 'E:\DSS Backups\Files\dss-files-20261118-020500.zip' -TargetFolder 'D:\DSS Control Tower\File Store'
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$BackupFile,
  [Parameter(Mandatory)][string]$TargetFolder
)

. "$PSScriptRoot\DssBackup.Common.ps1"
$BackupFile = (Resolve-Path -LiteralPath $BackupFile).Path
if ((Test-Path -LiteralPath $TargetFolder) -and @(Get-ChildItem -LiteralPath $TargetFolder -Force).Count -gt 0) {
  throw "The target folder is not empty: $TargetFolder"
}

$timer = [System.Diagnostics.Stopwatch]::StartNew()
Assert-HashFile $BackupFile
New-Item -ItemType Directory -Force -Path $TargetFolder | Out-Null
[System.IO.Compression.ZipFile]::ExtractToDirectory($BackupFile, $TargetFolder)
$files = @(Get-ChildItem -LiteralPath $TargetFolder -Recurse -File)

[pscustomobject]@{
  TargetFolder = (Resolve-Path -LiteralPath $TargetFolder).Path
  FileCount    = $files.Count
  Bytes        = ($files | Measure-Object Length -Sum).Sum
  TotalSeconds = [math]::Round($timer.Elapsed.TotalSeconds, 1)
}
