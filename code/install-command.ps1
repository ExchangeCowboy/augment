# Register this checkout on the user's PATH; no app copy or admin rights needed.
$ErrorActionPreference = 'Stop'
$augmentDirectory = $PSScriptRoot
$augmentUserPath = [Environment]::GetEnvironmentVariable('Path', 'User')
$augmentEntries = @($augmentUserPath -split ';' | Where-Object { $_ })
if (-not ($augmentEntries | Where-Object { $_.TrimEnd('\') -ieq $augmentDirectory.TrimEnd('\') })) {
    $augmentNewPath = (@($augmentEntries) + $augmentDirectory) -join ';'
    [Environment]::SetEnvironmentVariable('Path', $augmentNewPath, 'User')
}
if (-not (($env:Path -split ';') | Where-Object { $_.TrimEnd('\') -ieq $augmentDirectory.TrimEnd('\') })) {
    $env:Path += ";$augmentDirectory"
}
Write-Host 'Augment registered. Run augment chat. Existing terminals may need to be reopened.'
