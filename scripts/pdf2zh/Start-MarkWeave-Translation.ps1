param([switch]$CheckOnly)
$ErrorActionPreference = 'Stop'
$app = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\MarkWeave')).Path
$package = Get-Content -LiteralPath "$app\package.json" -Raw -Encoding UTF8 | ConvertFrom-Json
$version = $package.version
if ($version -notmatch '^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$') { throw 'Invalid MarkWeave version' }
$release = "$app\released\v$version\MarkWeave-$version-win-x64"
$exe = "$release\MarkWeave.exe"
$launch = @{ FilePath = $exe; WorkingDirectory = $release }
if (-not ((Test-Path -LiteralPath $exe -PathType Leaf) -and
           (Test-Path -LiteralPath "$release\resources\app.asar" -PathType Leaf))) {
    $exe = "$app\node_modules\electron\dist\electron.exe"
    if (-not ((Test-Path -LiteralPath $exe -PathType Leaf) -and
               (Test-Path -LiteralPath "$app\dist\index.html" -PathType Leaf))) {
        throw 'No packaged app or local desktop build found.'
    }
    $launch = @{ FilePath = $exe; WorkingDirectory = $app; ArgumentList = ('"' + $app + '"') }
}
# Keep the model launcher's private home and cache settings out of the editor.
powershell.exe -NoLogo -NoProfile -File "$PSScriptRoot\Start-MarkWeave-PDF.ps1"
if ($LASTEXITCODE -ne 0) { throw 'Could not start the local PDF2zh server.' }
if (Test-Path -LiteralPath "$PSScriptRoot\light\Scripts\python.exe" -PathType Leaf) {
    powershell.exe -NoLogo -NoProfile -File "$PSScriptRoot\Start-MarkWeave-Argos.ps1"
    if ($LASTEXITCODE -ne 0) { Write-Warning 'Optional lightweight mode unavailable.' }
}
if ($CheckOnly) { Write-Output $launch.FilePath; exit 0 }
$env:MARKWEAVE_DEV_URL = $null
$env:ELECTRON_RUN_AS_NODE = $null
Start-Process @launch
