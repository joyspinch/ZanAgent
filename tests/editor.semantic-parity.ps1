# PowerShell 7.4+, Playwright (NODE_PATH) and Chromium (CHROME_PATH).
# Run from the repository root. The selected EXE must have its own matching pack and loader.
# -Scenario generic-stdio uses only Node, the existing Playwright dependency and the bundled language server.
# -OfflineWebViewPolicy requires a trusted offline-v1 development build and local Chrome.
# Run one desktop fixture at a time. The reject port is unrelated to the host's random RPC port.
[CmdletBinding()]
param(
    [string]$Executable = 'bin/ZanAgent.exe',
    [string]$Evidence = $(if ($env:SHOT_DIR) { $env:SHOT_DIR } else { $env:TEMP }),
    [ValidateSet('both','qualified','hot','mixed-overload','generic-overload','generic-rename','generic-highlight','generic-guard','generic-stdio','partial','partial-close','partial-discard','partial-target','actions','target-switch','lsp-stall','library-scope')][string]$Scenario = 'both',
    [switch]$UseWebSource,
    [switch]$CompilerOnly,
    [switch]$KeepOnFailure,
    [switch]$OfflineWebViewPolicy
)
$ErrorActionPreference = 'Stop'
if (!$IsWindows -or $PSVersionTable.PSVersion -lt [version]'7.4') { throw 'Requires Windows PowerShell Core 7.4+' }
$stdio = $Scenario -eq 'generic-stdio'
if ($OfflineWebViewPolicy) {
    if ($stdio -or $CompilerOnly) { throw '-OfflineWebViewPolicy requires a desktop scenario' }
    if ($env:NODE_OPTIONS -or $env:NODE_USE_ENV_PROXY -eq '1') { throw 'Use an offline test shell without Node overrides' }
    . "$PSScriptRoot/editor.webview-policy.ps1"
    if ($env:CHROME_PATH -notmatch '^[A-Z]:[\\/]') { throw 'Set CHROME_PATH to the local browser executable' }
    $nodeExe = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
    $preload = "$PSScriptRoot/editor.offline-browser.cjs"
    foreach ($path in @([IO.Path]::GetTempPath(),$Executable,"$PSScriptRoot/../bin/sdk",$nodeExe,$preload,$env:CHROME_PATH) + @($env:NODE_PATH -split ';')) {
        if ($path) { Assert-OfflineLocalPath $path }
    }
    if ($UseWebSource) { Assert-OfflineLocalPath "$PSScriptRoot/../web" }
    $parent = [IO.DirectoryInfo]::new([IO.Path]::GetFullPath($Evidence,$PWD.Path))
    Assert-OfflineLocalPath $parent.Root.FullName
    while ($parent -and !$parent.Exists) { $parent = $parent.Parent }
    Assert-OfflineLocalPath $parent.FullName
}
if ($stdio) {
    if ($UseWebSource -or $CompilerOnly -or $PSBoundParameters.ContainsKey('Executable')) {
        throw 'generic-stdio does not use the desktop, web assets or compiler'
    }
} else {
    $exe = (Resolve-Path -LiteralPath $Executable).Path
    $bin = Split-Path -Parent $exe
    if ($OfflineWebViewPolicy) {
        foreach ($name in 'web_assets.bin','WebView2Loader.dll') { Assert-OfflineLocalPath "$bin/$name" }
    }
}
$sdk = (Resolve-Path -LiteralPath "$PSScriptRoot/../bin/sdk").Path
$web = if ($UseWebSource) { (Resolve-Path -LiteralPath "$PSScriptRoot/../web").Path } else { '' }
$mode = if ($stdio) { 'stdio' } elseif ($UseWebSource) { 'source' } else { 'packaged' }
$stall = $Scenario -eq 'lsp-stall'
if ($stall -and $CompilerOnly) { throw 'lsp-stall requires a live desktop' }
$runner = if ($Scenario -eq 'actions') { "$PSScriptRoot/editor.partial-actions.cjs" }
          elseif ($Scenario -eq 'target-switch') { "$PSScriptRoot/editor.target-switch.cjs" }
          elseif ($stall) { "$PSScriptRoot/editor.lsp-stall.cjs" }
          else { "$PSScriptRoot/editor.semantic-parity.cjs" }
