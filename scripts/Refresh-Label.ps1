$ErrorActionPreference='Stop'
$taskRoot='C:\Users\GCMonitor\AppData\Local\GeneralCopper'
$flag=Join-Path $taskRoot 'diagnostics'
function OwnedBrowser {
 @(Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object {$_.CommandLine -like '*--user-data-dir="C:\Users\GCMonitor\AppData\Local\GeneralCopper\ChromeProfile"*' -and $_.CommandLine -like '*--app="https://general-copper-centro-operativo.web.app/?display=1"*' -and $_.CommandLine -notmatch '--type='})
}
if(Test-Path $flag){throw 'Diagnostic state changed'}
$owned=@(OwnedBrowser);if($owned.Count -ne 1){throw 'Dedicated display browser is not unique'}
$oldProcessId=$owned[0].ProcessId
Set-Content -Path $flag -Value 'temporary-caption-verification-20261207' -Encoding Ascii
try {
 if(-not (Get-Process -Id $oldProcessId).CloseMainWindow()){throw 'Display close not accepted'}
 $limit=(Get-Date).AddSeconds(40);$ready=$false
 do {
  Start-Sleep -Seconds 2
  try {
   $currentPort=Get-Content (Join-Path $taskRoot 'ChromeProfile\DevToolsActivePort') -TotalCount 1
   $targets=Invoke-RestMethod -Uri ('http://127.0.0.1:'+$currentPort+'/json/list') -TimeoutSec 2
   if(@($targets | Where-Object {$_.type -eq 'page' -and $_.url -like 'https://general-copper-centro-operativo.web.app/*'}).Count -eq 1){$ready=$true;break}
  }catch{}
 }while((Get-Date) -lt $limit)
 if(-not $ready){throw 'Display diagnostic unavailable'}
 & 'C:\Program Files\nodejs\node.exe' 'C:\Users\GCMonitor\AppData\Local\GeneralCopper\Verify-Label.mjs'
 if($LASTEXITCODE -ne 0){throw 'Published label verification failed'}
} finally {
 if((Test-Path $flag) -and ([string](Get-Content $flag -Raw)).Trim() -eq 'temporary-caption-verification-20261207'){Remove-Item $flag}
 $diagnosticBrowser=@(OwnedBrowser)
 if($diagnosticBrowser.Count -eq 1 -and $diagnosticBrowser[0].CommandLine -match 'remote-debugging'){
  $diagnosticProcessId=$diagnosticBrowser[0].ProcessId
  if(-not (Get-Process -Id $diagnosticProcessId).CloseMainWindow()){throw 'Normal display restore close failed'}
 }
 $limit=(Get-Date).AddSeconds(35);$restored=$false
 do {
  Start-Sleep -Seconds 2
  $normal=@(OwnedBrowser);$state=[string](Get-Content (Join-Path $taskRoot 'monitor-status.txt') -Raw)
  if($normal.Count -eq 1 -and $normal[0].CommandLine -notmatch 'remote-debugging' -and $state -match 'fullscreen=True' -and $state -match ('pid='+$normal[0].ProcessId)){$restored=$true;break}
 }while((Get-Date) -lt $limit)
 $cleanup=[pscustomobject]@{diagnosticFlagRemoved=(-not(Test-Path $flag));normalBrowserRestored=$restored;monitor=$state.Trim();verifiedAt=[DateTime]::UtcNow.ToString('o')}
 if(Test-Path (Join-Path $taskRoot 'label-published-proof.json')){
  $proof=Get-Content (Join-Path $taskRoot 'label-published-proof.json') -Raw | ConvertFrom-Json
  $proof | Add-Member -NotePropertyName diagnosticCleanup -NotePropertyValue $cleanup -Force
  $proof | ConvertTo-Json -Depth 10 | Set-Content (Join-Path $taskRoot 'label-published-proof.json') -Encoding UTF8
 }
 $cleanup | ConvertTo-Json -Compress
 if(-not $restored){throw 'Normal display restore not verified'}
}
