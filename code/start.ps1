# Convenience launcher for this Windows workspace. No installs or configuration changes.
param([Parameter(ValueFromRemainingArguments = $true)][string[]]$AugmentArguments)
$ErrorActionPreference = 'Stop'
$augmentNode = Get-Command node -ErrorAction SilentlyContinue
if ($augmentNode) { $augmentNodePath = $augmentNode.Source }
else {
    $augmentNodePath = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe'
    if (-not (Test-Path -LiteralPath $augmentNodePath)) { throw 'Install Node.js 24 or later, then run npm start.' }
}
$augmentCli = Join-Path $PSScriptRoot 'cli.ts'
if (-not (Test-Path -LiteralPath $augmentCli)) { $augmentCli = Join-Path $PSScriptRoot 'app\cli.ts' }
& $augmentNodePath $augmentCli @AugmentArguments
exit $LASTEXITCODE
