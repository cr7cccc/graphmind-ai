param([Parameter(Mandatory)][string]$ElectronRuntime)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$runtime = (Resolve-Path -LiteralPath $ElectronRuntime).Path
if (!(Test-Path -LiteralPath (Join-Path $runtime 'electron.exe'))) { throw 'Expected an extracted Electron Windows x64 runtime.' }
$exeVersion = (Get-Item -LiteralPath (Join-Path $runtime 'electron.exe')).VersionInfo.ProductVersion
if ($exeVersion -notmatch '^45\.0\.0(?:\D|$)') { throw 'Expected Electron 45.0.0.' }
$version = (Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version
$releaseDir = Join-Path $root 'releases'
$tempRoot = Join-Path $root '.release-work'
$temp = Join-Path $tempRoot ([guid]::NewGuid().ToString('N'))
$stage = Join-Path $temp 'electron'
New-Item -ItemType Directory -Path $stage,$releaseDir -Force | Out-Null
try {
    Push-Location $root
    try {
        npm.cmd run build
        if ($LASTEXITCODE) { throw 'Production build failed.' }
    } finally { Pop-Location }
    $app = Join-Path $stage 'resources/app'
    New-Item -ItemType Directory -Path $app -Force | Out-Null
    Get-ChildItem -LiteralPath $runtime -Force | Where-Object Name -ne 'resources' |
        Copy-Item -Destination $stage -Recurse -Force
    $sourceResources = Join-Path $runtime 'resources'
    Get-ChildItem -LiteralPath $sourceResources -Force | Where-Object Name -ne 'app' |
        Copy-Item -Destination (Join-Path $stage 'resources') -Recurse -Force
    Copy-Item -LiteralPath (Join-Path $root 'dist') -Destination $app -Recurse
    foreach ($file in 'main.cjs','ai-preload.cjs','ai-provider.cjs') {
        Copy-Item -LiteralPath (Join-Path $root "desktop/$file") -Destination $app
    }
    @{ name='graphmind-ai'; productName='GraphMind AI'; version=$version; main='main.cjs'; private=$true } |
        ConvertTo-Json | Set-Content -LiteralPath (Join-Path $app 'package.json') -Encoding ascii
    $zip = Join-Path $temp 'desktop.zip'
    python.exe -m zipfile -c $zip @(Get-ChildItem -LiteralPath $stage -Name | ForEach-Object { Join-Path $stage $_ })
    if ($LASTEXITCODE) { throw 'Desktop archive build failed.' }
    $metadata = Join-Path $temp 'LauncherVersion.cs'
    @"
using System.Reflection;
[assembly: AssemblyVersion("$version.0")]
[assembly: AssemblyFileVersion("$version.0")]
"@ | Set-Content -LiteralPath $metadata -Encoding ascii
    $exe = Join-Path $releaseDir "GraphMind-AI-v$version-win-x64.exe"
    $csc = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    $icon = Join-Path $root 'desktop/app.ico'
    & $csc /nologo /target:winexe /platform:x64 /optimize+ /r:System.Windows.Forms.dll /r:System.IO.Compression.FileSystem.dll "/win32icon:$icon" "/resource:$zip,GraphMind.Payload" "/out:$exe" (Join-Path $root 'desktop/Launcher.cs') $metadata
    if ($LASTEXITCODE) { throw 'Launcher build failed.' }
    Get-Item -LiteralPath $exe
} finally {
    $resolved = (Resolve-Path -LiteralPath $temp).Path
    if ((Split-Path $resolved) -eq (Resolve-Path -LiteralPath $tempRoot).Path) {
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
