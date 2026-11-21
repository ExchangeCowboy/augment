# Keep the existing workspace command working after the move.
param([Parameter(ValueFromRemainingArguments = $true)][string[]]$AugmentArguments)
& (Join-Path $PSScriptRoot 'augment\app\start.ps1') @AugmentArguments
exit $LASTEXITCODE
