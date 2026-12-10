# Stable Windows build entry point.
$ErrorActionPreference = "Stop"
& (Join-Path $PSScriptRoot "scripts\build\windows.ps1") @args
