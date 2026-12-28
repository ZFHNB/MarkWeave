$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$env:TMP = "$root\tmp"
$env:TEMP = $env:TMP
$env:UV_CACHE_DIR = "$root\uv-cache"
$env:PIP_CACHE_DIR = "$root\pip-cache"
$env:UV_PYTHON_INSTALL_DIR = "$root\py-install"
$env:USERPROFILE = "$root\home"
$env:HOME = $env:USERPROFILE
$env:HF_HOME = "$root\home\huggingface"
$env:LOCALAPPDATA = "$root\home\local"
$env:APPDATA = "$root\home\roaming"
$env:PYTHONUTF8 = '1'
$env:PYTHONNOUSERSITE = '1'
$env:ZOTERO_HY_THREADS = '5'
$env:ZOTERO_HY_OFFICIAL_ONLY = '1'
$env:PATH = "$root\tools\bin;$root\runtime\Scripts;$env:PATH"
$env:UV_HTTP_TIMEOUT='45'
$env:UV_HTTP_RETRIES='2'
$env:UV_NATIVE_TLS='true'
Set-Location -LiteralPath $root

$env:ZOTERO_HY_DEVICE = 'cpu'
$env:PYTHONUNBUFFERED='1'
$env:HF_HUB_DISABLE_TELEMETRY='1'
$env:GRADIO_ANALYTICS_ENABLED='False'
$env:UV_LINK_MODE='copy'
$env:VIRTUAL_ENV="$root\runtime"
$env:Path = "$root\runtime\Scripts;$env:Path"
$env:OMP_NUM_THREADS='3'
$env:OPENBLAS_NUM_THREADS='1'
$env:MKL_NUM_THREADS='1'
function Test-MarkWeavePdfService {
  try {
    $info = Invoke-RestMethod -Uri 'http://127.0.0.1:8890/health' -MaximumRedirection 0 -TimeoutSec 3
    return ($info.status -eq 'ok' -and $info.version -eq '4.3.6' -and ($info.chatProviders -contains 'hymt-local') -and ($info.engines -contains 'pdf2zh_next'))
  } catch { return $false }
}
if (Test-MarkWeavePdfService) { Write-Output "PDF2zh is ready on 127.0.0.1:8890"; exit 0 }
if (Get-NetTCPConnection -State Listen -LocalPort 8890 -ErrorAction SilentlyContinue) { throw "Port 8890 is busy" }
$instance = Start-Process -FilePath "$root\runtime\Scripts\python.exe" -ArgumentList @('-u','server.py','--host','127.0.0.1','--port','8890','--enable_venv','false','--update-mode','off','--check_update','false','--enable_mirror','false') -WorkingDirectory "$root\server" -WindowStyle Hidden -RedirectStandardOutput "$root\startup.log" -RedirectStandardError "$root\startup-error.log" -PassThru
Write-Output "Local Server PID $($instance.Id)"
for ($i=0; $i -lt 40; $i++) {
 if ($instance.HasExited) {Get-Content -LiteralPath "$root\startup-error.log" -Tail 14; Get-Content -LiteralPath "$root\startup.log" -Tail 9;exit 3}
 if (Test-MarkWeavePdfService) { Write-Output "PDF2zh is ready on 127.0.0.1:8890"; exit 0 }
 Start-Sleep -Seconds 2
}
throw "PDF2zh did not start. See startup.log and startup-error.log."
