param([Parameter(Mandatory=$true)][string]$DataDirectory, [string]$Python)
$ErrorActionPreference = 'Stop'
if (-not $Python) {
  $Python = Join-Path $env:USERPROFILE '.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe'
  if (-not (Test-Path -LiteralPath $Python)) { throw 'Pass -Python with the full path to Python 3.12.' }
}
$avatarData = [IO.Path]::GetFullPath($DataDirectory)
$avatarRuntime = Join-Path $avatarData 'app/runtime/avatar'
$avatarPython = Join-Path $avatarRuntime 'Scripts/python.exe'
if (-not (Test-Path -LiteralPath $avatarPython)) { & $Python -m venv $avatarRuntime; if ($LASTEXITCODE) { throw 'Could not create speech environment.' } }
& $avatarPython -m pip install 'torch==2.9.1' --index-url https://download.pytorch.org/whl/cu130
if ($LASTEXITCODE) { throw 'GPU runtime installation failed.' }
& $avatarPython -m pip install -r (Join-Path $PSScriptRoot 'requirements.txt')
if ($LASTEXITCODE) { throw 'Speech dependencies failed.' }
$avatarConfig = Join-Path $avatarData 'config/avatar.toml'
New-Item -ItemType Directory -Force -Path (Split-Path $avatarConfig) | Out-Null
if (-not (Test-Path -LiteralPath $avatarConfig)) { Copy-Item -LiteralPath (Join-Path $PSScriptRoot '../../config/avatar.toml') -Destination $avatarConfig }
$env:HF_HOME = Join-Path $avatarData 'models/avatar/huggingface'
$env:PYTHONUTF8 = '1'
& $avatarPython -B (Join-Path $PSScriptRoot 'voice.py') --data $avatarData --prepare
if ($LASTEXITCODE) { throw 'Model preparation failed.' }
Write-Host 'Local speech is ready. Run augment avatar.'
