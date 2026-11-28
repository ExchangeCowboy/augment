param(
    [ValidateRange(0,23)][int]$Hour = 3,
    [ValidateRange(0,59)][int]$Minute = 0,
    [string]$TaskName = 'Augment nightly dream',
    [string]$NodePath = (Get-Command node -ErrorAction Stop).Source,
    [switch]$Remove
)
$ErrorActionPreference = 'Stop'
if ($Remove) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    return
}
$augmentRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$cli = Join-Path $augmentRoot 'app/cli.ts'
if (-not (Test-Path -LiteralPath $cli)) { throw 'Augment CLI was not found beside this script.' }
$escapedNode = $NodePath.Replace("'", "''")
$escapedCli = $cli.Replace("'", "''")
$command = "& '$escapedNode' '$escapedCli' dream; exit `$LASTEXITCODE"
$encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($command))
$powershell = Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe'
$action = New-ScheduledTaskAction -Execute $powershell -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand $encoded" -WorkingDirectory $PSScriptRoot
$trigger = New-ScheduledTaskTrigger -Daily -At ([datetime]::Today.AddHours($Hour).AddMinutes($Minute))
$identity = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$principal = New-ScheduledTaskPrincipal -UserId $identity -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 4)
# Preserve an existing task unless it already targets this installation.
$existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($existing -and ($existing.Actions.Arguments -notcontains $action.Arguments)) { throw 'An existing task with this name targets another command. Choose a different TaskName.' }
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'Consolidate Augment daily experience and retain morning dream reports.' -Force | Select-Object TaskName,State
