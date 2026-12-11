# Shared helpers for the DSS Control Tower backup and restore scripts.
# Dot-source it: . "$PSScriptRoot\DssBackup.Common.ps1"
# Works in Windows PowerShell 5.1 and PowerShell 7.

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.IO.Compression.FileSystem

$script:RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$script:DefaultEnvFile = Join-Path $script:RepoRoot '.env'
$script:DefaultBackupFolder = Join-Path $script:RepoRoot 'storage\backups'

# Database names a restore may overwrite without -ConfirmTarget.
$script:ScratchDatabasePattern = '_(test|restore_test|shadow)$'

function Read-DssEnv {
  param([Parameter(Mandatory)][string]$Path)
  if (-not (Test-Path -LiteralPath $Path)) { throw "Settings file not found: $Path" }
  $values = @{}
  foreach ($line in Get-Content -LiteralPath $Path) {
    if ($line -match '^\s*([A-Z0-9_]+)\s*=\s*(.*)$') {
      $value = $Matches[2].Trim()
      if ($value.Length -ge 2 -and $value.StartsWith('"') -and $value.EndsWith('"')) {
        $value = $value.Substring(1, $value.Length - 2)
      }
      $values[$Matches[1]] = $value
    }
  }
  return $values
}

# Reads a mysql://USER:PASSWORD@HOST:PORT/DATABASE setting. The password stays in memory only.
function Get-DssDatabase {
  param([Parameter(Mandatory)][hashtable]$Settings, [Parameter(Mandatory)][string]$Name)
  $url = $Settings[$Name]
  if (-not $url) { throw "$Name is not set in the settings file" }
  $uri = [System.Uri]$url
  if ($uri.Scheme -ne 'mysql') { throw "$Name must start with mysql://" }
  $user, $password = $uri.UserInfo.Split(':', 2)
  $database = $uri.AbsolutePath.TrimStart('/')
  if (-not $database) { throw "$Name has no database name" }
  [pscustomobject]@{
    Setting  = $Name
    User     = [System.Uri]::UnescapeDataString($user)
    Password = if ($password) { [System.Uri]::UnescapeDataString($password) } else { '' }
    Host     = $uri.Host
    Port     = if ($uri.Port -gt 0) { $uri.Port } else { 3306 }
    Database = [System.Uri]::UnescapeDataString($database)
  }
}

function Find-MySqlTool {
  param([Parameter(Mandatory)][string]$Name)
  $command = Get-Command "$Name.exe" -ErrorAction SilentlyContinue
  if ($command) { return $command.Source }
  $found = Get-ChildItem 'C:\Program Files\MySQL\MySQL Server *\bin' -Filter "$Name.exe" -Recurse -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending | Select-Object -First 1
  if ($found) { return $found.FullName }
  throw "$Name.exe not found. Install the MySQL Server client tools or add their bin folder to PATH."
}

# The password goes to MySQL in a temporary option file, never on the command line or screen.
function New-MySqlOptionFile {
  param([Parameter(Mandatory)]$Database)
  $quote = { param($v) '"' + ($v -replace '\\', '\\' -replace '"', '\"') + '"' }
  $text = @(
    '[client]'
    "user=$(& $quote $Database.User)"
    "password=$(& $quote $Database.Password)"
    "host=$($Database.Host)"
    "port=$($Database.Port)"
    'default-character-set=utf8mb4'
  ) -join "`n"
  $path = Join-Path ([System.IO.Path]::GetTempPath()) ("dss-mysql-" + [guid]::NewGuid().ToString('N') + '.cnf')
  [System.IO.File]::WriteAllText($path, $text + "`n", (New-Object System.Text.UTF8Encoding $false))
  return $path
}

function Remove-QuietFile {
  param([string]$Path)
  if ($Path -and (Test-Path -LiteralPath $Path)) { Remove-Item -LiteralPath $Path -Force }
}

# Runs a MySQL tool; stdin can come from a file (for restores). Fails on a non-zero exit code.
function Invoke-MySqlTool {
  param(
    [Parameter(Mandatory)][string]$Tool,
    [Parameter(Mandatory)][string[]]$Arguments,
    [string]$InputFile
  )
  $errorFile = [System.IO.Path]::GetTempFileName()
  try {
    $quoted = $Arguments | ForEach-Object { if ($_ -match '\s') { '"' + $_ + '"' } else { $_ } }
    $start = @{
      FilePath               = $Tool
      ArgumentList           = $quoted
      NoNewWindow            = $true
      Wait                   = $true
      PassThru               = $true
      RedirectStandardError  = $errorFile
    }
    if ($InputFile) { $start.RedirectStandardInput = $InputFile }
    $process = Start-Process @start
    $errors = (Get-Content -LiteralPath $errorFile -Raw -ErrorAction SilentlyContinue)
    if ($process.ExitCode -ne 0) {
      throw "$([System.IO.Path]::GetFileName($Tool)) failed (exit $($process.ExitCode)): $errors"
    }
  } finally {
    Remove-QuietFile $errorFile
  }
}

# Runs one SQL statement and returns the result rows as tab-separated lines.
function Invoke-MySqlQuery {
  param([Parameter(Mandatory)]$Database, [Parameter(Mandatory)][string]$Sql)
  $mysql = Find-MySqlTool 'mysql'
  $options = New-MySqlOptionFile $Database
  try {
    $output = & $mysql "--defaults-extra-file=$options" --batch --skip-column-names -e $Sql $Database.Database 2>&1
    if ($LASTEXITCODE -ne 0) { throw "mysql query failed: $output" }
    return @($output | ForEach-Object { "$_" })
  } finally {
    Remove-QuietFile $options
  }
}

function Get-Sha256 {
  param([Parameter(Mandatory)][string]$Path)
  (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Write-HashFile {
  param([Parameter(Mandatory)][string]$Path)
  $hash = Get-Sha256 $Path
  Set-Content -LiteralPath "$Path.sha256" -Value "$hash  $([System.IO.Path]::GetFileName($Path))" -Encoding ASCII
  return $hash
}

# Refuses a damaged or edited backup before anything is overwritten.
function Assert-HashFile {
  param([Parameter(Mandatory)][string]$Path)
  $hashFile = "$Path.sha256"
  if (-not (Test-Path -LiteralPath $hashFile)) {
    Write-Warning "No $([System.IO.Path]::GetFileName($hashFile)) next to the backup, so it cannot be checked."
    return
  }
  $expected = ((Get-Content -LiteralPath $hashFile -Raw).Trim() -split '\s+')[0]
  if ((Get-Sha256 $Path) -ne $expected) { throw "The backup does not match its .sha256 file: $Path" }
}

function Remove-OldBackups {
  param([Parameter(Mandatory)][string]$Folder, [Parameter(Mandatory)][string]$Pattern, [int]$KeepDays)
  if ($KeepDays -le 0) { return }
  $limit = (Get-Date).AddDays(-$KeepDays)
  Get-ChildItem -LiteralPath $Folder -Filter $Pattern -File |
    Where-Object { $_.LastWriteTime -lt $limit } |
    ForEach-Object {
      Remove-QuietFile "$($_.FullName).sha256"
      Remove-Item -LiteralPath $_.FullName -Force
    }
}

function Get-Stamp { (Get-Date).ToString('yyyyMMdd-HHmmss') }

function Get-DefaultFileStoreRoot {
  param([hashtable]$Settings)
  if ($Settings['FILE_STORE_ROOT']) { return $Settings['FILE_STORE_ROOT'] }
  return (Join-Path $script:RepoRoot 'storage\file-store')
}
