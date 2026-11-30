param(
    [Parameter(Mandatory)][string]$Executable,
    [string]$Tag,
    [string]$Notes,
    [switch]$Latest,
    [switch]$Prerelease
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$repo = 'cr7cccc/graphmind-ai'
$api = "https://api.github.com/repos/$repo"
$file = Get-Item -LiteralPath $Executable
if ($file.Name -notmatch '^GraphMind-AI-v(\d+\.\d+\.\d+)-win-x64\.exe$') { throw 'Unexpected release filename.' }
$version = $Matches[1]
if ($file.VersionInfo.FileVersion -ne "$version.0" -and $version -ne '1.0.0') { throw 'EXE version does not match the filename.' }
$token = $env:GH_TOKEN
if (!$token) {
    $env:GIT_TERMINAL_PROMPT = '0'
    $env:GCM_INTERACTIVE = 'Never'
    $credential = ("protocol=https`nhost=github.com`n`n" | git credential fill)
    $token = ($credential | Where-Object { $_ -match '^password=' } | Select-Object -First 1) -replace '^password=',''
}
if (!$token) { throw 'GitHub credentials are unavailable.' }
$headers = @{ Authorization="Bearer $token"; Accept='application/vnd.github+json' }

if (!$Tag) {
    $project = Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json
    if ($project.version -ne $version) { throw 'EXE version does not match package.json.' }
    if ((git -C $root branch --show-current) -ne 'main' -or (git -C $root status --porcelain)) {
        throw 'Commit release changes on a clean main branch first.'
    }
    if ((git -C $root remote get-url origin) -ne "https://github.com/$repo.git") { throw 'Unexpected Git remote.' }
    $Tag = "v$version"
    $head = git -C $root rev-parse HEAD
    $ref = git -C $root tag --list $Tag
    if (!$ref) {
        git -C $root tag -a $Tag -m "GraphMind AI $Tag"
        if ($LASTEXITCODE) { throw 'Cannot create tag.' }
    } elseif ((git -C $root rev-list -n 1 $Tag) -ne $head) { throw 'Existing tag points to a different source revision.' }
    git -C $root push --atomic origin main "refs/tags/$Tag"
    if ($LASTEXITCODE) { throw 'Git push failed.' }
}

$body = if ($Notes) { Get-Content -LiteralPath $Notes -Raw } else {
    $changelog = Get-Content -LiteralPath (Join-Path $root 'CHANGELOG.md') -Raw
    $entry = [regex]::Match($changelog, "(?ms)^## \[$([regex]::Escape($version))\][^\r\n]*\r?\n(.*?)(?=^## |\z)")
    if (!$entry.Success) { throw 'No changelog entry for the executable.' }
    $entry.Groups[1].Value.Trim()
}
$hash = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
$body = $body.Trim() + "`n`nWindows x64 EXE SHA-256: ``$hash``"
$encodedTag = [uri]::EscapeDataString($Tag)
try { $release = Invoke-RestMethod "$api/releases/tags/$encodedTag" -Headers $headers }
catch {
    if ([int]$_.Exception.Response.StatusCode -ne 404) { throw }
    $payload = @{ tag_name=$Tag; name="GraphMind AI 智绘 v$version"; body=$body; prerelease=[bool]$Prerelease; make_latest=([string][bool]$Latest).ToLowerInvariant() }
    $release = Invoke-RestMethod "$api/releases" -Headers $headers -Method Post -ContentType 'application/json' -Body ($payload | ConvertTo-Json -Compress)
}
$existing = @($release.assets | Where-Object name -eq $file.Name)
if ($existing.Count -eq 0) {
    $upload = $release.upload_url.Split('{')[0] + '?name=' + [uri]::EscapeDataString($file.Name)
    $asset = Invoke-RestMethod $upload -Headers $headers -Method Post -ContentType 'application/octet-stream' -InFile $file.FullName -TimeoutSec 600
} else { $asset = $existing[0] }
if ($asset.state -ne 'uploaded' -or $asset.size -ne $file.Length -or $asset.digest -ne "sha256:$hash") {
    throw 'Release executable digest or upload state does not match the local file.'
}
"$($release.html_url) $($asset.name) $($asset.digest)"
