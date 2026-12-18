# PowerShell 7 on Windows. Run only against a trusted, locally built ZIP.
param([Parameter(Mandatory)][string]$Archive)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
if (!('WindowSampler' -as [type])) { Add-Type -Path "$PSScriptRoot/WindowSampler.cs" }
$zip = (Resolve-Path -LiteralPath $Archive).Path
$hash = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash
if ((Get-Content -LiteralPath "$zip.sha256" -Raw).Trim() -ne "$hash  $([IO.Path]::GetFileName($zip))") { throw 'Archive checksum mismatch' }
$dir = Join-Path $env:TEMP ('zan-delivery-' + [guid]::NewGuid().ToString('N'))
$install = "$dir/Zan Agent"
$work = "$dir/Example"
$app = $sampler = $null
function Wait-DeliveryControl([string]$Id, [string]$Name = '') {
    $byId = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::AutomationIdProperty,$Id)
    $timeout = [Diagnostics.Stopwatch]::StartNew()
    while (!$app.HasExited -and $timeout.ElapsedMilliseconds -lt 8000) {
        $control = $root.FindFirst($scope,$byId)
        if ($control -and $control.Current.IsEnabled -and !$control.Current.IsOffscreen -and
            (!$Name -or $control.Current.Name -eq $Name)) { return $control }
        Start-Sleep -Milliseconds 100
    }
    throw "Control $Id $Name unavailable in delivery window, exited=$($app.HasExited)"
}
function Invoke-DeliveryButton([string]$Id) {
    $control = Wait-DeliveryControl $Id
    $pattern = $null
    if ($control.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern,[ref]$pattern)) {
        $pattern.Invoke()
    } elseif ($Id -eq 'btnEditorMore' -and $control.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern,[ref]$pattern)) {
        $pattern.Expand()
    } else {
        throw "No supported button action for $Id, patterns $($control.GetSupportedPatterns().ProgrammaticName)"
    }
}
function Start-DeliveryProcess([string]$File, [string[]]$Options, [switch]$Desktop, [int]$TimeoutMs = 120000) {
    $info = [Diagnostics.ProcessStartInfo]::new($File)
    $info.WorkingDirectory = $work
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.WindowStyle = 'Hidden'
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    foreach ($option in $Options) { $info.ArgumentList.Add($option) }
    foreach ($key in @($info.Environment.Keys)) {
        if ($key -match '^(ZAN|LLM_|WEBVIEW2_|GDB_PATH|LLDB_MI_PATH)') { $null = $info.Environment.Remove($key) }
    }
    $info.Environment['PATH'] = "$env:SystemRoot\System32"
    foreach ($key in 'HOME','USERPROFILE','LOCALAPPDATA','APPDATA','TEMP','TMP') { $info.Environment[$key] = "$dir/profile/$key" }
    $proc = [Diagnostics.Process]::Start($info)
    $stdout = $proc.StandardOutput.ReadToEndAsync()
    $stderr = $proc.StandardError.ReadToEndAsync()
    if ($Desktop) {
        $proc | Add-Member NoteProperty OutputTask $stdout
        $proc | Add-Member NoteProperty ErrorTask $stderr
        return $proc
    }
    if (!$proc.WaitForExit($TimeoutMs)) { $proc.Kill($true); $proc.WaitForExit(); throw "Timeout running $File" }
    if ($proc.ExitCode) { throw "$File exited $($proc.ExitCode) $($stderr.Result) $($stdout.Result)" }
    return $stdout.Result.Trim()
}
try {
    New-Item -ItemType Directory -Path "$work/src" -Force | Out-Null
    foreach ($key in 'HOME','USERPROFILE','LOCALAPPDATA','APPDATA','TEMP','TMP') { New-Item -ItemType Directory -Path "$dir/profile/$key" -Force | Out-Null }
    [IO.Compression.ZipFile]::ExtractToDirectory($zip,$dir)
    Rename-Item -LiteralPath "$dir/ZanAgent" -NewName 'Zan Agent'
    $manifest = Get-Content -LiteralPath "$install/build.json" -Raw | ConvertFrom-Json -AsHashtable
    foreach ($name in 'ZanAgent.exe','web_assets.bin','WebView2Loader.dll') {
        if ((Get-FileHash -LiteralPath "$install/$name").Hash -ne $manifest.sha256[$name]) { throw "Checksum mismatch $name" }
    }
    foreach ($name in 'packages','templates') {
        if (Get-ChildItem -LiteralPath "$install/$name" -Force) { throw "Unexpected files in $name" }
    }
    if ((Test-Path -LiteralPath "$install/sdk/toolchain/rt_cache") -or (Test-Path -LiteralPath "$install/.zan")) { throw 'Unexpected local state' }
    $exe = "$install/ZanAgent.exe"
    $version = Start-DeliveryProcess $exe @('--version')
    if ($version -ne "ZanAgent $($manifest.version) windows-x64 publish" -or (Test-Path "$work/.zan")) { throw "Unexpected build $version" }
    Write-Output "PASS SHA256 $hash, $version, empty extension directories"
    Set-Content -LiteralPath "$work/zan.proj" -Value @('name = Example','type = console','entry = src/App.zan','capabilities = ["File"]')
    # Deliberately omit indentation so Format must produce a real, unsaved edit.
    Set-Content -LiteralPath "$work/src/App.zan" -Value @('using System;', 'using System.IO;', 'class App {','    public static void Main() {','int amount = 3 * 12;','        Console.WriteLine(amount);','        File.WriteAllText("result.txt", amount.ToString());','    }','}')
    # A project asset with the same name must not replace the installed UI.
    Set-Content -LiteralPath "$work/web_assets.bin" -Value 'project asset'
    $tools = "$install/sdk/toolchain"
    $null = Start-DeliveryProcess "$tools/debugger/bin/gdb.exe" @('--version')
    $null = Start-DeliveryProcess "$tools/zanc.exe" @('src','--auto-stdlib','--pkg-dir',"$install/sdk/packages",'-o','example.exe')
    if ((Start-DeliveryProcess "$work/example.exe" @()) -ne '36') { throw 'Unexpected compiler result' }
    Remove-Item -LiteralPath "$work/result.txt","$work/example.exe"
    Write-Output 'PASS bundled GDB, compiler and example output 36 without host SDK'
    $app = Start-DeliveryProcess $exe @() -Desktop
    $sampler = [WindowSampler]::new($app.Id)
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $button = $null
    $scope = [System.Windows.Automation.TreeScope]::Descendants
    $all = [System.Windows.Automation.Condition]::TrueCondition
    while (!$app.HasExited -and $clock.ElapsedMilliseconds -lt 30000) {
        Start-Sleep -Milliseconds 400
        $app.Refresh()
        if ($app.MainWindowHandle -eq [IntPtr]::Zero) { continue }
        $root = [System.Windows.Automation.AutomationElement]::FromHandle($app.MainWindowHandle)
        $elements = $root.FindAll($scope,$all)
        $names = foreach ($element in $elements) { $element.Current.Name }
        if (!($names -match 'App\.zan')) { continue }
        $button = $elements | Where-Object { $_.Current.AutomationId -eq 'btnRunProject' -and $_.Current.IsEnabled } | Select-Object -First 1
        if ($button) { break }
    }
    if (!$button) { throw "Missing App.zan or Run button. UI elements $($elements.Count) $($names | Select-Object -First 65)" }
    $button.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
    $clock.Restart()
    while (!$app.HasExited -and $clock.ElapsedMilliseconds -lt 60000 -and !(Test-Path "$work/result.txt")) { Start-Sleep -Milliseconds 250 }
    if (!(Test-Path "$work/result.txt") -or (Get-Content -LiteralPath "$work/result.txt" -Raw) -ne '36') {
        $last = foreach ($element in $root.FindAll($scope,$all)) { $element.Current.Name }
        throw "Run did not produce 36. $($last | Select-Object -Last 45)"
    }
    Start-Sleep -Milliseconds 800
    $sampler.Dispose()
    Write-Output "PASS WebView2 App.zan, Run button produced 36. WM_NULL samples=$($sampler.Samples) maxMs=$($sampler.MaxReplyMs) timeouts=$($sampler.Timeouts) slow=$($sampler.SlowReplies)"
    if ($sampler.Samples -lt 10 -or $sampler.LongestRun -ge 2) { throw 'Native window stalled' }
    # Exercise the packaged WebView, without injecting JavaScript or using desktop-wide keystrokes.
    $compilerPath = (Resolve-Path -LiteralPath "$tools/zanc.exe").Path
    $pubDir = "$work/publish/windows-x64"
    $published = "$pubDir/Example.exe"
    New-Item -ItemType Directory -Path $pubDir -Force | Out-Null
    [IO.File]::WriteAllText($published,'previous version')
    Invoke-DeliveryButton 'btnEditorMore'
    Invoke-DeliveryButton 'btnPublishProject'
    Invoke-DeliveryButton 'btnPubStartNow'
    $null = Wait-DeliveryControl 'btnPubStop'
    $clock.Restart()
    $compiler = $null
    while (!$compiler -and $clock.ElapsedMilliseconds -lt 8000) {
        $compiler = Get-Process -Name zanc -ErrorAction SilentlyContinue | Where-Object Path -eq $compilerPath | Select-Object -First 1
        if (!$compiler) { Start-Sleep -Milliseconds 50 }
    }
    if (!$compiler -or $compiler.HasExited) { throw 'Publish compiler not observed' }
    Invoke-DeliveryButton 'btnPubStop'
    $null = Wait-DeliveryControl 'btnPubStartNow'
    if (!$compiler.HasExited -or [IO.File]::ReadAllText($published) -ne 'previous version' -or
        (Get-ChildItem -LiteralPath $pubDir -Filter '.zan-*' -Force)) { throw 'Publish stop lost prior program or leaked process/files' }
    Invoke-DeliveryButton 'btnPubStartNow'
    $clock.Restart()
    while (!$app.HasExited -and $clock.ElapsedMilliseconds -lt 60000 -and (Get-Item -LiteralPath $published).Length -eq 16) {
        Start-Sleep -Milliseconds 200
    }
    $null = Wait-DeliveryControl 'btnPubStartNow'
    if ((Get-Item -LiteralPath $published).Length -le 16 -or
        (Get-ChildItem -LiteralPath $pubDir -Filter '.zan-*' -Force)) { throw 'Publish retry did not replace the previous program' }
    Remove-Item -LiteralPath "$work/result.txt"
    if ((Start-DeliveryProcess $published @()) -ne '36' -or [IO.File]::ReadAllText("$work/result.txt") -ne '36') {
        throw 'Published program did not produce 36'
    }
    Invoke-DeliveryButton 'btnPubCloseFooter'
    Write-Output 'PASS packaged Publish Studio stopped the compiler, retained previous binary and published a runnable replacement producing 36'
    Invoke-DeliveryButton 'btnModeDesigner'
    $sampler = [WindowSampler]::new($app.Id)
    $previewRoots = @("$dir/profile/TEMP","$dir/profile/TMP")
    Invoke-DeliveryButton 'dsBtnRunPreview'
    $null = Wait-DeliveryControl 'dsBtnStopPreview'
    $clock.Restart()
    $compiler = $null
    while (!$compiler -and $clock.ElapsedMilliseconds -lt 8000) {
        $compiler = Get-Process -Name zanc -ErrorAction SilentlyContinue | Where-Object Path -eq $compilerPath | Select-Object -First 1
        if (!$compiler) { Start-Sleep -Milliseconds 100 }
    }
    $previewDir = Get-ChildItem -LiteralPath $previewRoots -Directory -Filter 'zan-agent-*' |
        Where-Object { Test-Path -LiteralPath "$($_.FullName)/DashboardForm.zan" }
    if (!$compiler -or !$previewDir -or $compiler.HasExited) { throw 'Packaged preview compiler not observed' }
    Invoke-DeliveryButton 'dsBtnStopPreview'
    $null = Wait-DeliveryControl 'dsBtnRunPreview'
    if (!$compiler.HasExited -or (Test-Path -LiteralPath $previewDir.FullName)) { throw 'Packaged preview compiler not cleaned up' }
    Write-Output 'PASS packaged preview stopped during compilation and released the temporary directory'
    Invoke-DeliveryButton 'dsBtnRunPreview'
    $null = Wait-DeliveryControl 'dsBtnStopPreview'
    $clock.Restart()
    $preview = $null
    while (!$app.HasExited -and $clock.ElapsedMilliseconds -lt 240000) {
        Start-Sleep -Milliseconds 500
        $preview = Get-Process -Name DashboardForm_preview -ErrorAction SilentlyContinue |
            Where-Object { $_.Path -and $_.Path.StartsWith("$dir\profile\",[StringComparison]::OrdinalIgnoreCase) -and $_.MainWindowHandle -ne [IntPtr]::Zero } |
            Select-Object -First 1
        if ($preview) { break }
        if (!(Get-ChildItem -LiteralPath $previewRoots -Directory -Filter 'zan-agent-*') -and $clock.ElapsedMilliseconds -gt 5000) { break }
    }
    if (!$preview) {
        $last = foreach ($element in $root.FindAll($scope,$all)) { $element.Current.Name }
        throw "Packaged preview did not open $($last | Select-Object -Last 35)"
    }
    $previewPath = Split-Path -Parent $preview.Path
    Invoke-DeliveryButton 'dsBtnStopPreview'
    $null = Wait-DeliveryControl 'dsBtnRunPreview'
    if (!$preview.HasExited -or (Test-Path -LiteralPath $previewPath) -or
        (Get-ChildItem -LiteralPath "$work/src" -Filter 'DashboardForm*')) { throw 'Preview leaked files or process' }
    $sampler.Dispose()
    Write-Output "PASS packaged preview retry, native dashboard window and stop. WM_NULL samples=$($sampler.Samples) maxMs=$($sampler.MaxReplyMs) timeouts=$($sampler.Timeouts) slow=$($sampler.SlowReplies)"
    if ($sampler.Samples -lt 10 -or $sampler.LongestRun -ge 2) { throw 'Native window stalled during preview' }
    Invoke-DeliveryButton 'dsBtnWrite'
    $layout = "$work/src/DashboardForm.html"
    $logic = "$work/src/DashboardForm.zan"
    $clock.Restart()
    while (!$app.HasExited -and $clock.ElapsedMilliseconds -lt 10000 -and !(Test-Path -LiteralPath $logic)) { Start-Sleep -Milliseconds 100 }
    $null = Wait-DeliveryControl 'dsBtnWrite'
    if (!(Test-Path -LiteralPath $logic) -or !(Test-Path -LiteralPath $layout) -or
        [IO.File]::ReadAllText($layout) -notmatch 'data-win-title' -or
        [IO.File]::ReadAllText($logic) -notmatch 'class DashboardForm') { throw 'Designer did not create the default form pair' }
    $layoutHash = (Get-FileHash -LiteralPath $layout).Hash
    $generated = [IO.File]::ReadAllBytes($logic)
    $edited = [IO.File]::ReadAllText($logic) + "`n// external change"
    [IO.File]::WriteAllText($logic, $edited)
    Invoke-DeliveryButton 'dsBtnWrite'
    $null = Wait-DeliveryControl 'dsBtnCloseLog'
    if ((Get-FileHash -LiteralPath $layout).Hash -ne $layoutHash -or [IO.File]::ReadAllText($logic) -ne $edited -or
        (Get-ChildItem -LiteralPath "$work/src" -Filter '*.tmp')) { throw 'Packaged designer overwrote a conflicting file' }
    Write-Output 'PASS packaged designer created HTML and Zan, reported external edit and preserved both files'
    Invoke-DeliveryButton 'btnModeEditor'
    $before = (Get-FileHash -LiteralPath "$work/src/App.zan").Hash
    Invoke-DeliveryButton 'btnEditorMore'
    Invoke-DeliveryButton 'btnEditorFormat'
    $clock.Restart()
    $dirty = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty,'●')
    while (!$root.FindFirst($scope,$dirty) -and $clock.ElapsedMilliseconds -lt 5000) { Start-Sleep -Milliseconds 100 }
    Invoke-DeliveryButton 'btnModeWorkbench'
    $valuePattern = [System.Windows.Automation.ValuePattern]::Pattern
    $draft = '本地验收草稿 36'
    (Wait-DeliveryControl 'taskMessageInput').GetCurrentPattern($valuePattern).SetValue($draft)
    if (!$app.CloseMainWindow()) { throw 'Failed to send system close' }
    $null = Wait-DeliveryControl 'tabCloseSave'
    Invoke-DeliveryButton 'tabCloseCancel'
    if ((Get-FileHash -LiteralPath "$work/src/App.zan").Hash -ne $before) { throw 'Cancel changed the source file' }
    Invoke-DeliveryButton 'btnClose'
    Invoke-DeliveryButton 'tabCloseSave'
    $null = Wait-DeliveryControl 'tabCloseDiscard' '放弃并退出'
    if ((Get-Content -LiteralPath "$work/src/App.zan" -Raw) -notmatch '(?m)^[ \t]+int amount = 3 \* 12;') {
        throw 'Save on close did not persist the formatted source'
    }
    Write-Output 'PASS More > Format, cancel kept disk unchanged, save on close persisted edit before draft confirmation'
    Invoke-DeliveryButton 'tabCloseCancel'
    if ((Wait-DeliveryControl 'taskMessageInput').GetCurrentPattern($valuePattern).Current.Value -ne $draft) {
        throw 'System close lost the unsent message'
    }
    Invoke-DeliveryButton 'btnClose'
    Invoke-DeliveryButton 'tabCloseDiscard'
    if (!$app.WaitForExit(6000) -or $app.ExitCode) { throw 'Application did not close normally' }
    Write-Output 'PASS system close, cancel retained unsent text, title bar close and explicit discard'
    if ($app.OutputTask.Result -match 'dev server:' -or $app.ErrorTask.Result -match 'Unhandled|InvalidCastException') { throw 'Unexpected release log' }
    Write-Output 'PASS normal window close, no development server announcement'
    # Compile only the generated form, independent of the console fixture's other Main entry.
    [IO.File]::WriteAllBytes($logic,$generated)
    $null = Start-DeliveryProcess "$tools/zanc.exe" @('src/DashboardForm.zan','--auto-stdlib','--pkg-dir',"$install/sdk/packages",'-o','dashboard.exe') -TimeoutMs 240000
    if (!(Test-Path -LiteralPath "$work/dashboard.exe" -PathType Leaf)) { throw 'Designer build did not produce an executable' }
    Write-Output 'PASS offline compiler built the exported dashboard form'
    $app = Start-DeliveryProcess "$work/dashboard.exe" @() -Desktop
    $clock.Restart()
    $buttons = @{}
    $labels = @('刷新数据','导出报告')
    while (!$app.HasExited -and $clock.ElapsedMilliseconds -lt 15000) {
        Start-Sleep -Milliseconds 200
        $app.Refresh()
        if ($app.MainWindowHandle -eq [IntPtr]::Zero) { continue }
        $root = [System.Windows.Automation.AutomationElement]::FromHandle($app.MainWindowHandle)
        $elements = $root.FindAll($scope, $all)
        $buttons.Clear()
        foreach ($element in $elements) {
            $name = $element.Current.Name
            if ($labels -contains $name -and $element.Current.IsEnabled -and !$element.Current.IsOffscreen) {
                $buttons[$name] = $element.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
            }
        }
        if ($buttons.Count -eq $labels.Count) { break }
    }
    if ($buttons.Count -ne $labels.Count) {
        if ($app.HasExited) { throw "Dashboard exited early $($app.ExitCode) $($app.OutputTask.Result) $($app.ErrorTask.Result)" }
        throw "Dashboard actions missing. UI names $(($elements | ForEach-Object { $_.Current.Name }) -join ', ')"
    }
    foreach ($label in $labels) {
        $buttons[$label].Invoke()
        Start-Sleep -Milliseconds 400
    }
    if (!$app.CloseMainWindow() -or !$app.WaitForExit(8000) -or $app.ExitCode) { throw 'Dashboard did not exit normally' }
    $events = [regex]::Matches($app.OutputTask.Result,'\[DashboardForm\] (loaded|On\w+ triggered)') | ForEach-Object { $_.Groups[1].Value }
    if (($events -join ',') -ne 'loaded,OnRefresh triggered,OnExport triggered') {
        throw "Unexpected dashboard actions $($app.OutputTask.Result) $($app.ErrorTask.Result)"
    }
    Write-Output "PASS exported dashboard opened, UI Automation invoked $events once each in order and closed normally"
} finally {
    if ($sampler) { $sampler.Dispose() }
    if ($app -and !$app.HasExited) {
        $null = $app.CloseMainWindow()
        if (!$app.WaitForExit(5000)) { $app.Kill($true); $app.WaitForExit() }
    }
    if (Test-Path -LiteralPath $dir) {
        $resolved = (Resolve-Path -LiteralPath $dir).Path
        if ((Split-Path $resolved -Parent) -eq (Resolve-Path $env:TEMP).Path -and (Split-Path $resolved -Leaf) -match '^zan-delivery-[a-f0-9]{32}$' -and !((Get-Item -LiteralPath $resolved).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            for ($i=0; $i -lt 12; $i++) {
                try { Remove-Item -LiteralPath $resolved -Recurse -Force -ErrorAction Stop; break }
                catch [System.IO.IOException], [System.UnauthorizedAccessException] { if ($i -eq 11) { throw }; Start-Sleep -Milliseconds 500 }
            }
        }
    }
}
