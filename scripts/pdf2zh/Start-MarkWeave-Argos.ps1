$root = $PSScriptRoot
$env:PYTHONUTF8='1'
$env:OMP_NUM_THREADS='3'
$env:OPENBLAS_NUM_THREADS='1'
$env:TMP="$root\tmp"
$env:TEMP=$env:TMP
if (-not (Get-NetTCPConnection -LocalPort 8891 -State Listen -ErrorAction SilentlyContinue)) {
 $instance = Start-Process -FilePath "$root\light\Scripts\python.exe" -ArgumentList @('-B','-u','markweave_argos.py','.') -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput "$root\light.log" -RedirectStandardError "$root\light-error.log" -PassThru
 Write-Output "Offline model PID $($instance.Id)"
}
for ($i = 0; $i -lt 12; $i++) {
 try { $check=Invoke-RestMethod 'http://127.0.0.1:8891/health' -TimeoutSec 2 -MaximumRedirection 0
 if($check.model -ne "mw-argos-en-zh-v3") { throw "Unexpected model" }
 Write-Output $check.model
 exit 0
 }catch{ Start-Sleep -Seconds 1 }
}
Get-Content -LiteralPath "$root\light-error.log" -Tail 5
exit 1