$output = (New-Item -ItemType Directory -Path (Join-Path $Evidence "semantic-parity-$mode-$([guid]::NewGuid().ToString('N'))")).FullName
Write-Output "Semantic parity evidence $output"
$temp = (Get-Item -LiteralPath ([IO.Path]::GetTempPath())).FullName.TrimEnd('\')
function Get-OfflineSemanticArguments([ValidateSet('prepare','desktop','verify')][string]$Phase) {
    # Keep the first five runner arguments unchanged. The preload owns a separate
    # Chromium profile, with its own required zan-project-check-* identity.
    $arguments = @("`"$runner`"","--$Phase","`"$dir`"","`"$log`"",$case,$mode)
    if ($Phase -eq 'desktop') {
        return @('--require',"`"$preload`"") + $arguments + "`"$browserDir`""
    }
    return $arguments
}
function Start-OfflineSemanticNode([string]$Phase) {
    $arguments = Get-OfflineSemanticArguments $Phase
    $label = if ($Phase -eq 'desktop') { 'driver' } else { $Phase }
    $process = Start-Process -FilePath $nodeExe -ArgumentList $arguments -Environment $nodeEnv -PassThru `
        -WindowStyle Hidden -RedirectStandardOutput "$log/$label.log" -RedirectStandardError "$log/$label.err"
    if ($stall -and $Phase -eq 'desktop') { return $process }
    try {
        $process.WaitForExit()
        foreach ($file in "$log/$label.log","$log/$label.err") {
            if ((Get-Item -LiteralPath $file).Length) { Write-Host ([IO.File]::ReadAllText($file)) }
        }
        return $process.ExitCode
    } finally { $process.Dispose() }
}
$summary = @()
# Keep the original default pair. The partial control and split declaration
# each need a clean workspace, document versions and language server.
$cases = switch ($Scenario) {
    'both' { 'qualified'; 'hot' }
    'library-scope' { 'library-package'; 'library-root' }
    'partial' { 'partial-single'; 'partial' }
    'partial-target' { 'partial-target-domain'; 'partial-target-src-tests'; 'partial-target' }
    'lsp-stall' { '01-A'; '02-B'; '03-B'; '04-A' }
    default { $Scenario.ToLowerInvariant() }
}
foreach ($case in $cases) {
    $log = (New-Item -ItemType Directory -Path "$output/$case").FullName
    $id = [guid]::NewGuid().ToString('N')
    $dir = (New-Item -ItemType Directory -Path (Join-Path $temp "zan-semantic-$id")).FullName
    $app = $null
    $proxyGuard = $offlineCatalog = $offlineImage = $browserDir = $null
    $record = [ordered]@{scenario=$case; fixture=$dir; assets=$mode; compilerOnly=[bool]$CompilerOnly; errors=@(); removed=$false}
    try {
        foreach ($sub in 'bin','src','.test/profile','.test/appdata','.test/localdata','.test/webview','.test/temp','.test/rt_cache') {
            if ($case -eq 'library-root' -and $sub -eq 'src') { continue }
            New-Item -ItemType Directory -Path "$dir/$sub" | Out-Null
        }
        [IO.File]::WriteAllText("$dir/.test/owner",$id)
        if ($stdio) {
            node $runner --stdio $dir $log $case $mode
            $record.driverExit = $LASTEXITCODE
            if ($record.driverExit) { throw "Direct LSP parity failed. See $log/report.json" }
            continue
        }
        Copy-Item -LiteralPath $exe -Destination "$dir/bin/ZanAgent.exe"
        Copy-Item -LiteralPath "$bin/web_assets.bin","$bin/WebView2Loader.dll" -Destination "$dir/bin"
        if (!$CompilerOnly) {
            $isolated = @{
                HOME="$dir/.test/profile"; USERPROFILE="$dir/.test/profile"; APPDATA="$dir/.test/appdata"
                LOCALAPPDATA="$dir/.test/localdata"; WEBVIEW2_USER_DATA_FOLDER="$dir/.test/webview"
                TMP="$dir/.test/temp"; TEMP="$dir/.test/temp"; LLM_API_KEY=''; LLM_BASE_URL=''
                ZAN_WEBROOT=$web; ZAN_AGENT_EXTERNAL_SDK='1'; ZAN_HOME=$sdk; ZAN_SDK_PATH=$sdk
                ZAN_TOOLCHAIN_DIR="$sdk/toolchain"; ZAN_STDLIB_DIR="$sdk/stdlib"; ZAN_PACKAGES_PATH="$sdk/packages"
                ZANC_PATH="$sdk/toolchain/zanc.exe"; ZAN_LSP_PATH="$sdk/toolchain/zan-lsp.exe"
                ZAN_BUILD_CACHE='0'; ZAN_RUNTIME_CACHE_DIR="$dir/.test/rt_cache"
            }
        }
        if ($OfflineWebViewPolicy) {
            $offlineImage = [IO.File]::OpenRead("$dir/bin/ZanAgent.exe")
            $image = [Text.Encoding]::Latin1.GetString([IO.File]::ReadAllBytes($offlineImage.Name))
            Assert-OfflineWebViewPolicy $image
            $pack = [Text.Encoding]::Latin1.GetString([IO.File]::ReadAllBytes("$dir/bin/web_assets.bin"))
            if (!$image.Contains('ZAN_PACKAGE_CENTER_FILE') -or !$pack.Length -or !$image.Contains($pack,[StringComparison]::Ordinal)) {
                throw 'Expected local package support and matching embedded web assets'
            }
            $image = $pack = $null
            $proxyGuard = New-OfflineWebViewProxyGuard
            $offlineCatalog = Open-OfflineWebViewCatalog "$dir/.test"
            Set-OfflineWebViewEnvironment $isolated $offlineCatalog
            $version = Start-Process -FilePath $offlineImage.Name -ArgumentList '--version' -WindowStyle Hidden -PassThru `
                -WorkingDirectory $dir -Environment $isolated -RedirectStandardOutput "$log/version.log" -RedirectStandardError "$log/version.err"
            try {
                if (!$version.WaitForExit(10000)) { $version.Kill(); $version.WaitForExit(); throw 'Offline version check timed out' }
                if ($version.ExitCode -ne 0 -or [IO.File]::ReadAllText("$log/version.log").Trim() -cnotmatch '^ZanAgent \d+\.\d+\.\d+ windows-x64 development$') {
                    throw 'Expected a Windows development build'
                }
            } finally { $version.Dispose() }
            $record.offlinePolicyRequested = 'offline-v1'
            $record.exeSHA256 = (Get-FileHash -LiteralPath $offlineImage.Name).Hash
            Write-Output "WebView offline-v1 requested, EXE=$($record.exeSHA256), read-only empty catalog, proxy guard held. Runtime enforcement is not verified."
            $browserDir = (New-Item -ItemType Directory -Path (Join-Path $temp "zan-project-check-$id")).FullName
            [IO.File]::WriteAllText("$browserDir/owner",$id)
            $record.browserFixture = $browserDir
            $record.browserRemoved = $false
            $nodeEnv = $isolated.Clone()
            # Runner validates os.tmpdir() against the fixture parent. Compilers
            # set their own TEMP under .test. target-switch also spawns pwsh.
            $nodeEnv.TMP = $nodeEnv.TEMP = $temp
            $nodeEnv.PATH = "$PSHOME;$env:SystemRoot\System32"
            $nodeEnv.NODE_PATH = $env:NODE_PATH
            $nodeEnv.CHROME_PATH = $env:CHROME_PATH
            $prepareExit = Start-OfflineSemanticNode prepare
        } else {
            node $runner --prepare $dir $log $case $mode
            $prepareExit = $LASTEXITCODE
        }
        if ($prepareExit) { throw "Compiler controls failed. See $log/compiler.json" }
        if (!$CompilerOnly) {
            if ($case -eq 'target-switch' -or $stall) {
                # Observe didSave and target ownership on the real stdio stream.
                $tap = Join-Path $dir 'bin/LspTap.exe'
                $csc = "$env:SystemRoot/Microsoft.NET/Framework64/v4.0.30319/csc.exe"
                $observer = (Resolve-Path -LiteralPath "$PSScriptRoot/editor.lsp-tap.cs").Path
                & $csc /nologo /noconfig /reference:System.dll /target:exe "/out:$tap" $observer
                if ($LASTEXITCODE) { throw 'Cannot build the isolated LSP observer' }
                $isolated.TEST_REAL_ZAN_LSP = $isolated.ZAN_LSP_PATH
                $isolated.TEST_LSP_REFERENCE_PROBE = '0'
                $isolated.ZAN_LSP_PATH = $tap
                $isolated.TEST_LSP_SYMBOL_ARM = if ($stall) { $case.Substring(3) } else { '' }
                if ($stall -and !('WindowSampler' -as [type])) { Add-Type -Path "$PSScriptRoot/WindowSampler.cs" }
            }
            $app = Start-Process -FilePath "$dir/bin/ZanAgent.exe" -WorkingDirectory $dir -WindowStyle Hidden -Environment $isolated -PassThru -RedirectStandardOutput "$dir/out.log" -RedirectStandardError "$dir/err.log"
            $record.hostPID = $app.Id
            if ($stall) {
                # Sample the same three-second interaction interval in both arms.
                # The tap has its own deadline even if Node or the page stops responding.
                if ($OfflineWebViewPolicy) { $driver = Start-OfflineSemanticNode desktop }
                else {
                    $arguments = @("`"$runner`"",'--desktop',"`"$dir`"","`"$log`"",$case,$mode)
                    $driver = Start-Process -FilePath (Get-Command node.exe).Source -ArgumentList $arguments -PassThru `
                        -WindowStyle Hidden -RedirectStandardOutput "$log/driver.log" -RedirectStandardError "$log/driver.err"
                }
                $sampler = $null
                $watch = [Diagnostics.Stopwatch]::StartNew()
                try {
                    while (!$driver.WaitForExit(15)) {
                        if (!$sampler -and [IO.File]::Exists("$dir/bin/symbol-ready.json")) {
                            $sampler = [WindowSampler]::new($app.Id)
                        }
                        if ($sampler -and [IO.File]::Exists("$dir/bin/symbol-release")) { break }
                        if ($watch.ElapsedMilliseconds -gt 100000) { break }
                    }
                } finally {
                    if ($sampler) { $sampler.Dispose(); $record.window = $sampler }
                }
                if (!$driver.WaitForExit([int][Math]::Max(0L,100000L-$watch.ElapsedMilliseconds))) {
                    $driver.Kill($true)
                    $driver.WaitForExit()
                    throw 'Stall driver exceeded 100 seconds'
                }
                $record.driverExit = $driver.ExitCode
                if (!$sampler -or $sampler.Samples -lt 10 -or $sampler.LongestRun -ge 2) {
                    $record.errors += 'Insufficient or stalled WM_NULL samples'
                }
                if ($driver.ExitCode) { throw "Desktop stall failed. See $log/report.json and driver.err" }
            } else {
                if ($OfflineWebViewPolicy) { $desktopExit = Start-OfflineSemanticNode desktop }
                else {
                    node $runner --desktop $dir $log $case $mode
                    $desktopExit = $LASTEXITCODE
                }
                if ($desktopExit) { throw "Desktop parity failed. See $log/report.json" }
            }
            if ($app.HasExited) { throw 'Unexpected desktop exit' }
        }
    } catch {
        $record.errors += $_.Exception.Message
    } finally {
        try {
            if ($app) {
                if (!$app.HasExited) {
                    $null = $app.CloseMainWindow()
                    if (!$app.WaitForExit(10000)) {
                        $record.errors += 'Host did not close normally'
                        $app.Kill($true)
                        $app.WaitForExit()
                    }
                }
                $record.hostExit = $app.ExitCode
                if ($app.ExitCode) { $record.errors += "Host exit $($app.ExitCode)" }
                Copy-Item -LiteralPath "$dir/err.log" -Destination $log
                if ($OfflineWebViewPolicy) { $verifyExit = Start-OfflineSemanticNode verify }
                else {
                    node $runner --verify $dir $log $case $mode
                    $verifyExit = $LASTEXITCODE
                }
                if ($verifyExit) {
                    $record.errors += $(if ($case -eq 'target-switch' -or $stall) { 'Post-exit byte or LSP stream verification failed' }
                                        elseif ($case -in 'mixed-overload','generic-overload','generic-rename') {
                                            'Post-exit file or F2 buffer verification failed. See after.json and driver output'
                                        }
                                        else { 'Post-exit byte verification failed' })
                }
            }
        } catch { $record.errors += $_.Exception.Message }
        finally {
            if ($offlineCatalog) { $offlineCatalog.Dispose() }
            if ($offlineImage) { $offlineImage.Dispose() }
            if ($proxyGuard) { $proxyGuard.Dispose() }
        }
        if (!$record.errors.Count -or !$KeepOnFailure) {
            foreach ($itemPath in $browserDir,$dir) {
                if (!$itemPath) { continue }
                try {
                    $target = Get-Item -LiteralPath $itemPath
                    $name,$owner,$flag = if ($itemPath -eq $dir) { "zan-semantic-$id",'.test/owner','removed' }
                                         else { "zan-project-check-$id",'owner','browserRemoved' }
                    if ($OfflineWebViewPolicy) { Assert-OfflineLocalPath "$itemPath/$owner" }
                    if ($target.Parent.FullName -ne $temp -or $target.Name -cne $name -or
                        ($target.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
                        [IO.File]::ReadAllText("$itemPath/$owner") -cne $id) { throw 'Unexpected fixture path or owner' }
                    for ($attempt=0; $attempt -lt 10; $attempt++) {
                        try {
                            Remove-Item -LiteralPath $target.FullName -Recurse -Force -ErrorAction Stop
                            $record[$flag] = $true
                            break
                        } catch {
                            if ($attempt -eq 9) { throw }
                            Start-Sleep -Milliseconds 300
                        }
                    }
                } catch { $record.errors += $_.Exception.Message }
            }
        }
        $summary += $record
        ConvertTo-Json -InputObject $summary -Depth 6 | Set-Content -LiteralPath "$output/summary.json" -Encoding utf8
        if ($record.errors.Count) { Write-Warning "$case $($record.errors -join ' / ')" }
    }
}
if ($summary | Where-Object { $_.errors.Count }) { exit 1 }
