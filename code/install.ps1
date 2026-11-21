# Install Augment in this folder. Prerequisites remain managed by their owners.
[CmdletBinding()]
param([switch]$NoPath)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

try {
    if ($env:OS -ne 'Windows_NT') { throw 'This installer supports Windows. See INSTALLATION.md.' }
    $augmentProductRoot = $PSScriptRoot
    if (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'cli.ts')) { $augmentProductRoot = Split-Path $PSScriptRoot -Parent }
    foreach ($augmentFile in @('package.json', 'package-lock.json', 'app/cli.ts', 'app/providers/codex-path.ts', 'app/providers/codex-login.ts', 'config/augment.toml', 'augment.cmd', 'start.ps1', 'install-command.ps1')) {
        $augmentBase = $PSScriptRoot
        if ($augmentFile -match '^(app/|config/)') { $augmentBase = $augmentProductRoot }
        if (-not (Test-Path -LiteralPath (Join-Path $augmentBase $augmentFile) -PathType Leaf)) {
            throw "Missing $augmentFile. Extract the complete Augment download before running this installer."
        }
    }

    Write-Host 'Checking Node.js and npm...'
    $augmentNode = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue
    if (-not $augmentNode) { throw 'Install Node.js 24 or newer, including npm, from https://nodejs.org/en/download. Reopen your terminal and rerun the installer.' }
    $augmentVersion = & $augmentNode.Source --version
    if ($LASTEXITCODE -ne 0 -or "$augmentVersion" -notmatch '^v(\d+)\.' -or [int]$Matches[1] -lt 24) {
        throw 'Augment requires Node.js 24 or newer. Update Node.js, reopen your terminal, and rerun the installer.'
    }
    $augmentNpm = Get-Command npm.cmd -CommandType Application -ErrorAction SilentlyContinue
    if (-not $augmentNpm) { throw 'npm was not found. Install Node.js with npm enabled, reopen your terminal, and rerun the installer.' }

    Push-Location -LiteralPath $PSScriptRoot
    try {
        Write-Host 'Installing Augment dependencies...'
        & $augmentNpm.Source ci --omit=dev --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed. Check your internet connection and npm output, then rerun the installer.' }

        if (-not $NoPath) { & (Join-Path $PSScriptRoot 'install-command.ps1') }
    } finally { Pop-Location }

    Write-Host ''
    Write-Host 'Augment installation complete.'
    if ($NoPath) { Write-Host 'Configure from this folder with: .\augment.cmd setup; then .\augment.cmd chat' }
    else { Write-Host 'Open a new terminal and run: augment setup; then augment chat' }
    Write-Host 'First launch begins personal onboarding. Existing settings and memories are preserved.'
} catch {
    Write-Host ("Installation stopped: " + $_.Exception.Message) -ForegroundColor Red
    exit 1
}
