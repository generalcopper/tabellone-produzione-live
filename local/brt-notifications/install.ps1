param([Parameter(Mandatory=$true)][long]$Since)
$ErrorActionPreference = 'Stop'
if ($Since -le 0 -or [Math]::Abs([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - $Since) -gt 300000) { throw 'INVALID_ACTIVATION_TIME' }
$runtime = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$taskName = 'LG Control Center - BRT WhatsApp'
$sourceTask = Get-ScheduledTask -TaskName 'LG Control Center - BRT'
$node = 'C:\Program Files\nodejs\node.exe'
$hostExe = $sourceTask.Actions[0].Execute
if (-not (Test-Path $node) -or -not (Test-Path $hostExe)) { throw 'RUNTIME_MISSING' }
foreach ($name in @('relay.mjs','collector.cjs','protocol.cjs')) {
  if (-not (Test-Path (Join-Path $PSScriptRoot $name))) { throw 'RELAY_FILE_MISSING' }
}
if (Test-Path (Join-Path $PSScriptRoot 'activation.json')) { throw 'ALREADY_ACTIVATED' }
[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'activation.json'), (@{since=$Since} | ConvertTo-Json -Compress), (New-Object Text.UTF8Encoding($false)))
$action = New-ScheduledTaskAction -Execute $hostExe -Argument ('"' + $node + '" "' + (Join-Path $PSScriptRoot 'relay.mjs') + '"') -WorkingDirectory $runtime
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1)
$principal = New-ScheduledTaskPrincipal -UserId $sourceTask.Principal.UserId -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 2) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$task = New-ScheduledTask -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'Read-only confirmed BRT label notifications to the existing NUC WhatsApp engine.'
Register-ScheduledTask -TaskName $taskName -InputObject $task -Force | Out-Null
Start-ScheduledTask -TaskName $taskName
Get-ScheduledTask -TaskName $taskName | Select-Object TaskName,State,@{n='Account';e={$_.Principal.UserId}},@{n='RunLevel';e={$_.Principal.RunLevel}}
