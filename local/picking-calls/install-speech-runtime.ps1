$ErrorActionPreference='Stop'
$root=Join-Path $PSScriptRoot 'voice-runtime'
$file=Join-Path $root 'vc_redist.x64.exe'
if(-not (Test-Path 'C:\Windows\System32\msvcp140.dll')){
 & curl.exe --fail --silent --show-error --location 'https://aka.ms/vc14/vc_redist.x64.exe' --output $file
 if($LASTEXITCODE -ne 0){throw 'Microsoft runtime download failed'}
 $signature=Get-AuthenticodeSignature -FilePath $file
 if($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation'){throw 'Microsoft signature verification failed'}
 $installer=Start-Process -FilePath $file -ArgumentList '/install','/quiet','/norestart','/log',(Join-Path $root 'vc-runtime-install.log') -PassThru -Wait
 if($installer.ExitCode -notin @(0,3010)){throw ('Microsoft runtime install failed: '+$installer.ExitCode)}
 [pscustomobject]@{Version=(Get-Item $file).VersionInfo.FileVersion;Sha256=(Get-FileHash $file).Hash;ExitCode=$installer.ExitCode;RebootPerformed=$false} | ConvertTo-Json | Set-Content (Join-Path $root 'vc-runtime-install.json')
 Write-Output ('Microsoft speech dependency installed; exit '+$installer.ExitCode+'; no restart requested.')
}else{Write-Output 'Microsoft runtime already present.'}
