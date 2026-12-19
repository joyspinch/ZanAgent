#requires -Version 7.3
# Default: static checks only. For two trusted Windows development builds with
# identical assets: pwsh -File tests/editor.assets.ps1 -RunDesktop -OldDir <folder>
param([switch]$RunDesktop, [string]$OldDir, [string]$NewDir = "$PSScriptRoot\..\bin")
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

# Keep one reference buffer. Avoid per-byte PowerShell pipelines and slice copies.
Add-Type -TypeDefinition @"
using System;
public static class AssetFixture {
    public static bool Contains(byte[] image, byte[] pack) => image.AsSpan().IndexOf(pack) >= 0;
    public static void Decode(byte[] pack) {
        for (int i = 0; i < pack.Length; ++i) pack[i] ^= 0xA5;
    }
    public static bool Equal(byte[] pack, int start, int size, byte[] body) =>
        pack.AsSpan(start, size).SequenceEqual(body);
}
"@

function Get-AssetRows([int]$Size) {
    $source = [IO.File]::ReadAllText("$PSScriptRoot/../src/WebAssets.zan")
    $pattern = '\.Add\("([^"]+)",\s*new WebAssetEntry\("([^"]+)",\s*"([^"]+)",\s*(\d+),\s*(\d+)\)\);'
    $items = [regex]::Matches($source, $pattern)
    if (!$items.Count -or $items.Count -ne [regex]::Matches($source, 'new\s+WebAssetEntry\s*\(').Count) {
        throw 'Incomplete asset index'
    }
    $seen = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    $cursor = 0
    foreach ($item in $items) {
        $g = $item.Groups
        $path = $g[1].Value
        $length = [int]$g[5].Value
        if ($path -cne $g[2].Value -or !$seen.Add($path) -or !$path.StartsWith('/') -or
            [int]$g[4].Value -ne $cursor -or $length -le 0) { throw "Invalid index at $path" }
        [pscustomobject]@{ Path=$path; Mime=$g[3].Value; Offset=$cursor; Length=$length }
        $cursor += $length
    }
    if ($cursor -ne $Size -or !$seen.Contains('/app.js') -or !$seen.Contains('/assets/zan.svg')) {
        throw 'Pack size or collision fixtures do not match index'
    }
}

function Get-EmbeddedServer([Diagnostics.Process]$App) {
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $embedded = $false
    while (!$App.HasExited -and $clock.ElapsedMilliseconds -lt 30000) {
        $line = $App.StandardOutput.ReadLineAsync()
        if (!$line.Wait([Math]::Max(1, [int](30000 - $clock.ElapsedMilliseconds))) -or $null -eq $line.Result) { break }
        if ($line.Result.Contains('no disk webRoot found, serving embedded assets')) { $embedded = $true }
        if ($embedded -and $line.Result -cmatch 'dev server: (http://127\.0\.0\.1:\d+/[a-f0-9]{32}/)index\.html$') {
            $null = $App.StandardOutput.ReadToEndAsync()
            return $Matches[1]
        }
    }
    throw 'Embedded development server unavailable'
}

function Assert-Responses([object[]]$Batch) {
    # Launch the whole group before awaiting any response. Never log a session URL.
    $pending = foreach ($row in $Batch) { $client.GetAsync($row.Path.Substring(1)) }
    for ($i = 0; $i -lt $Batch.Count; $i++) {
        $row = $Batch[$i]
        $response = $null
        try {
            try {
                $response = @($pending)[$i].GetAwaiter().GetResult()
                $body = $response.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult()
            } catch { throw "HTTP request failed for $($row.Path)" }
            $status = [int]$response.StatusCode
            if (!$row.Mime) {
                if ($status -ne 404) { throw "Expected 404, got $status" }
                continue
            }
            if ($status -ne 200) { throw "HTTP $status for $($row.Path)" }
            if ([string]$response.Content.Headers.ContentType -cne $row.Mime) { throw "Wrong MIME for $($row.Path)" }
            if (![AssetFixture]::Equal($pack, $row.Offset, $row.Length, $body)) { throw "Wrong bytes for $($row.Path)" }
        } finally { if ($response) { $response.Dispose() } }
    }
}

