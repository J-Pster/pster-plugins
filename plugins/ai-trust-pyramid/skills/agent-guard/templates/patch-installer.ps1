<#
.SYNOPSIS
  Deliver a change to protected guard files (hooks dir, rules) that the agent may not edit.
.DESCRIPTION
  The agent builds a patch directory (new files laid out like the target); the OWNER runs this script.
  Steps: refuse unsafe targets, back up the target, copy the patch over it, run the tests, and on ANY
  failure restore the backup automatically. Exit 0 installed, 1 tests failed (restored), 2 usage error.
.PARAMETER Target
  Directory to patch (for example the hooks directory).
.PARAMETER Patch
  Directory whose contents are copied over Target.
.PARAMETER Backup
  Default: <Target>.backup-<timestamp> (kept after success).
.PARAMETER TestCommand
  Default: node --test  (run inside Target; exit code 0 means pass).
.EXAMPLE
  pwsh -File patch-installer.ps1 -Target C:\work\hooks -Patch C:\work\patch
#>
param(
  [Parameter(Mandatory = $true)][string]$Target,
  [Parameter(Mandatory = $true)][string]$Patch,
  [string]$Backup = '',
  [string]$TestCommand = 'node --test'
)

$ErrorActionPreference = 'Stop'

function Fail([string]$Message, [int]$Code) {
  [Console]::Error.WriteLine("error: $Message")
  exit $Code
}

if (-not (Test-Path -LiteralPath $Target -PathType Container)) { Fail "target directory not found: $Target" 2 }
if (-not (Test-Path -LiteralPath $Patch -PathType Container)) { Fail "patch directory not found: $Patch" 2 }

$targetFull = (Resolve-Path -LiteralPath $Target).Path.TrimEnd('\', '/')
$patchFull = (Resolve-Path -LiteralPath $Patch).Path.TrimEnd('\', '/')
$homeFull = [Environment]::GetFolderPath('UserProfile').TrimEnd('\', '/')
if ($targetFull.Length -le 3 -or $targetFull -ieq $homeFull) { Fail "refusing to patch an unsafe target: $targetFull" 2 }

if ($Backup -eq '') { $Backup = "$targetFull.backup-$(Get-Date -Format 'yyyyMMdd-HHmmss')" }
if (Test-Path -LiteralPath $Backup) { Fail "backup path already exists: $Backup" 2 }

function Restore-Target {
  [Console]::Error.WriteLine("restoring $targetFull from $Backup")
  try {
    Remove-Item -LiteralPath $targetFull -Recurse -Force
    New-Item -ItemType Directory -Path $targetFull | Out-Null
    Copy-Item -Path (Join-Path $Backup '*') -Destination $targetFull -Recurse -Force
  } catch {
    [Console]::Error.WriteLine("error: restore failed, the backup is intact at ${Backup}: $_")
  }
}

Write-Output "backup:  $targetFull -> $Backup"
New-Item -ItemType Directory -Path $Backup | Out-Null
try {
  Copy-Item -Path (Join-Path $targetFull '*') -Destination $Backup -Recurse -Force
} catch {
  Remove-Item -LiteralPath $Backup -Recurse -Force -ErrorAction SilentlyContinue
  Fail "backup failed: $_" 2
}

Write-Output "install: $patchFull -> $targetFull"
try {
  Copy-Item -Path (Join-Path $patchFull '*') -Destination $targetFull -Recurse -Force
} catch {
  Restore-Target
  Fail "copying the patch failed: $_" 1
}

Write-Output "test:    $TestCommand (in $targetFull)"
Push-Location -LiteralPath $targetFull
try {
  # A child shell, so a test command that calls exit cannot skip the restore below.
  $shell = (Get-Process -Id $PID).Path
  & $shell -NoProfile -Command $TestCommand
  $code = $LASTEXITCODE
} catch {
  $code = 1
} finally {
  Pop-Location
}
if ($code -ne 0) {
  Restore-Target
  Fail 'tests FAILED: the patch is not installed' 1
}

Write-Output "installed. backup kept at $Backup"
