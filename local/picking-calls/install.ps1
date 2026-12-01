$ErrorActionPreference='Stop'
$root=$PSScriptRoot
$taskName='LGTrading Picking Calls'
if(Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue){throw 'Call task already exists; review before replacing'}
icacls.exe $root /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-19:(OI)(CI)RX' | Out-Null
if($LASTEXITCODE -ne 0){throw 'Cannot protect call runtime'}
icacls.exe (Join-Path $root 'data') /grant:r '*S-1-5-19:(OI)(CI)M' | Out-Null
if($LASTEXITCODE -ne 0){throw 'Cannot grant call data access'}
& 'C:\Program Files\nodejs\node.exe' (Join-Path $root 'prepare-key.cjs')
if($LASTEXITCODE -ne 0){throw 'Cannot prepare call credential'}
$action=New-ScheduledTaskAction -Execute 'C:\Program Files\nodejs\node.exe' -Argument ('--max-old-space-size=96 "'+(Join-Path $root 'worker.cjs')+'"') -WorkingDirectory $root
$trigger=New-ScheduledTaskTrigger -AtStartup
$watchdog=New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(5) -RepetitionInterval (New-TimeSpan -Minutes 5)
$principal=New-ScheduledTaskPrincipal -UserId 'S-1-5-19' -LogonType ServiceAccount -RunLevel Limited
$settings=New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 2) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger @($trigger,$watchdog) -Principal $principal -Settings $settings -Description 'WhatsApp FBA voice notices only at 14:00 Europe/Rome; independent opt-in defaults off; local Nicola audio.' | Out-Null
Start-ScheduledTask -TaskName $taskName
Write-Output 'Call worker installed as LocalService; recipient flags remain unchanged.'
