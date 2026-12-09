$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path

function Resolve-Python {
  if ($env:PYTHON -and (Test-Path $env:PYTHON)) { return @($env:PYTHON) }
  $pyLauncher = Get-Command "py" -ErrorAction SilentlyContinue
  if ($pyLauncher) { return @($pyLauncher.Source, "-3") }
  $pyCmd = Get-Command "python" -ErrorAction SilentlyContinue
  if ($pyCmd) { return @($pyCmd.Source) }
  throw "Nenhum interpretador Python 3 encontrado. Defina `$env:PYTHON ou instale Python 3."
}

$pyParts = @(Resolve-Python)
$pyExe = $pyParts[0]
$pyPrefix = @()
if ($pyParts.Count -gt 1) { $pyPrefix = $pyParts[1..($pyParts.Count - 1)] }

function Invoke-Py {
  param([string[]]$ArgsList)
  & $pyExe @pyPrefix @ArgsList
  if ($LASTEXITCODE -ne 0) { throw "Python command failed (exit $LASTEXITCODE): $($ArgsList -join ' ')" }
}

Set-Location $root

# Fail fast if required build/runtime dependencies are missing
Invoke-Py @("-c", "import sys, PyInstaller, psutil, PIL, curl_cffi; print('Python:', sys.version.split()[0], '| PyInstaller:', PyInstaller.__version__, '| curl_cffi:', getattr(curl_cffi, '__version__', 'ok'), '| Pillow:', PIL.__version__)")

Invoke-Py @("-m", "compileall", "-q", "src")
Invoke-Py @("-m", "PyInstaller", "--noconfirm", "--clean", "--distpath", (Join-Path $root "dist"), "--workpath", (Join-Path $root "build"), (Join-Path $root "Kore.spec"))

$exe = Join-Path $root "dist\KoreSetup.exe"
if (-not (Test-Path $exe)) { throw "Artefato não gerado: $exe" }
$hash = (Get-FileHash $exe -Algorithm SHA256).Hash.ToLowerInvariant()
$size = (Get-Item $exe).Length
Write-Output "BUILD_OK: $exe ($size bytes)"
Write-Output "SHA256: $hash"