function Test-DesktopAssets([string]$Label, [string]$Folder) {
    $dir = "$root/$Label"
    $work = "$dir/project"
    $isolated = @{ HOME="$dir/user"; USERPROFILE="$dir/user"; APPDATA="$dir/roaming"; LOCALAPPDATA="$dir/local"
        WEBVIEW2_USER_DATA_FOLDER="$dir/webview"; TMP="$dir/temp"; TEMP="$dir/temp" }
    foreach ($path in @("$dir/bin", "$work/src", "$work/assets") + @($isolated.Values)) {
        $null = [IO.Directory]::CreateDirectory($path)
    }
    # Deliberately omit the valid loose pack so a fallback cannot hide a bad read.
    foreach ($name in 'ZanAgent.exe','WebView2Loader.dll') { [IO.File]::Copy("$Folder/$name", "$dir/bin/$name") }
    $exe = [IO.Path]::GetFullPath("$dir/bin/ZanAgent.exe")
    $hash = (Get-FileHash -LiteralPath $exe).Hash
    if ($hash -cne $builds[$Label]) { throw "Changed $Label executable" }
    [IO.File]::WriteAllText("$work/zan.proj", "name = Example`ntype = console`nentry = src/App.zan`ncapabilities = []`n")
    [IO.File]::WriteAllText("$work/src/App.zan", 'class App { public static void Main() {} }')
    foreach ($name in 'web_assets.bin','src/web_assets.bin','app.js','assets/zan.svg','assets/unknown-test.bin') {
        [IO.File]::WriteAllText("$work/$name", "project file $name")
    }
    $info = [Diagnostics.ProcessStartInfo]::new($exe)
    $info.WorkingDirectory = [IO.Path]::GetFullPath($work)
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.WindowStyle = 'Hidden'
    $info.RedirectStandardOutput = $info.RedirectStandardError = $true
    foreach ($key in @($info.Environment.Keys)) {
        if ($key -match '^(ZAN|LLM_|WEBVIEW2_|GDB_PATH|LLDB_MI_PATH|OPENAI_|ANTHROPIC_)') { $null = $info.Environment.Remove($key) }
    }
    $info.Environment['PATH'] = "$env:SystemRoot\System32"
    $info.Environment['ZAN_HOME'] = [IO.Path]::GetFullPath("$PSScriptRoot/../bin/sdk")
    foreach ($key in $isolated.Keys) { $info.Environment[$key] = [IO.Path]::GetFullPath($isolated[$key]) }
    $app = [Diagnostics.Process]::Start($info)
    try {
        $null = $app.StandardError.ReadToEndAsync()
        $handler = [Net.Http.HttpClientHandler]::new()
        $handler.UseProxy = $handler.AllowAutoRedirect = $false
        $client = [Net.Http.HttpClient]::new($handler)
        try {
            $client.Timeout = [TimeSpan]::FromSeconds(15)
            $client.BaseAddress = Get-EmbeddedServer $app
            $content = [Net.Http.StringContent]::new('{"method":"wb_workspace_info","params":{}}', [Text.Encoding]::UTF8, 'application/json')
            try {
                $reply = $client.PostAsync('api/rpc', $content).GetAwaiter().GetResult()
                try { $workspace = $reply.Content.ReadAsStringAsync().GetAwaiter().GetResult() | ConvertFrom-Json }
                finally { $reply.Dispose() }
            } catch { throw 'Workspace request failed' } finally { $content.Dispose() }
            if (!$workspace.ok -or !$workspace.hasZanProj -or [IO.Path]::GetFullPath($workspace.rootPath) -ne $info.WorkingDirectory) {
                throw 'Wrong project for collision test'
            }
            foreach ($row in $rows) { Assert-Responses $row }
            for ($i = 0; $i -lt $rows.Count; $i += 3) {
                Assert-Responses $rows[$i..([Math]::Min($i + 2, $rows.Count - 1))]
            }
            $same = $rows | Where-Object Path -CEQ '/app.js'
            Assert-Responses @($same, $same, $same)
            Assert-Responses @([pscustomobject]@{ Path='/assets/unknown-test.bin'; Mime='' })
        } finally { $client.Dispose() }
        $app.Refresh()
        if (!$app.CloseMainWindow() -or !$app.WaitForExit(15000) -or $app.ExitCode -ne 0) { throw "Normal close failed for $Label" }
        Write-Output "PASS $Label $($hash.Substring(0,16)) all $($rows.Count) serial + grouped (max 3), 3 concurrent app.js, bytes, MIME, project collisions, 404, normal exit"
    } finally {
        try { if (!$app.HasExited) { $app.Kill($true); $null = $app.WaitForExit(10000) } }
        finally { $app.Dispose() }
    }
}

if ($RunDesktop -and (!$IsWindows -or !$OldDir)) { throw 'Desktop comparison requires Windows and -OldDir' }
$folders = [ordered]@{}
if ($OldDir) { $folders.old = (Resolve-Path -LiteralPath $OldDir).Path }
$folders.new = (Resolve-Path -LiteralPath $NewDir).Path
$pack = [IO.File]::ReadAllBytes("$($folders.new)/web_assets.bin")
$digest = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($pack))
$rows = @(Get-AssetRows $pack.Length)
$builds = @{}
foreach ($label in $folders.Keys) {
    $folder = $folders[$label]
    $builds[$label] = (Get-FileHash -LiteralPath "$folder/ZanAgent.exe").Hash
    if ((Get-FileHash -LiteralPath "$folder/web_assets.bin").Hash -cne $digest -or
        ![AssetFixture]::Contains([IO.File]::ReadAllBytes("$folder/ZanAgent.exe"), $pack)) { throw "Pack mismatch for $label" }
    Write-Output "PASS static $label $($builds[$label].Substring(0,16)) pack $($digest.Substring(0,16)) $($rows.Count) entries $($pack.Length) bytes"
}
if ($OldDir -and $builds.old -eq $builds.new) { throw 'Expected different executables' }
if (!$RunDesktop) { return }
[AssetFixture]::Decode($pack)
$root = [IO.Directory]::CreateTempSubdirectory('zan-assets-check-').FullName
try {
    foreach ($label in $folders.Keys) { Test-DesktopAssets $label $folders[$label] }
} finally {
    $item = Get-Item -LiteralPath $root
    if ($item.FullName -ne $root -or $item.Parent.FullName -ne [IO.DirectoryInfo]::new([IO.Path]::GetTempPath()).FullName.TrimEnd('\') -or
        !$item.Name.StartsWith('zan-assets-check-') -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Unsafe cleanup path' }
    for ($attempt = 0; ; $attempt++) {
        try { Remove-Item -LiteralPath $root -Recurse -Force; break }
        catch { if ($attempt -ge 20) { throw }; Start-Sleep -Milliseconds 250 }
    }
}
