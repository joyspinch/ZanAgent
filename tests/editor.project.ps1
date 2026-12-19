# Run from the workspace root in PowerShell 7 with ZAN_HOME, NODE_PATH and CHROME_PATH set.
# Add -OfflineWebViewPolicy for a trusted offline-v1 development build. The
# parent reserves 127.0.0.1:1 until shutdown. Run one fixture at a time.
param([string]$Executable = 'bin/ZanAgent.exe', [switch]$UseWebSource, [switch]$Workflow, [switch]$ExitGuard, [switch]$SaveBatch, [switch]$Recovery, [switch]$Execution, [switch]$Responsiveness, [switch]$IndexPerformance, [switch]$TreePerformance, [switch]$ChatPerformance, [switch]$PortConflict, [switch]$Bundled, [switch]$DebugTree, [switch]$ProjectMap, [switch]$Sdk, [switch]$Templates, [switch]$Layout, [switch]$Packages, [switch]$Markdown, [switch]$AgentTask, [switch]$AgentImpact, [switch]$Solution, [switch]$KeepOnFailure, [ValidateRange(0,50)][int]$ColdStarts=0, [switch]$DiskTreePerformance, [switch]$DiskTreeCompatibility, [switch]$DiskTreeDiagnostics, [switch]$PreloadIconFont,
    [ValidateRange(0.1,1440)][double]$SoakMinutes, [switch]$SoakDiagnostics, [switch]$Changes,
    [ValidateRange(1,100000)][int]$SoakRounds, [switch]$ExitDuringPreview, [switch]$PreviewColdStart,
    [switch]$SoakPreviewReuse, [switch]$Tabs, [switch]$TabsBaseline, [string]$TabsCompare, [string]$TabsEvidence, [switch]$NativeTabs,
    [switch]$SoakMinimapOff, [switch]$SoakFollowOff, [switch]$NamespaceReturn, [switch]$TabsMany, [string]$TabsManyShortcut = 'Control+Alt+t',
    [ValidateSet('Original','KeepSize')][string]$SoakPreviewLayout,
    [switch]$EditLease, [switch]$EditLeaseWorker, [switch]$NativeRecentTabs, [switch]$SaveBatchLongPath,
    [switch]$OfflineWebViewPolicy)
$ErrorActionPreference = 'Stop'
$scenarioKeys = @($PSBoundParameters.Keys | Where-Object { $_ -ne 'OfflineWebViewPolicy' })
$browserArgs = @()
$localRpc = @{}
if ($OfflineWebViewPolicy) {
    if (!$IsWindows -or $PSVersionTable.PSVersion -lt [version]'7.4') { throw 'Offline WebView requires PowerShell 7.4+ on Windows' }
    if ($env:NODE_OPTIONS -or $env:NODE_USE_ENV_PROXY -eq '1') { throw 'Use an offline test shell without Node overrides' }
    . "$PSScriptRoot/editor.webview-policy.ps1"
    foreach ($path in $env:TEMP,$Executable,'bin/sdk') { Assert-OfflineLocalPath $path }
    $browserArgs = @('--require',"$PSScriptRoot/editor.offline-browser.cjs")
    $localRpc = @{NoProxy=$true; MaximumRedirection=0}
}
if ($EditLease -or $EditLeaseWorker) {
    $leaseMode = if ($EditLease) { 'EditLease' } else { 'EditLeaseWorker' }
    if ($args.Count -or ($scenarioKeys | Where-Object { $_ -notin $leaseMode,'Executable' })) {
        throw "-$leaseMode runs alone with packaged assets"
    }
    if (!$IsWindows -or (Get-Process -Name ZanAgent -ErrorAction SilentlyContinue)) {
        throw 'Edit lease requires an exclusive Windows desktop'
    }
}
if ($TabsMany -or $PSBoundParameters.ContainsKey('TabsManyShortcut')) {
    if (!$TabsMany -or $args.Count -or [string]::IsNullOrWhiteSpace($TabsManyShortcut)) { throw 'Use -TabsMany [-TabsManyShortcut <Playwright key chord>]' }
    foreach ($key in $scenarioKeys) {
        if ($key -notin 'TabsMany','TabsManyShortcut','Executable','UseWebSource','KeepOnFailure') { throw "-TabsMany runs alone. Cannot combine with -$key" }
    }
    $manyMode = if ($UseWebSource) { 'source' } else { 'packaged' }
    $manyBase = if ($env:SHOT_DIR) { $env:SHOT_DIR } else { $env:TEMP }
    $manyOutput = (New-Item -ItemType Directory -Path (Join-Path $manyBase "tabs-many-$manyMode-$([guid]::NewGuid().ToString('N'))")).FullName
    Write-Output "TabsMany evidence $manyOutput"
}
if ($NamespaceReturn) {
    if ($args.Count) { throw 'Unexpected arguments for -NamespaceReturn' }
    foreach ($key in $scenarioKeys) {
        if ($key -notin 'NamespaceReturn','Executable','UseWebSource','KeepOnFailure') { throw "-NamespaceReturn runs alone. Cannot combine with -$key" }
    }
    $namespaceBase = if ($env:SHOT_DIR) { $env:SHOT_DIR } else { $env:TEMP }
    $namespaceOutput = (New-Item -ItemType Directory -Path (Join-Path $namespaceBase "namespace-return-$([guid]::NewGuid().ToString('N'))")).FullName
    Write-Output "Namespace evidence $namespaceOutput"
}
# Both probes use the same isolated, hidden development host. Run each separately.
if ($NativeTabs -or $NativeRecentTabs) {
    $nativeMode = if ($NativeRecentTabs) { 'NativeRecentTabs' } else { 'NativeTabs' }
    if ($args.Count) { throw "-$nativeMode accepts only -Executable and -OfflineWebViewPolicy" }
    foreach ($key in $scenarioKeys) {
        if ($key -notin $nativeMode,'Executable') { throw "-$nativeMode runs alone. Cannot combine with -$key" }
    }
    $NativeTabs = $true
    if (!$IsWindows -or (Get-Process -Name ZanAgent -ErrorAction SilentlyContinue)) {
        throw 'Native tabs require an exclusive Windows desktop'
    }
    $webViewIds = @{}
}
if ($Tabs -or $TabsBaseline -or $TabsCompare -or $TabsEvidence) {
    if (!$Tabs) { throw 'Tab options require -Tabs' }
    foreach ($key in $scenarioKeys) {
        if ($key -notin 'Tabs','TabsBaseline','TabsCompare','TabsEvidence','Executable','UseWebSource','KeepOnFailure' -and $PSBoundParameters[$key]) {
            throw "-Tabs runs alone. Cannot combine with -$key"
        }
    }
    if ($TabsBaseline -and ($UseWebSource -or $TabsCompare)) { throw '-TabsBaseline requires packaged legacy assets and no comparison' }
    if ($TabsCompare) { $TabsCompare = (Resolve-Path -LiteralPath $TabsCompare).Path }
    $tabsMode = if ($TabsBaseline) { 'baseline' } elseif ($UseWebSource) { 'source' } else { 'packaged' }
    if (!$TabsEvidence) { $TabsEvidence = if ($env:SHOT_DIR) { $env:SHOT_DIR } else { $env:TEMP } }
    $tabsOutput = (New-Item -ItemType Directory -Path (Join-Path $TabsEvidence "tabs-$tabsMode-$([guid]::NewGuid().ToString('N'))")).FullName
    Write-Output "Tabs evidence $tabsOutput"
}
if ($PreviewColdStart) {
    foreach ($key in $scenarioKeys) {
        if ($key -notin 'PreviewColdStart','Executable','KeepOnFailure' -and $PSBoundParameters[$key]) {
            throw "-PreviewColdStart runs alone with packaged assets. Cannot combine with -$key"
        }
    }
}
if ($ExitDuringPreview) {
    foreach ($key in $scenarioKeys) {
        if ($key -notin 'ExitDuringPreview','Executable','KeepOnFailure' -and $PSBoundParameters[$key]) {
            throw "-ExitDuringPreview requires a standalone run with packaged assets. Cannot combine with -$key"
        }
    }
}
# Example: ./tests/editor.project.ps1 -SoakMinutes 15  (one JSON object per line)
# -SoakRounds 200 [-SoakMinutes 20] [-SoakDiagnostics] counts only steady rounds.
# In fixed mode minutes cap the steady phase. Startup and both warmups retain their own watchdogs.
if ($SoakRounds -and !$SoakMinutes) { $SoakMinutes = 20 }
if ($SoakDiagnostics -and !$SoakMinutes) { throw '-SoakDiagnostics requires -SoakMinutes or -SoakRounds' }
# B arm: -SoakRounds 200 -SoakMinutes 20 -SoakDiagnostics -SoakPreviewReuse
if ($SoakPreviewReuse -and !$SoakDiagnostics) { throw '-SoakPreviewReuse requires -SoakDiagnostics' }
# Compare -SoakRounds 200 -SoakDiagnostics with the same run plus -SoakMinimapOff.
if ($SoakMinimapOff -and (!$SoakDiagnostics -or $SoakPreviewReuse)) {
    throw '-SoakMinimapOff requires -SoakDiagnostics and cannot be combined with -SoakPreviewReuse'
}
if ($SoakFollowOff -and (!$SoakDiagnostics -or $SoakPreviewReuse -or $SoakMinimapOff)) {
    throw '-SoakFollowOff requires -SoakDiagnostics without -SoakPreviewReuse or -SoakMinimapOff'
}
# Compare -SoakRounds 200 -SoakDiagnostics -SoakPreviewLayout Original / KeepSize.
if ($SoakPreviewLayout -and (!$SoakDiagnostics -or $SoakPreviewReuse -or $SoakMinimapOff -or $SoakFollowOff)) {
    throw '-SoakPreviewLayout requires -SoakDiagnostics without other soak overrides'
}
if ($SoakMinutes) {
    foreach ($key in $scenarioKeys) {
        if ($key -notin 'Executable','SoakMinutes','SoakDiagnostics','SoakRounds','SoakPreviewReuse','SoakMinimapOff','SoakFollowOff','SoakPreviewLayout' -and $PSBoundParameters[$key]) {
            throw "Soak requires a standalone run with packaged assets. Cannot combine with -$key"
        }
    }
    if (!$IsWindows -or (Get-Process -Name ZanAgent -ErrorAction SilentlyContinue)) {
        throw 'Soak requires an exclusive Windows desktop'
    }
}
$diskMode = if ($DiskTreePerformance) { 'DiskTreePerformance' } elseif ($DiskTreeCompatibility) { 'DiskTreeCompatibility' } elseif ($DiskTreeDiagnostics) { 'DiskTreeDiagnostics' }
$diskRun = $DiskTreePerformance -or $DiskTreeDiagnostics
if ($PreloadIconFont -and !$DiskTreeDiagnostics) { throw '-PreloadIconFont requires -DiskTreeDiagnostics' }
if ($diskMode) {
    foreach ($key in $scenarioKeys) {
        if ($key -notin 'Executable',$diskMode,'PreloadIconFont' -and $PSBoundParameters[$key]) {
            throw "-$diskMode runs alone with packaged assets. Cannot combine with -$key"
        }
    }
}
if ($Changes) {
    foreach ($key in $scenarioKeys) {
        if ($key -notin 'Changes','Executable','UseWebSource','KeepOnFailure' -and $PSBoundParameters[$key]) {
            throw "-Changes runs alone. Cannot combine with -$key"
        }
    }
}
if ($SaveBatchLongPath) {
    if ($args.Count) { throw 'Unexpected arguments for -SaveBatchLongPath' }
    foreach ($key in $scenarioKeys) {
        if ($key -notin 'SaveBatchLongPath','Executable','KeepOnFailure') {
            throw "-SaveBatchLongPath runs alone. Cannot combine with -$key"
        }
    }
    if (!$IsWindows) { throw '-SaveBatchLongPath requires Windows' }
    $SaveBatch = $true
}
$dir = Join-Path $env:TEMP ('zan-project-check-'+[guid]::NewGuid().ToString('N'))
$appDir = if ($Templates -or $Bundled) { "$dir/bin/Zan Agent" } else { "$dir/bin" }
$result = 1
$app = $null
$occupied = $null
$proxyGuard = $offlineCatalog = $offlineImage = $null
if ($PortConflict -and !$ColdStarts) { $ColdStarts = 1 }
try {
    New-Item -ItemType Directory -Path $dir,$appDir,"$dir/.test/profile","$dir/.test/localdata","$dir/.test/appdata","$dir/.test/webview","$dir/.test/tool temp" | Out-Null
    Copy-Item -LiteralPath $Executable -Destination "$appDir/ZanAgent.exe"
    $assetsDir = if ($OfflineWebViewPolicy -or $diskMode -or $SoakMinutes -or $Tabs -or $NativeTabs -or $NamespaceReturn -or $TabsMany -or $EditLease -or $EditLeaseWorker) { Split-Path (Resolve-Path -LiteralPath $Executable).Path } else { 'bin' }
    if ($OfflineWebViewPolicy) {
        foreach ($name in 'WebView2Loader.dll','web_assets.bin') { Assert-OfflineLocalPath "$assetsDir/$name" }
    }
    Copy-Item -LiteralPath "$assetsDir/WebView2Loader.dll","$assetsDir/web_assets.bin" -Destination $appDir
    $isolated = @{TMP="$dir/.test/tool temp";TEMP="$dir/.test/tool temp";LLM_API_KEY='';LLM_BASE_URL='';ZAN_WEBROOT='';USERPROFILE="$dir/.test/profile";HOME="$dir/.test/profile";APPDATA="$dir/.test/appdata";LOCALAPPDATA="$dir/.test/localdata";WEBVIEW2_USER_DATA_FOLDER="$dir/.test/webview"}
    $leaseArgs = @()
    if ($OfflineWebViewPolicy) {
        # Pin the actual sandbox image and catalog, including EditLease B re-entry.
        $offlineImage = [IO.File]::OpenRead("$appDir/ZanAgent.exe")
        $image = [Text.Encoding]::Latin1.GetString([IO.File]::ReadAllBytes($offlineImage.Name))
        Assert-OfflineWebViewPolicy $image
        $pack = [Text.Encoding]::Latin1.GetString([IO.File]::ReadAllBytes("$appDir/web_assets.bin"))
        if (!$image.Contains('ZAN_PACKAGE_CENTER_FILE') -or !$pack.Length -or !$image.Contains($pack,[StringComparison]::Ordinal)) {
            throw 'Expected local package support and matching embedded web assets'
        }
        $image = $pack = $null
        $proxyGuard = New-OfflineWebViewProxyGuard
        $offlineCatalog = Open-OfflineWebViewCatalog "$dir/.test"
        Set-OfflineWebViewEnvironment $isolated $offlineCatalog
        $isolated.ZAN_HOME = $isolated.ZAN_SDK_PATH = (Resolve-Path -LiteralPath 'bin/sdk').Path
        $isolated.ZAN_BUILD_CACHE = '0'
        $isolated.ZAN_RUNTIME_CACHE_DIR = (New-Item -ItemType Directory -Path "$dir/.test/offline-cache").FullName
        $version = Start-Process -FilePath $offlineImage.Name -ArgumentList '--version' -WindowStyle Hidden -PassThru -WorkingDirectory $dir -Environment $isolated -RedirectStandardOutput "$dir/.test/version.log" -RedirectStandardError "$dir/.test/version.err"
        try {
            if (!$version.WaitForExit(10000)) { $version.Kill(); $version.WaitForExit(); throw 'Offline version check timed out' }
            if ($version.ExitCode -ne 0 -or [IO.File]::ReadAllText("$dir/.test/version.log").Trim() -cnotmatch '^ZanAgent \d+\.\d+\.\d+ windows-x64 development$') {
                throw 'Expected a Windows development build'
            }
        } finally { $version.Dispose() }
        $offlineHash = (Get-FileHash -LiteralPath $offlineImage.Name).Hash
        $leaseArgs = @('--offline-webview-policy',$offlineHash)
        Write-Output "WebView offline-v1 requested, EXE=$offlineHash, read-only empty catalog, proxy guard held. Runtime enforcement is not verified."
    }
    if ($EditLease -or $EditLeaseWorker) {
        node "$PSScriptRoot/editor.edit-lease.cjs" $dir $leaseMode @leaseArgs
        $result = $LASTEXITCODE
        exit $result
    }
    if ($Solution) {
        foreach ($name in 'server','apps/client') {
            New-Item -ItemType Directory -Path "$dir/$name/src" -Force | Out-Null
            $label = if ($name -eq 'server') {'ServerOnly'} else {'ClientOnly'}
            Set-Content -LiteralPath "$dir/$name/zan.proj" -Encoding utf8 -Value @("name = $label",'type = console','entry = src/App.zan')
            $delay = if ($name -eq 'server') { 'return;' } else { 'Thread.Sleep(60000);' }
            Set-Content -LiteralPath "$dir/$name/src/App.zan" -Encoding utf8 -Value @('using System;','using System.Threading;','class App {','    public static void Main() {',"        $label();",'    }',"    public static void $label() {",('        Console.WriteLine("'+$label+'");'),"        $delay",'    }','}')
        }
        New-Item -ItemType Directory -Path "$dir/frontend/node_modules/ignored" -Force | Out-Null
        Set-Content -LiteralPath "$dir/frontend/package.json","$dir/frontend/node_modules/ignored/package.json" -Value '{"dependencies":{"example":"^2.0.0"},"devDependencies":{"testkit":"1"}}'
        Set-Content -LiteralPath "$dir/frontend/page.ts" -Value 'export const label = 1;'
        Set-Content -LiteralPath "$dir/README.md" -Value 'Solution'
    } elseif (!$NamespaceReturn) {
        New-Item -ItemType Directory -Path "$dir/src" | Out-Null
        Set-Content -LiteralPath "$dir/zan.proj" -Encoding utf8 -Value @('name = Example','type = console','entry = src/App.zan','capabilities = []')
        Set-Content -LiteralPath "$dir/src/App.zan" -Encoding utf8 -Value @('class App {','    public static void Main() {','        Checkout checkout = new Checkout();','        int amount = checkout.Pay(3);','    }','}')
        Set-Content -LiteralPath "$dir/src/Checkout.zan" -Encoding utf8 -Value @('class Checkout {','    public int Pay(int units) {','        Invoice invoice = new Invoice();','        return invoice.Price(units);','    }','}')
        Set-Content -LiteralPath "$dir/src/Invoice.zan" -Encoding utf8 -Value @('class Invoice {','    public int Price(int units) {','        /* 数量 */ return unitsx + 1;','    }','}')
        if ($Markdown) {
            New-Item -ItemType Directory -Path "$dir/docs" | Out-Null
            Set-Content -LiteralPath "$dir/README.md" -Encoding utf8 -Value @('# 开发说明','','[约定](AGENTS.md) · [详细步骤](docs/Guide.MARKDOWN#验证) · [官网](https://example.org/)','','> **先检查** 再修改','','- [x] 服务端','- [ ] 前端','','| 字段 | 类型 |','| --- | --- |','| `积分` | int |','','````zan','string text = "```";','````','','## 示例','','![远程](https://example.org/never.png)','<img src="https://example.org/html.png">')
            Set-Content -LiteralPath "$dir/docs/Guide.MARKDOWN" -Encoding utf8 -Value @('# 步骤','','[返回](../README.md)','','## 验证','','完成')
            Set-Content -LiteralPath "$dir/AGENTS.md" -Encoding utf8 -Value @('---','title: metadata','---','# 约定','','本地要求', ('中文规则' * 110), '文末标记')
            Set-Content -LiteralPath "$dir/empty.md" -Value ''
        }
        if ($ChatPerformance) {
            New-Item -ItemType Directory -Path "$dir/.zan/sessions" | Out-Null
            Set-Content -LiteralPath "$dir/.zan/sessions.wal" -Encoding utf8 -Value @('ACTIVE|sess_1_58','sess_1_58|1|1700000000000|1700000000000|0|0|短会话|','sess_2_58|0|1700000000000|1700000000000|160|0|开发记录|')
            $block = @('### 验证变更','','- **核对** `Invoice.Price` 的调用位置','- 修改后运行单元测试，保留未保存内容和调试现场','','```zan','class Invoice {','    public int Price(int units) { return units * 12; }','}','```','','') -join "`n"
            1..160 | ForEach-Object {
                $entry = @{role='agent';content=("记录 $_ 结束`n`n" + ($block * 6));timestampMs=(1700000000000 + $_)}
                if ($_ % 4 -eq 1) { $entry.role='user'; $entry.content="记录 $_ 结束" }
                ConvertTo-Json -InputObject $entry -Compress
            } | Set-Content -LiteralPath "$dir/.zan/sessions/sess_2_58.jsonl" -Encoding utf8
        }
        if ($AgentImpact) {
            Set-Content -LiteralPath "$dir/TASKS.md" -Encoding utf8 -Value @('- [ ] T-01: [src+tests] 校验计价 (P0)', '  @writes src/Invoice.zan,tests/InvoiceTests.zan', '  > 3 件应返回 36')
        }
        if ($AgentTask) {
            # Old format transcript, including an attachment and a pending action, in a disposable workspace.
            New-Item -ItemType Directory -Path "$dir/.zan/sessions" | Out-Null
            Set-Content -LiteralPath "$dir/.zan/sessions.wal" -Encoding utf8 -Value @('ACTIVE|sess_1_52','sess_1_52|1|1700000000000|1700000000000|0|0|开发任务|','sess_2_52|0|1700000000000|1700000000000|3|0|旧会话|历史需求')
            $old = @(
                @{role='user';content='历史需求';toolName='';attachmentType='file';attachmentName='secret.txt';attachmentData='old-attachment-only';timestampMs=1700000000001},
                @{role='agent';content='老版本的回复';toolName='';timestampMs=1700000000002},
                @{role='tool';content='{"status":"pending","confirmId":"old-confirm","detail":"old-action"}';toolName='ask_user_confirm';timestampMs=1700000000003}
            )
            $old | ForEach-Object { ConvertTo-Json -InputObject $_ -Compress } | Set-Content -LiteralPath "$dir/.zan/sessions/sess_2_52.jsonl" -Encoding utf8
        }
        if ($Packages) {
            New-Item -ItemType Directory -Path "$dir/.zan-packages/Local.Tools/src","$dir/packages/Local.Tools/src","$dir/.zan-packages/Zan.Json/src","$dir/.zan-packages/Extra.Tools/src" | Out-Null
            Set-Content -LiteralPath "$dir/.zan-packages/Extra.Tools/src/Extra.zan" -Encoding utf8 -Value 'namespace Extra.Tools; public class Extra { public static void Hello() {} }'
            Set-Content -LiteralPath "$dir/.zan-packages/Local.Tools/src/Tool.zan" -Encoding utf8 -Value 'namespace Local.Tools; public class Tool { public static void Shadowed() {} }'
            Set-Content -LiteralPath "$dir/packages/Local.Tools/src/Tool.zan" -Encoding utf8 -Value 'namespace Local.Tools; public class Tool { public static void Ping() {} }'
            Set-Content -LiteralPath "$dir/.zan-packages/Zan.Json/src/JsonValue.zan" -Encoding utf8 -Value 'namespace Zan.Json; public class JsonValue { public static void Shadowed() {} }'
        }
        if ($Sdk -or $Packages -or $Tabs -or $NativeTabs -or $TabsMany) {
            Set-Content -LiteralPath "$dir/src/Invoice.zan" -Encoding utf8 -Value 'class Invoice { public int Price(int units) { return units + 1; } }'
        }
        if ($Workflow -or $Execution) {
            Set-Content -LiteralPath "$dir/src/App.zan" -Encoding utf8 -Value @('using System;', 'class App {','    public static void Main() {','        int quantity = 3;','        int amount = Price(1);','        amount = Price(quantity);','        Console.WriteLine(amount);','    }','    public static int Price(int units) {','        int quantity = units * 12;','        return quantity;','    }','}')
            Set-Content -LiteralPath "$dir/src/Invoice.zan" -Encoding utf8 -Value 'class Invoice { public int Price(int units) { return units * 12; } }'
        }
        if ($DebugTree) {
            Copy-Item -LiteralPath 'tests/fixtures/debug-tree.zan.txt' -Destination "$dir/src/App.zan" -Force
            Set-Content -LiteralPath "$dir/src/Invoice.zan" -Encoding utf8 -Value 'class Invoice { public int Price(int units) { return units * 12; } }'
        }
        if ($ProjectMap) {
            Set-Content -LiteralPath "$dir/AGENTS.md" -Encoding utf8 -Value @('---','title: guide-frontmatter','---','# 工程约定','请核对调用关系', ('文档内容' * 110), 'guide-tail')
            Set-Content -LiteralPath "$dir/src/App.zan" -Encoding utf8 -Value @('class App {','    public static void Main() {','        Checkout.Pay(3);','        Checkout.Refund(2);','        Report.Print();','    }','}')
            Set-Content -LiteralPath "$dir/src/Checkout.zan" -Encoding utf8 -Value @('class Checkout {','    public static void Pay(int units) {','        Invoice.Price(units);','        Invoice.Price(1);','        Ledger.Write();','    }','    public static void Refund(int units) {','        Invoice.Price(units);','        Ledger.Write();','    }','}')
            Set-Content -LiteralPath "$dir/src/Invoice.zan" -Encoding utf8 -Value @('class Invoice {','    public static int Price(int units) { return Tax.Compute(units); }','    public static int Price(string text) { return 0; }','}','class Tax {','    public static int Compute(int units) { return units * 12; }','}')
            Set-Content -LiteralPath "$dir/src/Ledger.zan" -Encoding utf8 -Value @('class Ledger {','    public static void Write() { Storage.Save(); }','    public static void Read() { Storage.Load(); }','}','class Storage {','    public static void Save() {}','    public static void Load() {}','}')
            Set-Content -LiteralPath "$dir/src/Report.zan" -Encoding utf8 -Value @('class Report {','    public static void Print() {','        Ledger.Read();','        Invoice.Price(2);','    }','}')
        }
    }
    if ($Templates -or $Bundled) {
        # Deliberately point the inherited environment at a different, valid SDK.
        $isolated.ZAN_AGENT_EXTERNAL_SDK = ''
        $isolated.ZAN_HOME = (Resolve-Path 'bin/sdk').Path
        $isolated.ZAN_SDK_PATH = $isolated.ZAN_HOME
        $isolated.ZAN_KNOWLEDGE_PATH = "$($isolated.ZAN_HOME)/knowledge/symbols.json"
        $isolated.GDB_PATH = "$($isolated.ZAN_HOME)/toolchain/debugger/bin/gdb.exe"
        $isolated.ZAN_TOOLCHAIN_DIR = "$($isolated.ZAN_HOME)/toolchain"
        $isolated.ZAN_STDLIB_DIR = "$dir/.test/profile"
        $isolated.ZANC_PATH = "$($isolated.ZAN_TOOLCHAIN_DIR)/zanc.exe"
        $isolated.ZAN_LSP_PATH = "$($isolated.ZAN_TOOLCHAIN_DIR)/zan-lsp.exe"
        $isolated.ZAN_DAP_PATH = "$($isolated.ZAN_TOOLCHAIN_DIR)/zan-dap.exe"
        $isolated.ZAN_TEMPLATES_PATH = "$dir/.test/profile"
        $isolated.ZAN_PACKAGES_PATH = "$dir/.test/profile"
        New-Item -ItemType Directory -Path "$appDir/templates","$appDir/packages" | Out-Null
        if ($Templates) {
            New-Item -ItemType Directory -Path "$appDir/packages/Shared.Tools/src/Shared/Tools" | Out-Null
            Set-Content -LiteralPath "$appDir/packages/Shared.Tools/zan.pkg" -Value @('name = "Shared.Tools"','version = "1.0.0"')
            Set-Content -LiteralPath "$appDir/packages/Shared.Tools/src/Shared/Tools/Score.zan" -Value 'namespace Shared.Tools; public class Score { public static int Value() { return 42; } }'
            Set-Content -LiteralPath "$dir/src/Invoice.zan" -Value 'using Shared.Tools; class Invoice { public int Price(int units) { return units + Score.Value(); } }'
        }
        & robocopy bin/sdk "$appDir/sdk" /E /XJ /R:1 /W:1 /MT:4 /NFL /NDL /NJH /NJS /NP /XD rt_cache __pycache__ | Out-Null
        if ($LASTEXITCODE -ge 8) { throw 'Cannot copy bundled SDK' }
    }
    if ($Templates) {
        # Simulate double-clicking the extracted application without a project.
        $app = Start-Process -FilePath "$appDir/ZanAgent.exe" -WindowStyle Hidden -PassThru -WorkingDirectory $appDir -Environment $isolated -RedirectStandardOutput "$dir/cold.log" -RedirectStandardError "$dir/cold.err"
        $startup = $null
        for ($i = 0; $i -lt 100 -and !$startup; $i++) {
            Start-Sleep -Milliseconds 200
            $log = Get-Content -LiteralPath "$dir/cold.log" -Raw
            if ($log -match 'dev server: (http://127\.0\.0\.1:\d+/\w+/)index.html') {
                try { $startup = Invoke-RestMethod -Uri ($Matches[1] + 'api/rpc') @localRpc -Method Post -ContentType 'application/json' -Body '{"method":"wb_workspace_info","params":{}}' -TimeoutSec 5 } catch {}
            }
        }
        if (!$startup -or $startup.rootPath.Replace('\','/') -ne "$dir/.test/localdata/ZanWorkbench/Workspace".Replace('\','/') -or (Test-Path "$appDir/.zan")) { throw 'Cold start selected the installation directory as a project' }
        $null = $app.CloseMainWindow()
        if (!$app.WaitForExit(3500)) { $app.Kill($true); $app.WaitForExit() }
        Write-Output 'PASS unpacked startup keeps workspace and SDK separate'
    }
    if ($ProjectMap -or $Workflow -or $AgentImpact) {
        # Only the isolated test process receives a dummy key and a loopback endpoint.
        $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
        $listener.Start()
        $mockPort = $listener.LocalEndpoint.Port
        $listener.Stop()
        $isolated.LLM_BASE_URL = "http://127.0.0.1:$mockPort/v1"
        $isolated.LLM_API_KEY = 'local-fixture'
    }
    if ($UseWebSource) { $isolated.ZAN_WEBROOT = (Resolve-Path 'web').Path }
    if ($Tabs -or $NativeTabs -or $NamespaceReturn -or $TabsMany) {
        $tabsSdk = (Resolve-Path -LiteralPath 'bin/sdk').Path
        $isolated.ZAN_AGENT_EXTERNAL_SDK = '1'
        $isolated.ZAN_HOME = $isolated.ZAN_SDK_PATH = $tabsSdk
        $isolated.ZAN_TOOLCHAIN_DIR = "$tabsSdk/toolchain"
        $isolated.ZAN_STDLIB_DIR = "$tabsSdk/stdlib"
        $isolated.ZAN_PACKAGES_PATH = "$tabsSdk/packages"
        $isolated.ZANC_PATH = (Resolve-Path -LiteralPath "$tabsSdk/toolchain/zanc.exe").Path
        $isolated.ZAN_LSP_PATH = (Resolve-Path -LiteralPath "$tabsSdk/toolchain/zan-lsp.exe").Path
        if ($NamespaceReturn) {
            $isolated.ZAN_BUILD_CACHE = '0'
            $isolated.ZAN_RUNTIME_CACHE_DIR = (New-Item -ItemType Directory -Path "$dir/.test/rt_cache").FullName
            $namespaceAssets = if ($UseWebSource) { 'source' } else { 'packaged' }
            node tests/editor.namespace.cjs --prepare $dir $namespaceOutput $namespaceAssets
            if ($LASTEXITCODE) { throw 'Namespace fixture or compiler controls failed' }
        } else {
            node tests/editor.tabs.cjs --prepare $dir
            if ($LASTEXITCODE) { throw 'Could not prepare the isolated tab fixture' }
            if ($TabsMany) {
                node tests/editor.tabs-many.cjs --prepare $dir
                if ($LASTEXITCODE) { throw 'Could not extend the isolated tab fixture' }
            }
        }
    }
    $measurement = $TreePerformance -or $diskRun -or $IndexPerformance -or $ChatPerformance
    if (($measurement -or $Responsiveness -or $Workflow -or $Execution -or $ColdStarts -or $SoakMinutes) -and !('WindowSampler' -as [type])) { Add-Type -Path (Resolve-Path 'tests/WindowSampler.cs').Path }
    if ($measurement) {
        $testWeb = "$dir/.test/web"
        New-Item -ItemType Directory -Path $testWeb | Out-Null
        if ($IndexPerformance) {
            foreach ($n in 1..300) {
                $id = $n.ToString('000')
                [IO.File]::WriteAllText("$dir/src/Unit$id.zan", "class Unit$id {`n    public int Score$id() { return $n; }`n}`n" + ('// 测试工作区的索引更新与跳转。' + "`n") * 24)
            }
        }
        [IO.File]::WriteAllText("$dir/timing.json", '{}')
        if ($diskRun -or ($TreePerformance -and !$ChatPerformance)) {
            # Only copy the selected program. The regular tree probes keep their original bytes.
            $scripts = [regex]::Split([IO.File]::ReadAllText((Resolve-Path 'tests/editor.tree.js').Path), '(?m)^// @disk-tree-diagnostics\r?\n')
            if ($scripts.Count -ne 2) { throw 'Missing tree diagnostics boundary' }
            $scriptIndex = if ($DiskTreeDiagnostics) { 1 } else { 0 }
            [IO.File]::WriteAllText("$testWeb/measure.js", $scripts[$scriptIndex])
        } else {
            $measure = if ($ChatPerformance) { 'tests/editor.chat.js' } else { 'tests/editor.index.js' }
            Copy-Item -LiteralPath $measure -Destination "$testWeb/measure.js"
        }
        if ($diskRun) {
            # Use the copied build's HTML even if another build changes web/ or the asset offsets.
            $inject = @'
const fs=require('node:fs');
const blob=fs.readFileSync('bin/web_assets.bin').map(b=>b^0xa5);
const tag='<script src="editor.js">', at=blob.indexOf(tag);
const start=blob.lastIndexOf('<!DOCTYPE html>',at), end=blob.indexOf('</html>',at);
if(at<0 || at!==blob.lastIndexOf(tag) || start<0 || end<0)throw Error('Cannot identify packaged editor entry');
let html=blob.toString('utf8',start,end+7);
if(process.argv[2]==='DiskTreeDiagnostics'){
  const charset='<meta charset="UTF-8">';
  const source=fs.readFileSync('.test/web/measure.js','utf8');
  if(!html.includes('<head>') || html.indexOf(charset)<html.indexOf('<head>') ||
     html.indexOf(charset)>html.indexOf('</head>') || /<\/script/i.test(source))throw Error('Unsafe head injection');
  // The only A/B difference is this same-origin anonymous preload, in the temporary HTML.
  const font='assets/monaco/vs/base/browser/ui/codicons/codicon/codicon.ttf';
  if(!blob.includes('src:url(../base/browser/ui/codicons/codicon/codicon.ttf)') || html.includes(font))
    throw Error('Unexpected packaged icon font declaration or existing preload');
  const preload=process.argv[3]==='True'
    ? `<link data-tree-preload rel="preload" href="${font}" as="font" type="font/ttf" crossorigin>` : '';
  // Mark parser boundaries identically in both arms. No changes to the packaged scripts.
  const stages={bridge:'zan-bridge',loader:'assets/monaco/vs/loader',editor:'editor',tree:'zan-file-tree',app:'app'};
  for(const [stage,file] of Object.entries(stages)){
    const script=`<script src="${file}.js"></script>`;
    if(!html.includes(script) || html.indexOf(script)!==html.lastIndexOf(script))throw Error('Missing or duplicate entry');
    const mark=side=>`<script>performance.mark("tree-${side}-${stage}")</script>`;
    const attach=stage==='editor'?'<script>window.__zanAttachTreeDiagnostics()</script>':'';
    html=html.replace(script,()=>attach+mark('before')+script+mark('after'));
  }
  html=html.replace(charset,()=>`${charset}<script data-disk="${process.argv[1]}">${source}</script>${preload}`);
}else{
  html=html.replace(tag,`<script data-disk="${process.argv[1]}" src="measure.js"></script>${tag}`);
}
fs.writeFileSync('.test/web/index.html',html);
'@
            Push-Location -LiteralPath $dir
            try {
                node -e $inject (Split-Path $dir -Leaf) $diskMode $PreloadIconFont.IsPresent.ToString()
                if ($LASTEXITCODE) { throw 'Disk tree measurement injection failed' }
            } finally { Pop-Location }
            for ($group=0; $group -lt 100; $group++) {
                $folder = "$dir/files/group$($group.ToString('00'))"
                $null = [IO.Directory]::CreateDirectory($folder)
                for ($i=0; $i -lt 100; $i++) {
                    $id = ($group*100+$i).ToString('0000')
                    [IO.File]::WriteAllText("$folder/note$id.md", "# Note $id`n")
                }
            }
            $disk = [ordered]@{
                exeSha256=(Get-FileHash -LiteralPath "$appDir/ZanAgent.exe").Hash
                assetsSha256=(Get-FileHash -LiteralPath "$appDir/web_assets.bin").Hash
                loaderSha256=(Get-FileHash -LiteralPath "$appDir/WebView2Loader.dll").Hash
                os=[Environment]::OSVersion.VersionString; logicalProcessors=[Environment]::ProcessorCount
                processSamples=[Collections.Generic.List[object]]::new()
            }
            $sourceHash = (Get-FileHash -LiteralPath "$dir/src/App.zan").Hash
        } else {
            $index = (Get-Content -LiteralPath 'web/index.html' -Raw).Replace('<script src="editor.js">','<script src="measure.js"></script><script src="editor.js">')
            [IO.File]::WriteAllText("$testWeb/index.html", $index)
        }
        if ($diskRun) {
            if ($DiskTreeDiagnostics) { $disk.mode = 'startup-diagnostics' }
            $disk.runnerSha256 = (Get-FileHash -LiteralPath $PSCommandPath).Hash
            $disk.measureSha256 = (Get-FileHash -LiteralPath "$testWeb/measure.js").Hash
            $disk.samplerSha256 = (Get-FileHash -LiteralPath 'tests/WindowSampler.cs').Hash
        }
        if ($UseWebSource) { Get-ChildItem -LiteralPath web -File | Where-Object Name -ne 'index.html' | Copy-Item -Destination $testWeb }
        $isolated.ZAN_WEBROOT = $testWeb
    }
    if ($Recovery) {
        $testWeb = "$dir/.test/web"
        New-Item -ItemType Directory -Path $testWeb | Out-Null
        $index = [IO.File]::ReadAllText((Resolve-Path 'web/index.html')).Replace('</body>','<script src="recovery-check.js"></script></body>')
        [IO.File]::WriteAllText("$testWeb/index.html",$index)
        Copy-Item -LiteralPath 'tests/editor.recovery.js' -Destination "$testWeb/recovery-check.js"
        if ($UseWebSource) { Get-ChildItem -LiteralPath web -File | Where-Object Name -ne 'index.html' | Copy-Item -Destination $testWeb }
        $isolated.ZAN_WEBROOT = $testWeb
        $original = [IO.File]::ReadAllText("$dir/src/App.zan")
        $store = "$dir/.test/localdata/ZanWorkbench/recovery"
        $bomPath = "$dir/src/BomOnly.zan"
        $body = [Text.Encoding]::UTF8.GetBytes("class BomOnly { /* 原件 */ }`r`n")
        [byte[]]$marked = [byte[]](0xEF,0xBB,0xBF) + $body
        [IO.File]::WriteAllBytes($bomPath,$body)
        $bomTime = [IO.File]::GetLastWriteTimeUtc($bomPath)
        foreach ($step in 'crash','reopen','verify') {
            [IO.File]::WriteAllText("$dir/step.txt",$step)
            $app = Start-Process -FilePath "$appDir/ZanAgent.exe" -WindowStyle Hidden -PassThru -WorkingDirectory $dir -Environment $isolated -RedirectStandardOutput "$dir/$step.log" -RedirectStandardError "$dir/$step.err"
            $clock = [Diagnostics.Stopwatch]::StartNew()
            $phase = ''
            while ($clock.ElapsedMilliseconds -lt 35000) {
                Start-Sleep -Milliseconds 100
                try { $phase = [IO.File]::ReadAllText("$dir/$step.txt") } catch [System.IO.IOException] { continue }
                if ($phase.StartsWith('FAIL')) { throw $phase }
                if ($phase -eq 'ready') { break }
            }
            if ($phase -ne 'ready') { throw "Recovery timeout in $step at $phase" }
            if ($step -eq 'crash') {
                if ($app.HasExited -or [IO.File]::ReadAllText("$dir/src/App.zan") -ne $original) { throw 'Unexpected save or exit' }
                if (@(Get-ChildItem -LiteralPath $store -Recurse -File -Filter '*.draft').Count -ne 4) { throw 'Missing recovery copies' }
                $app.Kill($true)
                $app.WaitForExit()
                # Only the signature changes while the host is down. Keep the original timestamp.
                if (![Linq.Enumerable]::SequenceEqual([IO.File]::ReadAllBytes($bomPath),$body)) { throw 'Draft changed the original before restart' }
                [IO.File]::WriteAllBytes($bomPath,$marked)
                [IO.File]::SetLastWriteTimeUtc($bomPath,$bomTime)
                if ([IO.File]::GetLastWriteTimeUtc($bomPath) -ne $bomTime -or
                    ![Linq.Enumerable]::SequenceEqual([IO.File]::ReadAllBytes($bomPath),$marked)) { throw 'Failed to stage BOM-only change' }
                $draftDir = (Get-ChildItem -LiteralPath $store -Directory | Select-Object -First 1).FullName
                $corrupt = Join-Path $draftDir (('f' * 32) + '.draft')
                $stage = Join-Path $draftDir (('e' * 32) + '.draft.part')
                [IO.File]::WriteAllText($corrupt,'incomplete')
                [IO.File]::WriteAllText($stage,'interrupted')
                [IO.File]::SetLastWriteTimeUtc($stage,[DateTime]::UtcNow.AddDays(-2))
                [IO.File]::WriteAllText("$dir/src/Checkout.zan","class External {}")
                Remove-Item -LiteralPath "$dir/src/Invoice.zan"
                Write-Output 'PASS forced shutdown with four native WebView2 drafts, unchanged originals and offline BOM-only change'
            } else {
                if (!$app.WaitForExit(7000) -or $app.ExitCode) { throw "Unexpected exit in $step" }
                if ([IO.File]::ReadAllText("$dir/src/App.zan") -ne 'class Recovered { /* 积分 */ }' -or
                    [IO.File]::ReadAllText("$dir/src/Checkout.zan") -ne 'class External {}' -or
                    [IO.File]::ReadAllText("$dir/src/Invoice.zan") -ne 'class Recreated {}') { throw 'Wrong disk contents after recovery' }
                if (![Linq.Enumerable]::SequenceEqual([IO.File]::ReadAllBytes($bomPath),$marked)) { throw "BOM or original lost in $step" }
                if ($step -eq 'reopen') {
                    if ([IO.File]::ReadAllText($corrupt) -ne 'incomplete' -or (Test-Path -LiteralPath $stage)) { throw 'Wrong treatment of damaged or abandoned drafts' }
                    Remove-Item -LiteralPath $corrupt
                }
                if (Get-ChildItem -LiteralPath $store -Recurse -File) { throw 'Unexpected remaining recovery files' }
                Write-Output "PASS $step verified recovery, clean exit and exact disk contents"
            }
        }
        $result=0
        exit 0
    }
    if ($SaveBatch) {
        $testWeb = "$dir/.test/web"
        New-Item -ItemType Directory -Path $testWeb | Out-Null
        $saveBatchScript = if ($SaveBatchLongPath) {
            '<script src="save-batch.js" data-long-path="1"></script>'
        } else {
            '<script src="save-batch.js"></script>'
        }
        $index = [IO.File]::ReadAllText((Resolve-Path 'web/index.html')).Replace('</body>',$saveBatchScript+'</body>')
        [IO.File]::WriteAllText("$testWeb/index.html",$index)
        Copy-Item -LiteralPath 'tests/editor.save-batch.js' -Destination "$testWeb/save-batch.js"
        if ($UseWebSource) { Get-ChildItem -LiteralPath web -File | Where-Object Name -ne 'index.html' | Copy-Item -Destination $testWeb }
        $isolated.ZAN_WEBROOT = $testWeb
        if ($SaveBatchLongPath) {
            $localRoot = [IO.Path]::GetFullPath("$dir/.test/localdata")
            $targetLength = 130
            $padding = $targetLength - $localRoot.Length - 1
            if ($padding -lt 1) { throw "Cannot create long isolated LOCALAPPDATA under $localRoot" }
            $longLocal = (New-Item -ItemType Directory -Path (Join-Path $localRoot ('x' * $padding))).FullName
            if ($longLocal.Length -ne $targetLength) { throw "Unexpected LOCALAPPDATA length $($longLocal.Length)" }
            $isolated.LOCALAPPDATA = $longLocal
            if ($OfflineWebViewPolicy) { $null = [IO.Directory]::CreateDirectory("$longLocal/ZanGui/WebView2/default") }
            $isolated.ZAN_RUNTIME_CACHE_DIR = (New-Item -ItemType Directory -Path "$dir/.test/rt_cache").FullName
            Write-Output "SaveBatchLongPath LOCALAPPDATA=$longLocal length=$($longLocal.Length)"
            Write-Output "SaveBatchLongPath assets SHA256=$((Get-FileHash -LiteralPath "$appDir/web_assets.bin").Hash)"
        }
        # The profile (including saves) must be outside every project, even for the editor crash.
        $editorRoot = "$dir/editor"
        $first = "$editorRoot/src/A.txt"
        $second = "$editorRoot/src/B.txt"
        $profileDir = "$($isolated.LOCALAPPDATA)/ZanWorkbench"
        $store = "$profileDir/saves"
        $peer = "$dir/peer"
        $exe = (Resolve-Path -LiteralPath "$appDir/ZanAgent.exe").Path
        Write-Output "SaveBatch executable SHA256=$((Get-FileHash -LiteralPath $exe).Hash) UseWebSource=$UseWebSource"
        function New-SaveProject([string]$project) {
            New-Item -ItemType Directory -Path "$project/src" | Out-Null
            Copy-Item -LiteralPath "$dir/zan.proj" -Destination $project
            Get-ChildItem -LiteralPath "$dir/src" -File -Filter '*.zan' | Copy-Item -Destination "$project/src"
        }
        function Get-SaveDigest([string]$text) {
            $bytes = [Text.Encoding]::UTF8.GetBytes($text)
            [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)).ToLowerInvariant()
        }
        function Get-SaveKey([string]$path, [switch]$ExactCase) {
            $root = $path.Replace('\','/')
            if (!$ExactCase) { $root = $root.ToLowerInvariant() }
            Get-SaveDigest $root
        }
        function Get-SaveSnapshot([string]$project=$editorRoot, [switch]$WithoutStages) {
            # Compare names, exact bytes and write times, including already committed new files.
            $rows = foreach ($file in (Get-ChildItem -LiteralPath "$project/src" -File -Force | Sort-Object Name)) {
                if ($WithoutStages -and $file.Extension -eq '.tmp') { continue }
                if ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Unexpected link $file" }
                "$($file.Name) $($file.LastWriteTimeUtc.Ticks) $((Get-FileHash -LiteralPath $file.FullName).Hash)"
            }
            $rows -join "`n"
        }
        function Assert-SaveRecord([string]$path, [string]$hash) {
            if ($SaveBatchLongPath -and ((Get-Item -LiteralPath $longLocal -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
                throw 'Unsafe long profile path'
            }
            foreach ($item in $dir,"$dir/.test","$dir/.test/localdata",$profileDir,$store,$editorRoot,"$editorRoot/src",$path) {
                if ((Get-Item -LiteralPath $item -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Unsafe fixture path $item" }
            }
            if ((Get-FileHash -LiteralPath $path).Hash -ne $hash) { throw "Save record changed $path" }
        }
        function Assert-InspectProgress([string]$step, [string]$snapshot) {
            $marker = [IO.File]::ReadAllText("$editorRoot/inspect-progress.txt")
            if ($marker -cnotmatch "^$step [a-f0-9]{64}\z") { throw "$step missing concurrent progress write" }
            if ((Get-SaveSnapshot) -cne $snapshot) { throw "$step concurrent inspection changed targets or stages" }
            Write-Output "PASS $step concurrent read + inspect and inspect + progress write, same journal, sources and stages"
        }
        function New-SaveRecordCopy([string]$project, [ValidateSet('probe','commit','legacy')][string]$kind) {
            # Reuse the verified editor backup and creation, never execute an Agent task.
            $raw = [Text.Encoding]::UTF8.GetString($valid)
            $body = $raw.Substring(65)
            if ((Get-SaveDigest $body) -ne $raw.Substring(0,64)) { throw 'Invalid editor journal seed' }
            $seed = $body | ConvertFrom-Json
            $deleted = $seed.items[0]
            $creation = $seed.items[1]
            if ($deleted.path -cne 'src/A.txt' -or $deleted.before -ne $original -or !$deleted.original -or
                $creation.path -cne 'src/Created0.txt' -or $creation.before -ne 'missing') { throw 'Unexpected editor backup schema' }
            $seed.root = $project.Replace('\','/')
            $key = Get-SaveKey $project
            if ($kind -eq 'legacy') {
                # Old editor journals had no kind and used the case-preserving path digest.
                $seed.PSObject.Properties.Remove('kind')
                $key = Get-SaveKey $project -ExactCase
                if ($key -eq (Get-SaveKey $project)) { throw 'Legacy test needs distinct journal slots' }
                [IO.File]::WriteAllBytes("$project/src/A.txt",$savedFirst)
            } else {
                # UI only. A.txt is deliberately absent. Recover derives deleted=true from after=missing.
                $deleted.after = 'missing'
                $seed.kind = $kind
                $seed.items = @($deleted,$creation)
            }
            [IO.File]::WriteAllBytes("$project/src/Created0.txt",$created)
            $body = $seed | ConvertTo-Json -Depth 6 -Compress
            $record = "$store/$key.pending"
            if (Test-Path -LiteralPath $record) { throw "Occupied $kind preview slot" }
            [IO.File]::WriteAllText($record,"$(Get-SaveDigest $body)`n$body")
            $record
        }
        New-SaveProject $editorRoot
        [IO.File]::WriteAllText($first,'原文本',[Text.UTF8Encoding]::new($true))
        [IO.File]::WriteAllText($second,'old')
        $original = (Get-FileHash -LiteralPath $first).Hash
        (Get-Item -LiteralPath $second).IsReadOnly=$true
        $shortcutRoot = "$dir/shortcut"
        if ($SaveBatchLongPath) {
            New-SaveProject $shortcutRoot
            [IO.File]::WriteAllText("$shortcutRoot/src/A.txt",'原文本',[Text.UTF8Encoding]::new($true))
            [IO.File]::WriteAllText("$shortcutRoot/src/B.txt",'old')
            $journalProbe = "$store/$(Get-SaveKey $editorRoot).pending"
            $legacyProbe = $journalProbe + '.' + ('a' * 32) + '.part'
            if ($journalProbe.Length -ge 260 -or $legacyProbe.Length -lt 260) {
                throw "Long-path boundary not established formal=$($journalProbe.Length) legacyTemp=$($legacyProbe.Length)"
            }
            Write-Output "PASS long-path boundary formalJournal=$($journalProbe.Length) legacyTemp=$($legacyProbe.Length) (length-only legacy probe)"
        }
        $saveSteps = if ($SaveBatchLongPath) { 'shortcut','crash','reopen' } else { 'crash','reopen','peer','keep','legacy','probe','commit' }
        foreach ($step in $saveSteps) {
            $preview = $step -in 'probe','commit'
            $workspace = if ($step -eq 'shortcut') { $shortcutRoot } elseif ($preview) { "$dir/$step" } elseif ($step -eq 'legacy') { "$dir/LegacyEditor" } elseif ($step -eq 'peer') { $peer } else { $editorRoot }
            if ($preview -or $step -eq 'legacy') {
                New-SaveProject $workspace
                $previewRecord = New-SaveRecordCopy $workspace $step
                $previewHash = (Get-FileHash -LiteralPath $previewRecord).Hash
                $previewFiles = Get-SaveSnapshot $workspace
            }
            # EditorRecovery draft IDs still use the exact workspace spelling.
            $recoveryDir = "$profileDir/recovery/$(Get-SaveKey $workspace -ExactCase)"
            $signal = "$recoveryDir/$('b' * 32).draft"
            $rejectedSignal = "$recoveryDir/disabled"
            if ($SaveBatchLongPath -and (Test-Path -LiteralPath $rejectedSignal)) { throw 'Occupied recovery signal' }
            [IO.File]::WriteAllText("$workspace/step.txt",$step)
            [IO.File]::WriteAllText("$workspace/phase.txt",'init')
            [IO.File]::WriteAllText("$workspace/ready.txt",'')
            # The outer cleanup may only close a verified Start-Process object.
            $app = $null
            $candidate = Start-Process -FilePath $exe -WindowStyle Hidden -PassThru -WorkingDirectory $workspace -Environment $isolated -RedirectStandardOutput "$dir/$step.log" -RedirectStandardError "$dir/$step.err"
            try {
                $identityClock = [Diagnostics.Stopwatch]::StartNew()
                for ($attempt = 1; $attempt -le 5; $attempt++) {
                    $actual = $candidate.Path
                    $exited = $candidate.HasExited
                    $match = $exited -eq $false -and [string]::Equals($actual,$exe,[StringComparison]::Ordinal)
                    [ordered]@{
                        event='saveIdentity'; step=$step; attempt=$attempt; time=[DateTimeOffset]::Now.ToString('o')
                        pid=$candidate.Id; path=$actual; expected=$exe; hasExited=$exited; matched=$match
                    } | ConvertTo-Json -Compress
                    if ($match) { $app = $candidate; break }
                    if (![string]::IsNullOrEmpty($actual) -or $exited -ne $false -or $attempt -eq 5 -or $identityClock.ElapsedMilliseconds -ge 100) { break }
                    [Threading.Thread]::Sleep(10)
                    if ($candidate.HasExited -ne $false) { break }
                    $candidate.Refresh()
                }
                if (!$app) { throw "Unexpected fixture executable for $step" }
            } finally {
                if (!$app) { $KeepOnFailure = $true }
            }
            $ack = ''
            $phase = 'init'
            $clock=[Diagnostics.Stopwatch]::StartNew()
            while ($clock.ElapsedMilliseconds -lt 35000) {
                if ($step -eq 'crash' -and $ack -eq 'rollback') {
                    # Only the validated Start-Process handle is a kill target, never a process name or tree.
                    while (![IO.File]::Exists("$editorRoot/src/Created0.txt") -and $clock.ElapsedMilliseconds -lt 35000) {
                        [Threading.Thread]::Sleep(1)
                        if ($app.HasExited) { break }
                        try {
                            if ([IO.File]::ReadAllText("$editorRoot/phase.txt").StartsWith('FAIL')) { break }
                        } catch [IO.IOException] { continue }
                    }
                    if ([IO.File]::Exists("$editorRoot/src/Created0.txt") -and ![IO.File]::Exists("$editorRoot/src/Created179.txt") -and !$app.HasExited) {
                        $app.Kill()
                        if (!$app.WaitForExit(6000) -or [IO.File]::Exists("$editorRoot/src/Created179.txt")) { throw 'Missed partial commit' }
                        $phase = 'interrupted'
                        break
                    }
                    throw "No partial commit window $([IO.File]::ReadAllText("$editorRoot/phase.txt"))"
                }
                Start-Sleep -Milliseconds 10
                try {
                    $phase = if ($SaveBatchLongPath -and $ack -eq 'verified' -and [IO.File]::Exists($rejectedSignal) -and
                        [IO.File]::ReadAllText($rejectedSignal) -ceq '1') {
                        'rejected'
                    } elseif (!$SaveBatchLongPath -and [IO.File]::Exists($signal)) {
                        ([IO.File]::ReadAllText($signal).Substring(65) | ConvertFrom-Json).content
                    } else { [IO.File]::ReadAllText("$workspace/phase.txt") }
                } catch [IO.IOException] { continue }
                if ($phase.StartsWith('FAIL')) { throw "$step $phase" }
                if ($phase -eq 'done') { break }
                if ($app.HasExited) { throw "Unexpected exit in $step at $phase" }
                if ($phase -eq 'init' -or $phase -eq $ack) { continue }
                switch ("$step/$phase") {
                    'crash/rollback' {
                        if ((Get-FileHash -LiteralPath $first).Hash -ne $original) { throw 'BOM or source bytes lost on rollback' }
                        (Get-Item -LiteralPath $second).IsReadOnly=$false
                        Write-Output 'PASS read-only second target rolled back the first file byte for byte'
                    }
                    'reopen/verified' {
                        Assert-SaveRecord $journal $validHash
                        Assert-InspectProgress $step $interrupted
                        # Consume this workspace signal before switching to the profile channel.
                        [IO.File]::WriteAllText("$workspace/phase.txt",'init')
                        # Flip one checksum digit only. The body remains a real, parseable interrupted save.
                        $damaged = $valid.Clone()
                        $damaged[0] = if ($damaged[0] -eq 48) { 49 } else { 48 }
                        [IO.File]::WriteAllBytes($journal,$damaged)
                        $badHash = (Get-FileHash -LiteralPath $journal).Hash
                    }
                    'reopen/rejected' {
                        Assert-SaveRecord $journal $badHash
                        if ((Get-SaveSnapshot) -cne $interrupted) { throw 'Damaged record changed targets or stages' }
                        Write-Output 'PASS checksum failure blocked inspect, restore, keep and UI recovery, preserved damaged bytes and all source files'
                        [IO.File]::WriteAllBytes($journal,$valid)
                    }
                    'peer/peer-saved' {
                        Assert-SaveRecord $journal $validHash
                        if ((Get-SaveSnapshot) -cne $beforeKeep) { throw 'Peer save touched original workspace' }
                        $foreign = "$store/$(Get-SaveKey $peer).pending"
                        [IO.File]::Copy($journal,$foreign,$false)
                    }
                    'keep/cancelled' {
                        Assert-SaveRecord $journal $validHash
                        Assert-InspectProgress $step $beforeKeep
                        Write-Output 'PASS keep cancelled with external edit, unsaved input, journal and staged files intact'
                    }
                    'legacy/legacy-cancelled' {
                        Assert-SaveRecord $previewRecord $previewHash
                        if ((Get-SaveSnapshot $workspace) -cne $previewFiles -or
                            (Test-Path -LiteralPath "$store/$(Get-SaveKey $workspace).pending")) { throw 'Legacy cancellation changed files or journal slots' }
                    }
                    default { throw "Unknown save checkpoint $step/$phase" }
                }
                $ack = $phase
                [IO.File]::WriteAllText("$workspace/ready.txt",$ack)
            }
            if ($step -eq 'crash' -and $phase -eq 'interrupted') {
                $records = @(Get-ChildItem -LiteralPath $store -File)
                if ($records.Count -ne 1 -or $records[0].Name -notmatch '^[a-f0-9]{64}\.pending$') { throw 'Expected one interrupted save record' }
                if ($records[0].BaseName -ne (Get-SaveKey $editorRoot)) { throw 'New save did not use the folded Windows key' }
                $journal = $records[0].FullName
                $validHash = (Get-FileHash -LiteralPath $journal).Hash
                Assert-SaveRecord $journal $validHash
                $valid = [IO.File]::ReadAllBytes($journal)
                $interrupted = Get-SaveSnapshot
                $committed = @(Get-ChildItem -LiteralPath "$editorRoot/src" -File -Filter 'Created*.txt')
                $stages = @(Get-ChildItem -LiteralPath "$editorRoot/src" -File -Filter '*.tmp')
                if (!$committed.Count -or !$stages.Count -or $committed.Count + $stages.Count -ne 180) { throw 'Incomplete interrupted file set' }
                $created = [IO.File]::ReadAllBytes("$editorRoot/src/Created0.txt")
                $savedFirst = [IO.File]::ReadAllBytes($first)
                $stage = $stages[0]
                $stageBytes = [IO.File]::ReadAllBytes($stage.FullName)
                if ($SaveBatchLongPath) {
                    if ($journal -cne [IO.Path]::GetFullPath($journalProbe)) { throw 'Unexpected formal journal path' }
                    Write-Output "PASS long-path journal length=$($journal.Length), 180-file interruption trigger=direct wb_lsp_save_batch"
                }
                Write-Output "PASS interrupted isolated PID $($app.Id) with $($committed.Count) created and $($stages.Count) staged"
                continue
            }
            if ($phase -ne 'done') { throw "Save batch timed out in $step at $phase" }
            if (!$app.WaitForExit(6000) -or $app.ExitCode) { throw "Unexpected exit in $step" }
            if ($step -eq 'shortcut') {
                $shortcutEvidence = "$workspace/shortcut-evidence.json"
                if (!(Test-Path -LiteralPath $shortcutEvidence)) { throw 'Missing page shortcut evidence' }
                $shortcutReport = Get-Content -LiteralPath $shortcutEvidence -Raw | ConvertFrom-Json
                if ($shortcutReport.saveCalls -ne 1 -or !$shortcutReport.receiptOk -or !$shortcutReport.defaultPrevented -or
                    $shortcutReport.dispatchReturned -ne $false -or $shortcutReport.key -cne 'Ctrl+Shift+S' -or
                    $shortcutReport.mechanism -ne 'page KeyboardEvent, no system keyboard') {
                    throw "Invalid page shortcut evidence $($shortcutReport | ConvertTo-Json -Compress)"
                }
                $hashA = (Get-FileHash -LiteralPath "$workspace/src/A.txt").Hash
                $hashB = (Get-FileHash -LiteralPath "$workspace/src/B.txt").Hash
                if ($hashA -ne (Get-SaveDigest "`u{FEFF}快捷保存 A") -or $hashB -ne (Get-SaveDigest '快捷保存 B') -or
                    (Get-ChildItem -LiteralPath "$workspace/src" -Filter '*.tmp' -Force) -or
                    (Get-ChildItem -LiteralPath $store -File -Force)) { throw 'Shortcut file bytes or cleanup mismatch' }
                $shortcutReport | ConvertTo-Json -Compress
                Write-Output "PASS long-path ordinary related save through page Ctrl+Shift+S binding SHA256 A=$hashA B=$hashB"
            } elseif ($step -eq 'legacy') {
                if ($ack -ne 'legacy-cancelled' -or (Get-FileHash -LiteralPath "$workspace/src/A.txt").Hash -ne $original -or
                    (Test-Path -LiteralPath "$workspace/src/Created0.txt") -or (Test-Path -LiteralPath $previewRecord) -or
                    (Test-Path -LiteralPath "$store/$(Get-SaveKey $workspace).pending")) { throw 'Legacy fallback failed to restore original bytes or retire record' }
                Write-Output 'PASS exact-case legacy journal without kind, cancelled then restored via editor command, BOM and creation verified'
            } elseif ($preview) {
                Assert-SaveRecord $previewRecord $previewHash
                if ((Get-SaveSnapshot $workspace) -cne $previewFiles -or (Test-Path -LiteralPath "$workspace/src/A.txt")) {
                    throw "$step preview or cancellation changed disk files"
                }
                Write-Output "PASS UI only, simulated $step journal, category and deletion warning, cancelled restore and keep, input and disk preserved"
            } elseif ($step -eq 'reopen') {
                if ($ack -ne 'rejected' -or [IO.File]::ReadAllText($first) -ne '退出保存' -or [IO.File]::ReadAllText($second) -ne '继续输入') { throw 'Wrong files after save on exit' }
                if ((Get-ChildItem -LiteralPath "$editorRoot/src" -Filter '*.tmp') -or (Get-ChildItem -LiteralPath "$editorRoot/src" -Filter 'Created*.txt') -or (Get-ChildItem -LiteralPath $store -File)) { throw 'Unclean batch recovery' }
                Write-Output 'PASS restart, stale restore/keep and external change rejection, group restore, lost receipt with typing and save on exit'
                if ($SaveBatchLongPath) {
                    if ((Test-Path -LiteralPath $rejectedSignal) -or
                        (Get-FileHash -LiteralPath $first).Hash -ne (Get-SaveDigest "`u{FEFF}退出保存") -or
                        (Get-FileHash -LiteralPath $second).Hash -ne (Get-SaveDigest '继续输入')) { throw 'Long-path restart bytes or recovery signal mismatch' }
                    Write-Output 'PASS long-path restart exact bytes, no recovery signal, pending journal, creations or stages'
                    continue
                }
                # Replay only one committed and one staged creation. No second large save or forced exit.
                [IO.File]::WriteAllBytes($journal,$valid)
                [IO.File]::WriteAllBytes("$editorRoot/src/Created0.txt",$created)
                [IO.File]::WriteAllBytes($stage.FullName,$stageBytes)
                [IO.File]::WriteAllText($first,"external 修改`r`n",[Text.UTF8Encoding]::new($true))
                $beforeKeep = Get-SaveSnapshot
                $afterKeep = Get-SaveSnapshot -WithoutStages
                New-SaveProject $peer
                [IO.File]::WriteAllText("$peer/src/A.txt",'peer original')
            } elseif ($step -eq 'peer') {
                Assert-SaveRecord $journal $validHash
                Assert-SaveRecord $foreign $validHash
                if ((Get-SaveSnapshot) -cne $beforeKeep -or [IO.File]::ReadAllText("$peer/src/A.txt") -ne 'peer saved') { throw 'Cross-project recovery changed source files' }
                Write-Output 'PASS shared profile, independent peer save, wrong active root and misplaced intact journal rejected'
            } else {
                Assert-SaveRecord $foreign $validHash
                if ($ack -ne 'cancelled' -or (Get-SaveSnapshot) -cne $afterKeep -or [IO.File]::Exists($journal) -or
                    @(Get-ChildItem -LiteralPath $store -File).Count -ne 1 -or [IO.File]::ReadAllText("$peer/src/A.txt") -ne 'peer saved') { throw 'Keep changed targets or left the wrong journal' }
                Write-Output 'PASS keep confirmed, removed only own journal and stage, preserved unsaved input, external BOM/CRLF, committed creation and peer'
            }
        }
        $result=0
        exit 0
    }
    if ($PreviewColdStart) {
        $previewSdk = (Resolve-Path -LiteralPath 'bin/sdk').Path
        $isolated.ZAN_HOME = $isolated.ZAN_SDK_PATH = $previewSdk
        $isolated.ZAN_TOOLCHAIN_DIR = "$previewSdk/toolchain"
        $isolated.ZAN_STDLIB_DIR = "$previewSdk/stdlib"
        $isolated.ZAN_PACKAGES_PATH = "$previewSdk/packages"
        $isolated.ZANC_PATH = (Resolve-Path -LiteralPath "$previewSdk/toolchain/zanc.exe").Path
        $isolated.ZAN_LSP_PATH = (Resolve-Path -LiteralPath "$previewSdk/toolchain/zan-lsp.exe").Path
        $isolated.ZAN_BUILD_CACHE = '0'
        $isolated.ZAN_RUNTIME_CACHE_DIR = (New-Item -ItemType Directory -Path "$dir/.test/rt_cache").FullName
        $testWeb = (New-Item -ItemType Directory -Path "$dir/.test/web").FullName
        $index = [IO.File]::ReadAllText((Resolve-Path 'web/index.html')).Replace('</body>','<script src="preview.js"></script></body>')
        [IO.File]::WriteAllText("$testWeb/index.html",$index)
        Copy-Item -LiteralPath "$PSScriptRoot/editor.preview.js" -Destination "$testWeb/preview.js"
        $isolated.ZAN_WEBROOT = $testWeb
        if (!('WindowSampler' -as [type])) { Add-Type -Path "$PSScriptRoot/WindowSampler.cs" }
        Write-Output "PreviewColdStart host=$((Get-FileHash -LiteralPath "$appDir/ZanAgent.exe").Hash) assets=$((Get-FileHash -LiteralPath "$appDir/web_assets.bin").Hash) compiler=$((Get-FileHash -LiteralPath $isolated.ZANC_PATH).Hash)"
        $app = Start-Process -FilePath "$appDir/ZanAgent.exe" -WindowStyle Hidden -PassThru -WorkingDirectory $dir -Environment $isolated -RedirectStandardOutput "$dir/out.log" -RedirectStandardError "$dir/err.log"
        & "$PSScriptRoot/editor.preview.ps1" -Application $app -Root $dir -Compiler $isolated.ZANC_PATH
        $result = 0
        exit 0
    }
    if ($ExitGuard -or $ExitDuringPreview) {
        $testWeb = "$dir/.test/web"
        New-Item -ItemType Directory -Path $testWeb | Out-Null
        $exitMode = if ($ExitDuringPreview) { 'ExitDuringPreview' } else { 'ExitGuard' }
        $scripts = if ($ExitDuringPreview) { '<script src="exit.js" data-exit-during-preview></script>' }
                   else { '<script src="design-check.js"></script><script src="exit.js"></script>' }
        $index = [IO.File]::ReadAllText((Resolve-Path 'web/index.html')).Replace('</body>',"$scripts</body>")
        [IO.File]::WriteAllText("$testWeb/index.html",$index)
        if ($ExitGuard) { Copy-Item -LiteralPath 'tests/editor.designer.js' -Destination "$testWeb/design-check.js" }
        Copy-Item -LiteralPath 'tests/editor.exit.js' -Destination "$testWeb/exit.js"
        if ($UseWebSource) { Get-ChildItem -LiteralPath web -File | Where-Object Name -ne 'index.html' | Copy-Item -Destination $testWeb }
        $isolated.ZAN_WEBROOT = $testWeb
        if ($ExitDuringPreview) {
            $isolated.ZAN_RUNTIME_CACHE_DIR = (New-Item -ItemType Directory -Path "$dir/.test/rt_cache").FullName
            $isolated.ZAN_BUILD_CACHE = '0'
            $checkout = "$dir/src/Checkout.zan"
            $originalHash = (Get-FileHash -LiteralPath $checkout).Hash
            $expected = [IO.File]::ReadAllText($checkout) + "`r`n// review`r`n// saved before exit"
            $expectedHash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($expected)))
            $peers = Get-FileHash -LiteralPath "$dir/src/App.zan","$dir/src/Invoice.zan","$dir/zan.proj"
            $tools = @()
        }
        $source = "$dir/src/App.zan"
        $initial = [IO.File]::ReadAllText($source)
        $stamp = [IO.File]::GetLastWriteTimeUtc($source)
        # Sample WM_NULL on the existing background helper. Process.Responding can block the polling loop.
        if (!('WindowSampler' -as [type])) { Add-Type -Path (Resolve-Path 'tests/WindowSampler.cs').Path }
        $exitTrace = @{ lastPhase=''; nextSample=0; sampler=$null }
        function Write-ExitGuardSample([string]$event) {
            try {
                $ms = $clock.ElapsedMilliseconds
                $exited = $app.HasExited
                $window = $false
                if (!$exited) {
                    $view = [Diagnostics.Process]::GetProcessById($app.Id)
                    try { $window = $view.StartTime -eq $app.StartTime -and $view.MainWindowHandle -ne [IntPtr]::Zero }
                    finally { $view.Dispose() }
                }
                $previewAlive = $shutdownCompiler -and !$shutdownCompiler.HasExited
                $recoveryDir = "$dir/.test/localdata/ZanWorkbench/recovery"
                $drafts = if ([IO.Directory]::Exists($recoveryDir)) { [IO.Directory]::GetFiles($recoveryDir,'*.draft',[IO.SearchOption]::AllDirectories).Length } else { 0 }
                if ($ExitDuringPreview) {
                    $lspCount = @($tools | Where-Object { !$_.HasExited -and $_.ProcessName -eq 'zan-lsp' }).Count
                } else {
                    $lspCount = @(Get-Process -Name zan-lsp -ErrorAction SilentlyContinue | Where-Object {
                        $_.Path -and $_.Path.StartsWith("$dir\",[StringComparison]::OrdinalIgnoreCase) -and $_.StartTime -ge $app.StartTime
                    }).Count
                }
                # Allow atomic replacement even if the editor saves during this observation.
                $sourceFile = [IO.File]::Open("$dir/src/Checkout.zan",'Open','Read',([IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete))
                try {
                    $reader = [IO.StreamReader]::new($sourceFile)
                    try { $saved = $reader.ReadToEnd().Contains('saved before exit') } finally { $reader.Dispose() }
                } finally { $sourceFile.Dispose() }
                $sampler = $exitTrace.sampler
                $code = if ($exited) { $app.ExitCode } else { 'pending' }
                Write-Output "$exitMode host ms=$ms event=$event exited=$exited code=$code window=$window saved=$saved drafts=$drafts lsp=$lspCount compiler=$previewAlive wmSamples=$($sampler.Samples) wmTimeouts=$($sampler.Timeouts) wmMaxMs=$($sampler.MaxReplyMs) wmApiTimeouts=$($sampler.ApiTimeouts) wmLiveFailures=$($sampler.LiveFailures) wmInvalid=$($sampler.InvalidSamples)"
            } catch { Write-Output "$exitMode host ms=$ms event=$event sample-unavailable=$($_.Exception.GetType().Name)" }
        }
        $app = Start-Process -FilePath "$appDir/ZanAgent.exe" -WindowStyle Hidden -PassThru -WorkingDirectory $dir -Environment $isolated -RedirectStandardOutput "$dir/out.log" -RedirectStandardError "$dir/err.log"
        $clock = [Diagnostics.Stopwatch]::StartNew()
        $sent = $changed = $refreshed = $clean = $false
        $confirmedPreview = ''
        $shutdownCompiler = $null
        $exitTrace.sampler = [WindowSampler]::new($app.Id)
        while (!$app.HasExited -and $clock.ElapsedMilliseconds -lt 45000) {
            Start-Sleep -Milliseconds 80
            if (!(Test-Path "$dir/phase.txt")) { continue }
            try { $phase = [IO.File]::ReadAllText("$dir/phase.txt") }
            catch [System.IO.IOException] {
                # The WebView fixture can be writing the next phase during this poll.
                if (($_.Exception.GetBaseException().HResult -band 0xffff) -ne 32) { throw }
                continue
            }
            if ($phase.StartsWith('FAIL')) {
                Get-Content -LiteralPath "$dir/out.log" | Where-Object { $_ -match 'watch:|dev webRoot:' } | Select-Object -Last 6
                throw $phase
            }
            if ($phase -match '^(compiler|window|released|shutdown) (\d+)$' -and $phase -ne $confirmedPreview) {
                $stage = $Matches[1]
                $child = Get-Process -Id ([int]$Matches[2]) -ErrorAction SilentlyContinue
                $owned = Get-ChildItem -LiteralPath "$dir/.test/tool temp" -Directory -Filter 'zan-agent-*'
                if ($stage -eq 'released') {
                    if ($child -or $owned) { throw "Preview not cleaned up after $phase" }
                } else {
                    $expectedName = if ($stage -eq 'window') { 'Retry_preview' } else { 'zanc' }
                    if ($child.ProcessName -ne $expectedName -or !$owned) { throw "Missing isolated preview process $phase" }
                    if ($stage -eq 'shutdown') {
                        $shutdownCompiler = $child
                        if ($ExitDuringPreview) {
                            # Bind the reported PID to this host and its generated preview, not a concurrent build.
                            $children = Get-CimInstance Win32_Process -Filter "ParentProcessId=$($app.Id) AND (Name='zanc.exe' OR Name='zan-lsp.exe')"
                            $compiler = $children | Where-Object ProcessId -eq $child.Id
                            $command = ([string]$compiler.CommandLine).Replace('/','\')
                            $previewDirs = @($owned | Where-Object { $command.Contains($_.FullName,[StringComparison]::OrdinalIgnoreCase) })
                            if (!$compiler -or $child.StartTime -lt $app.StartTime -or $previewDirs.Count -ne 1 -or
                                $command -notlike '*_preview.exe*' -or $child.HasExited) { throw 'Preview PID does not identify this fixture compiler' }
                            $tools = @($children | ForEach-Object { Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue } |
                                Where-Object { $_.StartTime -ge $app.StartTime -and !$_.HasExited })
                            if ((Get-FileHash -LiteralPath $checkout).Hash -ne $originalHash) { throw 'Checkout saved before close confirmation' }
                            Write-Output "$exitMode host ms=$($clock.ElapsedMilliseconds) ownedCompiler=$($child.Id) tools=$($tools.Count)"
                        }
                    }
                }
                [IO.File]::WriteAllText("$dir/confirmed.txt",$phase)
                $confirmedPreview = $phase
            }
            if ($phase -ne $exitTrace.lastPhase) {
                $exitTrace.lastPhase = $phase
                if ($phase -match '^(clean|dirty|watch|replace|done|(compiler|window|released|shutdown) [0-9]+)$') {
                    Write-Output "$exitMode host ms=$($clock.ElapsedMilliseconds) phase=$phase"
                }
            }
            if ($shutdownCompiler -and $clock.ElapsedMilliseconds -ge $exitTrace.nextSample) {
                $exitTrace.nextSample = $clock.ElapsedMilliseconds + 1000
                Write-ExitGuardSample 'closing'
            }
            if ($phase -eq 'clean' -and !$clean) {
                [IO.File]::AppendAllText("$testWeb/index.html","`n<!-- clean reload -->")
                $clean = $true
            }
            if ($phase -eq 'dirty' -and !$sent) {
                $app.Refresh()
                if (!$app.CloseMainWindow()) { throw 'Could not send system close' }
                $sent = $true
            }
            if ($phase -eq 'watch' -and !$refreshed) {
                [IO.File]::AppendAllText("$testWeb/index.html","`n<!-- isolated hot reload check -->")
                $refreshed = $true
            }
            if ($phase -eq 'replace' -and !$changed) {
                [IO.File]::WriteAllText($source,$initial.Replace('Pay(3)','Pay(7)'))
                [IO.File]::SetLastWriteTimeUtc($source,$stamp)
                [IO.File]::WriteAllText("$dir/changed.txt",'ready')
                $changed = $true
            }
        }
        if (($ExitGuard -and (!$clean -or !$sent -or !$changed -or !$refreshed)) -or !$app.HasExited -or $app.ExitCode -or [IO.File]::ReadAllText("$dir/phase.txt") -ne 'done') { throw "Unexpected close or timeout during $phase" }
        if ($ExitGuard) {
            if ([IO.File]::ReadAllText($source) -ne $initial.Replace('Pay(3)','Pay(7)') -or [IO.File]::ReadAllText("$dir/src/Checkout.zan") -notmatch 'saved before exit') { throw 'Wrong files after exit' }
            $code = [IO.File]::ReadAllText("$dir/src/OrderForm.zan")
            if ($code -notmatch 'KeepBusiness' -or ([regex]::Matches($code,'void OnSubmit\(')).Count -ne 1 -or [IO.File]::ReadAllText("$dir/src/OrderForm.html") -notmatch '提交订单') { throw 'Designer files did not survive exit' }
        }
        if (Get-ChildItem "$dir/src" -Filter '*.tmp') { throw 'Unexpected temporary files after save' }
        if (!$shutdownCompiler -or !$shutdownCompiler.HasExited -or
            (Get-ChildItem -LiteralPath "$dir/.test/tool temp" -Directory -Filter 'zan-agent-*')) { throw 'Preview not released on application exit' }
        if ($ExitDuringPreview) {
            if ((Get-FileHash -LiteralPath $checkout).Hash -ne $expectedHash -or
                @(Get-ChildItem -LiteralPath "$dir/src" -File -Recurse -Force).Count -ne 3) { throw 'Unexpected Checkout bytes or extra source files' }
            foreach ($peer in $peers) {
                if ((Get-FileHash -LiteralPath $peer.Path).Hash -ne $peer.Hash) { throw 'Unrelated project file changed' }
            }
            if (Get-ChildItem -LiteralPath "$dir/.test/localdata/ZanWorkbench" -Filter '*.draft' -File -Recurse) { throw 'Recovery copy left after saving Checkout' }
            if ($tools | Where-Object { !$_.HasExited }) { throw 'Fixture tool still running after natural exit' }
            Write-Output "PASS ExitDuringPreview attachment, message, cancellation, selection, recovery draft, live compiler, Checkout bytes=$((Get-Item -LiteralPath $checkout).Length), natural exit and tool cleanup"
            $result = 0
            exit 0
        }
        Write-Output 'PASS preview compiler and running process cancellation, cleanup on stop and shutdown, stale stop, retry, compiler diagnostics, normal and abnormal exit'
        Write-Output 'PASS designer preflight, paired conflict rejection, retry, updated tabs, project isolation, undo, new files and post-exit disk verification'
        Write-Output 'PASS system close cancellation, guarded hot reload, same-time conflict, delete/recreate, stale overwrite, queued saves, lost acknowledgement, attachment, draft, title close and saved file after exit'
        $result = 0
        exit 0
    }
    if ($NativeTabs) {
        $isolated.ZAN_DEV_PORT = $isolated.LLM_MODEL = ''
        $isolated.ZAN_KNOWLEDGE_PATH = "$tabsSdk/knowledge/symbols.json"
        $isolated.ZAN_RUNTIME_CACHE_DIR = (New-Item -ItemType Directory -Path "$dir/.test/rt_cache").FullName
        $isolated.ZAN_BUILD_CACHE = '0'
        $originals = @(Get-ChildItem -LiteralPath "$dir/src" -Recurse -File | Get-FileHash)
        if ($originals.Count -ne 24) { throw 'Expected 24 native tab sources' }
        $testWeb = (New-Item -ItemType Directory -Path "$dir/.test/web").FullName
        if ($NativeRecentTabs) {
            # The probe can publish to the same file on either side of the real workspace switch.
            New-Item -ItemType Directory -Path "$dir/next/src" | Out-Null
            Set-Content -LiteralPath "$dir/next/zan.proj" -Encoding utf8 -Value @('name = Next','type = console','entry = src/Checkout.zan')
            Set-Content -LiteralPath "$dir/next/src/Checkout.zan" -Encoding utf8 -Value 'class NextCheckout { public static void Main() {} }'
            Set-Content -LiteralPath "$dir/next/src/Invoice.zan" -Encoding utf8 -Value 'class NextInvoice {}'
            [IO.File]::WriteAllText("$dir/next/timing.json", '{}')
            $originals += @(Get-ChildItem -LiteralPath "$dir/next/src" -File | Get-FileHash)
            if ($originals.Count -ne 26) { throw 'Expected both recent tab workspaces' }
            Copy-Item -LiteralPath 'tests/editor.native-recent-tabs.js' -Destination "$testWeb/native-tabs.js"
        } else {
            Copy-Item -LiteralPath 'tests/editor.native-tabs.js' -Destination "$testWeb/native-tabs.js"
        }
    }
    if ($Responsiveness -or $ColdStarts -or $SoakMinutes -or $NativeTabs) {
        if (!$NativeTabs) {
            $testWeb = "$dir/.test/web"
            New-Item -ItemType Directory -Path $testWeb,"$dir/notes" | Out-Null
            $noteBody = "Ordinary example text for full workspace search.`n" * 100
            foreach ($i in 1..1500) { [IO.File]::WriteAllText("$dir/notes/doc$i.md", ("# Doc $i`n" + $noteBody)) }
        }
        [IO.File]::WriteAllText("$dir/timing.json", '{}')
        if ($SoakMinutes -or $NativeTabs) {
            # Only the probes and packaged entry page are loose files, never product JS.
            if ($SoakMinutes) { Copy-Item -LiteralPath 'tests/editor.soak.js' -Destination "$testWeb/measure.js" }
            if ($SoakDiagnostics) {
                Copy-Item -LiteralPath 'tests/editor.soak-diagnostics.js' -Destination "$testWeb/soak-diagnostics.js"
            }
            if ($SoakPreviewReuse) {
                Copy-Item -LiteralPath 'tests/editor.soak-preview-reuse.js' -Destination "$testWeb/soak-preview-reuse.js"
            }
            $inject = @"
const fs = require('node:fs'), dir = process.argv[1];
const pack = fs.readFileSync(dir+'/bin/web_assets.bin');
if (!fs.readFileSync(dir+'/bin/ZanAgent.exe').includes(pack)) throw Error('EXE and resource pack differ');
const blob = pack.map(b => b ^ 165), tag = '<script src="zan-bridge.js">';
const at = blob.indexOf(tag), start = blob.lastIndexOf('<!DOCTYPE html>',at), end = blob.indexOf('</html>',at);
if (at<0 || at!==blob.lastIndexOf(tag) || start<0 || end<0) throw Error('Packaged entry not found');
const fixture = require('node:path').basename(dir), diagnostics = process.argv[2] === '1';
if (!/^zan-project-check-[a-f0-9]{32}$/.test(fixture)) throw Error('Invalid soak fixture');
const marker = ' data-fixture="'+fixture+'"';
const minimap = process.argv[5] === '1' ? ' data-minimap-off="1"' : '';
const follow = process.argv[6] === '1' ? ' data-follow-off="1"' : '';
const arm = (process.argv[7] || '').toLowerCase();
if (arm && !['original','keepsize'].includes(arm)) throw Error('Invalid preview layout');
const layout = arm ? ' data-preview-layout="'+arm+'"' : '';
const probe = diagnostics ? '<script src="soak-diagnostics.js"'+marker+minimap+follow+layout+'></script>' : '';
const reuse = diagnostics && process.argv[3] === '1' ? '<script src="soak-preview-reuse.js"'+marker+'></script>' : '';
const html = blob.toString('utf8',start,end+7), tabs = process.argv[4] === '1';
if (tabs && !html.includes('id="btnOpenTabs"')) throw Error('Packaged entry lacks the open tabs list');
const script = tabs ? '<script src="native-tabs.js"'+marker+' data-root="'+encodeURIComponent(dir)+'"></script>' :
  probe+reuse+'<script src="measure.js"'+marker+(diagnostics ? ' data-diagnostics="1"' : '')+'></script>';
fs.writeFileSync(dir+'/.test/web/index.html',html.replace(tag,script+tag));
"@
            node -e $inject $dir ([int]$SoakDiagnostics.IsPresent) ([int]$SoakPreviewReuse.IsPresent) ([int]$NativeTabs.IsPresent) ([int]$SoakMinimapOff.IsPresent) ([int]$SoakFollowOff.IsPresent) ([string]$SoakPreviewLayout)
            if ($LASTEXITCODE) { throw 'Cannot instrument embedded entry' }
            $sourceHash = (Get-FileHash -LiteralPath "$dir/src/App.zan").Hash
        } else {
            $index = (Get-Content -LiteralPath 'web/index.html' -Raw).Replace('</body>','<script src="measure.js"></script></body>')
            if ($ColdStarts) { $index = $index.Replace('<script src="measure.js"','<script data-cold="1" src="measure.js"') }
            [IO.File]::WriteAllText("$testWeb/index.html", $index)
            Copy-Item -LiteralPath 'tests/editor.measure.js' -Destination "$testWeb/measure.js"
            if ($UseWebSource) { Get-ChildItem -LiteralPath web -File | Where-Object Name -ne 'index.html' | Copy-Item -Destination $testWeb }
        }
        $isolated.ZAN_WEBROOT = $testWeb
    }
    if ($ColdStarts) {
        if ($PortConflict) {
            # Hold a loopback port exclusively throughout navigation. No other process is touched.
            for ($try=0; $try -lt 20; $try++) {
                $port = Get-Random -Minimum 45000 -Maximum 60000
                $occupied = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,$port)
                $occupied.ExclusiveAddressUse = $true
                try { $occupied.Start(); break } catch { $occupied.Stop(); $occupied=$null }
            }
            if (!$occupied) { throw 'Failed to reserve the fixture port' }
            $isolated.ZAN_DEV_PORT = [string]$port
        }
        $stalls = 0
        for ($round=1; $round -le $ColdStarts; $round++) {
            [IO.File]::WriteAllText("$dir/timing.json", '{}')
            $app = Start-Process -FilePath "$appDir/ZanAgent.exe" -WindowStyle Hidden -PassThru -WorkingDirectory $dir -Environment $isolated -RedirectStandardOutput "$dir/out.log" -RedirectStandardError "$dir/err.log"
            $sampler = [WindowSampler]::new($app.Id)
            try {
                $clock = [Diagnostics.Stopwatch]::StartNew()
                $ready = $false
                $serverMs = -1
                $info = $null
                while ($clock.ElapsedMilliseconds -lt 35000) {
                    Start-Sleep -Milliseconds 100
                    try { $info = [IO.File]::ReadAllText("$dir/timing.json") | ConvertFrom-Json } catch { continue }
                    if ($serverMs -lt 0 -and (Select-String -LiteralPath "$dir/out.log" -Pattern 'dev server:' -Quiet -ErrorAction SilentlyContinue)) { $serverMs = $clock.ElapsedMilliseconds }
                    if ($app.HasExited -and $info.phase -ne 'done') { break }
                    if ($info.phase -eq 'done') {
                        $ready = $info.native -and $info.editorReady -and !$info.error
                        break
                    }
                }
            } finally { $sampler.Dispose() }
            $pump = "serverMs=$serverMs scriptMs=$($info.scriptMs) workspaceMs=$($info.workspaceMs) openMs=$($info.openMs) windowMs=$($info.windowMs) firstReplyMs=$($sampler.FirstReplyMs) samples=$($sampler.Samples) timeouts=$($sampler.Timeouts) slowReplies200ms=$($sampler.SlowReplies) longestOverBudgetRun=$($sampler.LongestRun) firstTimeoutAt=$($sampler.FirstTimeoutAt) peakAt=$($sampler.PeakAt) peakElapsedMs=$($sampler.PeakElapsedMs) peakMs=$($sampler.MaxReplyMs)"
            if (!$ready) { throw "Cold start $round failed $pump $(Get-Content -LiteralPath "$dir/err.log" -Tail 3 -ErrorAction SilentlyContinue) $([IO.File]::ReadAllText("$dir/timing.json"))" }
            if ($PortConflict) {
                $log = Get-Content -LiteralPath "$dir/out.log" -Raw
                if (!$log.Contains("port unavailable, retrying: $port") -or $log.Contains("dev server: http://127.0.0.1:$port/")) { throw 'Missing automatic fallback from occupied port' }
                Write-Output "PASS rejected occupied port $port and navigated to a new listener"
            }
            $readyMs = $clock.ElapsedMilliseconds
            [IO.File]::WriteAllText("$dir/timing.json", 'close')
            if (!$app.WaitForExit(5000)) { $app.Kill($true); $app.WaitForExit(); throw 'Window failed to close via title bar command' }
            if ($app.ExitCode -ne 0) { throw "Window exit $($app.ExitCode) $([IO.File]::ReadAllText("$dir/err.log"))" }
            $outcome = 'PASS'
            if ($sampler.Samples -lt 10 -or $sampler.LongestRun -ge 2) { $stalls++; $outcome='FAIL' }
            Write-Output "$outcome cold start $round, WebView2 opened src/App.zan and listed doc1500 in $readyMs ms, close=$($clock.ElapsedMilliseconds-$readyMs)ms $pump"
        }
        if ($stalls) { throw "Window sample check failed in $stalls of $ColdStarts starts" }
        $result = 0
        exit 0
    }
    if ($diskMode -and (Get-Process -Name ZanAgent -ErrorAction SilentlyContinue)) {
        throw 'Another ZanAgent is running. Disk tree tests need an exclusive run.'
    }
    if ($DiskTreeCompatibility) {
        # A separate, untimed workspace keeps these names and extra directories out of the benchmark.
        $docs = '文档 & notes [A]'
        $empty = "$docs/空目录 #1"
        $leaf = "O'Brien + 50% #示例.md"
        $childProject = '模块 + B'
        $null = [IO.Directory]::CreateDirectory("$dir/$empty")
        $null = [IO.Directory]::CreateDirectory("$dir/$childProject")
        [IO.File]::WriteAllText("$dir/$docs/$leaf", "# 清单`n")
        [IO.File]::WriteAllText("$dir/$childProject/zan.proj", "name = Child`ntype = console`n")
    }
    # The development server prints its session URL. Diagnostics only collect the structured report.
    $appLogs = @{}
    if (!$DiskTreeDiagnostics) {
        $appLogs = @{RedirectStandardOutput="$dir/out.log";RedirectStandardError="$dir/err.log"}
    }
    $app = Start-Process -FilePath "$appDir/ZanAgent.exe" -WindowStyle Hidden -PassThru -WorkingDirectory $dir -Environment $isolated @appLogs
    if ($SoakMinutes -or $NativeTabs) {
        # The page publishes a complete JSON object by rename. On Windows an open
        # reader can prevent overwrite even with Delete sharing. Query the parent
        # directory, not FileInfo.Refresh() on the target, until the short ASCII
        # marker ({} or next:N) has been replaced by the longer report.
        $timing = "$dir/timing.json"
        $timingDir = [IO.DirectoryInfo]::new($dir)
        if ($NativeRecentTabs) {
            $timing = "$dir/next/timing.json"
            $timingDir = [IO.DirectoryInfo]::new("$dir/next")
        }
        $timingOptions = [IO.FileStreamOptions]::new()
        $timingOptions.Share = [IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete
        function Read-FixtureTiming([int]$markerBytes) {
            $entry = $timingDir.GetFiles('timing.json')[0]
            if (!$entry -or $entry.Length -eq $markerBytes) { return }
            $reader = [IO.StreamReader]::new($timing, $timingOptions)
            try { return $reader.ReadToEnd() } finally { $reader.Dispose() }
        }
        # CIM is optional for Soak. Follow only WebView2 descendants of this host.
        # Keep creation times to distinguish recycled PIDs during shutdown.
        $webViewIds = @{}
        function Get-SoakWebView {
            try {
                $rows = @(Get-CimInstance -ClassName Win32_Process -Filter "Name='msedgewebview2.exe'" -OperationTimeoutSec 3 `
                    -Property ProcessId,ParentProcessId,CreationDate,WorkingSetSize,PrivatePageCount,HandleCount)
            } catch { return @{available=$false; reason=$_.Exception.GetType().Name} }
            $parents = @{}; $parents[[int]$app.Id] = $app.StartTime
            $tree = [Collections.Generic.List[object]]::new()
            do {
                $before = $tree.Count
                foreach ($row in $rows) {
                    $child = [int]$row.ProcessId
                    $parent = [int]$row.ParentProcessId
                    if ($parents.ContainsKey($child) -or !$parents.ContainsKey($parent) -or
                        $row.CreationDate -lt $parents[$parent]) { continue }
                    $parents[$child] = $webViewIds[$child] = $row.CreationDate
                    $tree.Add([ordered]@{pid=$child; parent=$parent; workingSetBytes=$row.WorkingSetSize
                        privateBytes=$row.PrivatePageCount; handles=$row.HandleCount})
                }
            } while ($tree.Count -gt $before)
            if (!$tree.Count) { return @{available=$false; reason='no-descendants'} }
            $ws = $privateBytes = $handles = 0L
            foreach ($member in $tree) {
                $ws += $member.workingSetBytes; $privateBytes += $member.privateBytes; $handles += $member.handles
            }
            return [ordered]@{available=$true; workingSetBytes=$ws; privateBytes=$privateBytes; handles=$handles; processes=$tree}
        }
    }
    if ($NativeTabs) {
        if ($app.Path -ne [IO.Path]::GetFullPath("$appDir/ZanAgent.exe")) { throw 'Unexpected native tab host' }
        $clock = [Diagnostics.Stopwatch]::StartNew()
        $report = $null
        while (!$app.HasExited -and $clock.Elapsed.TotalSeconds -lt 90) {
            Start-Sleep -Milliseconds 100
            try { $raw = Read-FixtureTiming 2 } catch [IO.IOException] { continue }
            if ($null -eq $raw) { continue }
            $report = $raw | ConvertFrom-Json -ErrorAction Stop
            break
        }
        if (!$app.HasExited) { $views = Get-SoakWebView }
        if ($NativeRecentTabs) {
            Write-Output ($report | ConvertTo-Json -Depth 5 -Compress)
            $complete = $report.input -ceq 'page-events' -and $report.trusted -is [bool] -and !$report.trusted -and
                $report.opened -eq 4 -and $report.toggle -and $report.cycle -and $report.reverse -and
                $report.escape -and $report.blur -and $report.undo -and $report.rootCancel
        } else { $complete = $report.opened -eq 24 -and $report.remaining -eq 21 }
        if ($app.HasExited -or $report.stage -cne 'done' -or $report.status -cne 'ready' -or !$report.native -or
            $report.errors -ne 0 -or !$complete) {
            $stage = if ($report.stage -cmatch '^[a-z-]{1,40}$') { $report.stage } else { 'no-report' }
            throw "Native tabs failed, exited or timed out at $stage"
        }
        if (!$views.available -or !(Test-Path -LiteralPath "$dir/.test/localdata/ZanGui/WebView2" -PathType Container)) {
            throw 'Missing isolated WebView2 process tree or profile'
        }
        Write-Output "$nativeMode host=$((Get-FileHash -LiteralPath $app.Path).Hash) assets=$((Get-FileHash -LiteralPath "$appDir/web_assets.bin").Hash)"
        if (!$NativeRecentTabs) { Write-Output ($report | ConvertTo-Json -Compress) }
        for ($i=0; ; $i++) {
            try { [IO.File]::WriteAllText($timing,'close'); break }
            catch [IO.IOException] { if ($i -ge 10) { throw }; Start-Sleep -Milliseconds 20 }
        }
        if (!$app.WaitForExit(6000) -or $app.ExitCode -ne 0) { throw 'Native tabs failed to close normally' }
        foreach ($file in $originals) {
            if ((Get-FileHash -LiteralPath $file.Path).Hash -ne $file.Hash) { throw 'Native tab source bytes changed' }
        }
        $result = 0
        exit 0
    }
    if ($SoakMinutes) {
        function Write-SoakRecord($record) { $record | ConvertTo-Json -Depth 10 -Compress }
        $clock = [Diagnostics.Stopwatch]::StartNew()
        $sampler = [WindowSampler]::new($app.Id)
        $steady = [Diagnostics.Stopwatch]::new()
        $round = 0; $completed = 0; $stalls = 0; $samples = 0; $seenDocs = [Collections.Generic.HashSet[int]]::new()
        # Compare disjoint groups at the same point after idle. No memory threshold
        # or leak verdict. Hold only the first and most recent five steady rounds.
        $first = [Collections.Generic.List[object]]::new()
        $last = [Collections.Generic.Queue[object]]::new()
        function Get-SoakMedians($group) {
            $summary = [ordered]@{}
            foreach ($key in 'round','workMs','searchMs','gapMs','workingSet','privateBytes','handles','webWorkingSet','webPrivateBytes','webHandles') {
                $values = @($group | ForEach-Object { $_[$key] } | Sort-Object)
                if ($values.Count -eq 5 -and $null -ne $values[0]) { $summary[$key] = $values[2] }
            }
            return $summary
        }
        function Send-SoakAck([string]$command) {
            # A concurrent read by the page can hold a short Windows file lock.
            for ($attempt=0; ; $attempt++) {
                try { [IO.File]::WriteAllText($timing, "${command}:$round"); return }
                catch [IO.IOException] { if ($attempt -ge 10) { throw }; Start-Sleep -Milliseconds 20 }
            }
        }
        $markerBytes = 2
        try {
            $startRecord = [ordered]@{event='start'; started=$app.StartTime.ToString('o'); pid=$app.Id
                minutes=$SoakMinutes; warmupRounds=2; docsPerRound=15; settleMs=750
                exe=(Get-FileHash -LiteralPath "$appDir/ZanAgent.exe").Hash
                assets=(Get-FileHash -LiteralPath "$appDir/web_assets.bin").Hash
                loader=(Get-FileHash -LiteralPath "$appDir/WebView2Loader.dll").Hash
                probe=(Get-FileHash -LiteralPath "$testWeb/measure.js").Hash
                runner=(Get-FileHash -LiteralPath $PSCommandPath).Hash; os=[Environment]::OSVersion.VersionString}
            if ($SoakDiagnostics) {
                $startRecord.minimapOff = $SoakMinimapOff.IsPresent
                $startRecord.followOff = $SoakFollowOff.IsPresent
                if ($SoakPreviewLayout) { $startRecord.previewLayout = $SoakPreviewLayout }
                $startRecord.diagnosticsSha256 = (Get-FileHash -LiteralPath "$testWeb/soak-diagnostics.js").Hash
            }
            if ($SoakPreviewReuse) {
                $startRecord.previewReuseSha256 = (Get-FileHash -LiteralPath "$testWeb/soak-preview-reuse.js").Hash
            }
            if ($SoakRounds) {
                $startRecord.targetRounds = $SoakRounds
                $startRecord.limitMinutes = $SoakMinutes
            }
            Write-SoakRecord $startRecord
            while ($true) {
                $phase = if (!$round) { 'startup' } elseif ($round -le 2) { 'warmup' } else { 'steady' }
                $deadline = $clock.ElapsedMilliseconds + 60000
                if ($SoakRounds -and $steady.IsRunning) {
                    $deadline = [Math]::Min([double]$deadline, $clock.ElapsedMilliseconds + 60000.0 * $SoakMinutes - $steady.Elapsed.TotalMilliseconds)
                }
                $info = $null
                while ($clock.ElapsedMilliseconds -lt $deadline -and !$app.HasExited) {
                    Start-Sleep -Milliseconds 100
                    try { $raw = Read-FixtureTiming $markerBytes } catch [IO.IOException] { continue }
                    if ($null -eq $raw) { continue }
                    $info = $raw | ConvertFrom-Json -ErrorAction Stop
                    break
                }
                $sampler.Dispose()
                $samples += $sampler.Samples
                if ($sampler.Samples -lt 10 -or $sampler.LongestRun -ge 2) { $stalls++ }
                $snapshot = [ordered]@{event='checkpoint'; phase=$phase; round=$round; elapsedMs=$clock.ElapsedMilliseconds
                    steadyMs=$steady.ElapsedMilliseconds; wm=$sampler; web=$info; exited=$app.HasExited}
                if (!$app.HasExited) {
                    $app.Refresh()
                    $snapshot.host = [ordered]@{pid=$app.Id; cpuMs=$app.TotalProcessorTime.TotalMilliseconds
                        workingSetBytes=$app.WorkingSet64; peakBytes=$app.PeakWorkingSet64
                        privateBytes=$app.PrivateMemorySize64; handles=$app.HandleCount}
                    $snapshot.webview = Get-SoakWebView
                }
                Write-SoakRecord $snapshot
                if ($SoakRounds -and $steady.Elapsed.TotalMinutes -ge $SoakMinutes) {
                    throw "Soak time limit reached after $completed of $SoakRounds validated steady rounds"
                }
                if ($app.HasExited -or !$info.native -or $info.status -ne 'ready' -or $info.round -ne $round -or $info.errors.Count) {
                    throw "Soak checkpoint $round failed, exited or timed out"
                }
                if ($SoakDiagnostics) {
                    $diag = $info.stats.diagnostics
                    if ($diag.workerHooks -ne 1 -or $diag.blobHooks -ne 1 -or $diag.rpcHooks -ne 1) {
                        throw "Missing Worker, Blob or RPC hooks at checkpoint $round"
                    }
                    if ($diag.followInitialEnabled -ne 1 -or $diag.followEnabled -ne [int](!$SoakFollowOff) -or
                        $diag.followChanges -ne 0 -or $diag.treeInitialRows -le 0 -or $diag.treeMountedRows -le 0 -or
                        $diag.treeRowsCreated -lt 0 -or $diag.treeRowsRemoved -lt 0 -or $diag.treeScrollEvents -lt 0 -or
                        ($diag.treeInitialRows + $diag.treeRowsCreated - $diag.treeRowsRemoved) -ne $diag.treeMountedRows -or
                        $diag.treeWeakSamples -notin -1,[Math]::Min(36, $round)) {
                        throw "Unexpected file tracking state or tree counters at checkpoint $round"
                    }
                    if ($SoakPreviewLayout) {
                        $expectedPreviews = 15 * $round
                        if ($diag.layoutKeepSize -ne [int]($SoakPreviewLayout -eq 'KeepSize') -or
                            $diag.previewChecks -ne $expectedPreviews -or $diag.previewFocusBlocked -ne $expectedPreviews -or
                            ($round -and $diag.previewMinArea -le 0) -or
                            $diag.layoutMinWidth -le 0 -or $diag.layoutMinHeight -le 0 -or
                            $diag.layoutEvents -lt $diag.layoutTinyEvents -or $diag.layoutTinyEvents -lt $diag.layoutTinyEntries -or
                            $diag.layoutTinyEntries -lt $diag.layoutRestores -or $diag.layoutRestores -lt 0 -or
                            $diag.canvasWidthChanges -lt 0 -or $diag.canvasHeightChanges -lt 0) {
                            throw "Unexpected preview coverage, focus or layout diagnostics at checkpoint $round"
                        }
                    }
                    # Monaco retains zero-width canvas nodes when the minimap is disabled.
                    if ($diag.minimapInitialEnabled -ne 1 -or $diag.minimapChanges -ne 0 -or
                        $diag.minimapEnabled -ne [int](!$SoakMinimapOff) -or
                        $diag.canvasCount -lt $diag.minimapCanvasCount -or $diag.canvasPixels -lt $diag.minimapCanvasPixels -or
                        ($SoakMinimapOff -and ($diag.minimapWidth -ne 0 -or $diag.minimapCanvasPixels -ne 0 -or $null -ne $diag.reuseHook)) -or
                        (!$SoakMinimapOff -and ($diag.minimapWidth -le 0 -or $diag.minimapCanvasPixels -le 0 -or $diag.minimapCanvasCount -le 0))) {
                        throw "Unexpected minimap configuration or canvas metrics at checkpoint $round"
                    }
                    if ($SoakPreviewReuse) {
                        $expectedJobs = 15 * $round
                        $expectedWorkers = [int]($round -gt 0)
                        if ($diag.reuseHook -ne 1 -or $diag.reuseActive -ne 0 -or $diag.reuseIdle -ne $expectedWorkers -or
                            $diag.reuseCreated -ne $expectedWorkers -or $diag.reuseDiscarded -ne 0 -or
                            $diag.reuseCompleted -ne $expectedJobs -or $diag.reuseHits -ne ($expectedJobs - $expectedWorkers) -or
                            $diag.mdCreated -ne $expectedWorkers -or $diag.mdTerminated -ne 0 -or
                            $diag.mdErrors -ne 0 -or $diag.mdCreateFailed -ne 0) {
                            throw "Unexpected preview Worker lifecycle at checkpoint $round"
                        }
                    }
                    if ($round -and ($diag.rpcSearchCount -ne 1 -or $diag.rpcSearchSent -ne 1 -or
                        $diag.rpcMaxPending -lt 1 -or $diag.rpcHttpMaxInFlight -lt 1 -or
                        $diag.searchEnqueueMs -lt 0 -or $diag.searchSendMs -lt $diag.searchEnqueueMs -or
                        $diag.searchHeadersMs -lt $diag.searchSendMs -or $diag.searchReturnMs -lt $diag.searchHeadersMs -or
                        $diag.searchReturnMs -gt $info.stats.roundMs)) {
                        throw "Missing or ambiguous RPC timings at checkpoint $round"
                    }
                }
                if ($round) {
                    if ($info.stats.docs.Count -ne 15 -or $info.stats.previewMs.Count -ne 15 -or
                        (Get-FileHash -LiteralPath "$dir/src/App.zan").Hash -ne $sourceHash) { throw "Incomplete soak round $round or disk change" }
                    foreach ($number in $info.stats.docs) { $null = $seenDocs.Add($number) }
                }
                if ($phase -eq 'steady') {
                    $sample = @{round=$round; workMs=$info.stats.workMs; searchMs=$info.stats.searchMs; gapMs=$info.stats.maxGapMs
                        workingSet=$snapshot.host.workingSetBytes; privateBytes=$snapshot.host.privateBytes; handles=$snapshot.host.handles
                        webWorkingSet=$snapshot.webview.workingSetBytes; webPrivateBytes=$snapshot.webview.privateBytes; webHandles=$snapshot.webview.handles}
                    if ($first.Count -lt 5) { $first.Add($sample) }
                    $last.Enqueue($sample)
                    if ($last.Count -gt 5) { $null = $last.Dequeue() }
                    $completed++
                }
                if ($SoakRounds) {
                    if ($completed -eq $SoakRounds) { break }
                } elseif ($steady.Elapsed.TotalMinutes -ge $SoakMinutes) { break }
                if ($round -eq 2) { $steady.Start() }
                $sampler = [WindowSampler]::new($app.Id)
                Send-SoakAck 'next'
                $markerBytes = "next:$round".Length
                $round++
            }
            $steady.Stop()
            $close = [Diagnostics.Stopwatch]::StartNew()
            Send-SoakAck 'close'
            if (!$app.WaitForExit(5000) -or $app.ExitCode -ne 0) { throw 'Soak failed to close normally via title bar' }
            $close.Stop()
            if ((Get-FileHash -LiteralPath "$dir/src/App.zan").Hash -ne $sourceHash) { throw 'Soak changed App.zan on exit' }
            foreach ($i in 1..1500) {
                if ([IO.File]::ReadAllText("$dir/notes/doc$i.md") -cne "# Doc $i`n$noteBody") { throw "Soak changed doc$i" }
            }
            if ($round -ge 12) {
                Write-SoakRecord ([ordered]@{event='medians'; firstFive=Get-SoakMedians $first; lastFive=Get-SoakMedians $last})
            }
            Write-SoakRecord ([ordered]@{event='closed'; steadyMs=$steady.ElapsedMilliseconds; steadyRounds=$completed
                documentsVisited=$seenDocs.Count; samples=$samples; stalls=$stalls; closeMs=$close.ElapsedMilliseconds
                exitCode=$app.ExitCode; diskChecked=$true})
            if ($stalls) { throw "Native window stalled or undersampled in $stalls soak intervals" }
        } catch {
            $failure = @{event='failure'; round=$round; phase=$phase; type=$_.Exception.GetType().Name; line=$_.InvocationInfo.ScriptLineNumber}
            if ($SoakRounds) {
                $failure.targetRounds = $SoakRounds
                $failure.steadyRounds = $completed
                $failure.steadyMs = $steady.ElapsedMilliseconds
                $failure.limitReached = $steady.Elapsed.TotalMinutes -ge $SoakMinutes
            }
            Write-SoakRecord $failure
            throw
        } finally { $sampler.Dispose() }
        $result = 0
        exit 0
    }
    if ($DiskTreeCompatibility) {
        $rpcUrl = $null
        for ($i=0; $i -lt 100 -and !$app.HasExited; $i++) {
            Start-Sleep -Milliseconds 200
            if ((Get-Content -LiteralPath "$dir/out.log" -Raw) -match 'dev server: (http://127\.0\.0\.1:\d+/\w+/)index.html') {
                $rpcUrl = $Matches[1] + 'api/rpc'
                break
            }
        }
        if (!$rpcUrl) { throw 'Missing isolated dev server for listing compatibility check' }
        $list = Invoke-RestMethod -Uri $rpcUrl @localRpc -Method Post -ContentType 'application/json' -Body '{"method":"wb_list_files","params":{}}' -TimeoutSec 10
        $root = $dir.Replace('\','/')
        if ($list.ok -isnot [bool] -or !$list.ok -or $list.rootPath -cne $root -or $list.files.Count -ne 5) { throw "Unexpected listing for isolated workspace $($list.error)" }
        foreach ($path in 'src/App.zan','src/Checkout.zan','src/Invoice.zan','zan.proj') {
            if ($list.files.path -cnotcontains $path) { throw "Missing workspace file $path" }
        }
        if ($list.directories.Count -ne 3 -or $list.directories -cnotcontains 'src' -or
            $list.directories -cnotcontains $docs -or $list.directories -cnotcontains $empty) { throw 'Nonempty or empty directory mismatch' }
        $entries = @($list.files | Where-Object { $_.path -ceq "$docs/$leaf" })
        if ($entries.Count -ne 1 -or $entries[0].name -cne $leaf -or $entries[0].fullPath -cne "$root/$docs/$leaf" -or
            $entries[0].isZan -isnot [bool] -or $entries[0].isZan) { throw 'Special-character file metadata mismatch' }
        if ($list.projects -isnot [array] -or $list.projects.Count -ne 1 -or $list.projects[0].path -cne $childProject -or
            $list.projects[0].manifest -cne 'zan.proj' -or $list.projects[0].type -cne 'console') { throw 'Subproject metadata mismatch' }
        Write-Output "PASS isolated wb_list_files paths, empty and nonempty directories, subproject, SHA256=$((Get-FileHash -LiteralPath "$appDir/ZanAgent.exe").Hash)"
        $result = 0
        exit 0
    }
    if ($measurement -or $Responsiveness -or $Workflow -or $Execution) {
        $sampler = [WindowSampler]::new($app.Id)
        try {
            if ($measurement) {
                if ($diskRun) {
                    $disk.startUnixMs = ([DateTimeOffset]$app.StartTime).ToUnixTimeMilliseconds()
                    $disk.pid = $app.Id
                }
                $clock = [Diagnostics.Stopwatch]::StartNew()
                while ($clock.ElapsedMilliseconds -lt 75000 -and !$app.HasExited) {
                    Start-Sleep -Milliseconds 100
                    if ($diskRun -and !$app.HasExited) {
                        $app.Refresh()
                        $disk.processSamples.Add([ordered]@{
                            atMs=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()-$disk.startUnixMs
                            workingSetBytes=$app.WorkingSet64; peakBytes=$app.PeakWorkingSet64
                            cpuMs=$app.TotalProcessorTime.TotalMilliseconds
                        })
                    }
                    try { $info = [IO.File]::ReadAllText("$dir/timing.json") | ConvertFrom-Json } catch { continue }
                    if ($info.done) { break }
                }
                if (!$diskRun) { Write-Output "WebView2 $([IO.File]::ReadAllText("$dir/timing.json"))" }
                if (!$info.done -or $info.error -or !$info.native) {
                    if ($DiskTreeDiagnostics) { throw 'Startup diagnostics failed or timed out. Raw application logs omitted.' }
                    throw "Workspace measurement failed $(Get-Content -LiteralPath "$dir/err.log" -Tail 4)"
                }
                $LASTEXITCODE = 0
            } elseif ($Execution) { node @browserArgs tests/editor.project.cjs $dir execution }
            elseif ($Workflow) { node @browserArgs tests/editor.workflow.cjs $dir $mockPort } else { node @browserArgs tests/editor.responsive.cjs $dir }
        } finally {
            $sampler.Dispose()
            if ($diskRun) {
                $disk.window = $sampler
                $disk.web = $info
                if ($info.readyUnixMs) { $disk.coldOpenMs = $info.readyUnixMs - $disk.startUnixMs }
                if ($DiskTreeDiagnostics -and $info.firstDisplay) {
                    $disk.firstTreeFromStartMs = [Math]::Round($info.timeOrigin - $disk.startUnixMs + $info.firstDisplay.endMs, 1)
                } elseif ($info.firstDisplay) {
                    $disk.firstTreeFromStartMs = [Math]::Round($info.timeOrigin - $disk.startUnixMs + $info.firstDisplay.startMs + $info.firstDisplay.ms, 1)
                }
                $disk.finalMarkdown = [IO.Directory]::GetFiles("$dir/files",'*.md',[IO.SearchOption]::AllDirectories).Length
                $disk.sourceUnchanged = (Get-FileHash -LiteralPath "$dir/src/App.zan").Hash -eq $sourceHash
                $disk.exclusive = !(Get-Process -Name ZanAgent -ErrorAction SilentlyContinue | Where-Object Id -ne $app.Id)
                $disk | ConvertTo-Json -Depth 10
            }
        }
        if ($DiskTreeDiagnostics) {
            if ($app.HasExited -or !$disk.exclusive -or !$disk.sourceUnchanged -or $disk.finalMarkdown -ne 10000 -or
                $info.mode -ne 'startup-diagnostics' -or $info.iconPreload -ne $PreloadIconFont.IsPresent -or
                $info.scriptMarks.Count -ne 10 -or !$info.timers.count -or !$info.firstDisplay -or $disk.coldOpenMs -le 0) {
                throw 'Incomplete or non-exclusive disk tree startup diagnostics'
            }
        } elseif ($DiskTreePerformance) {
            if (!$disk.exclusive -or !$disk.sourceUnchanged -or $disk.finalMarkdown -ne 10000 -or
                !$info.interactions -or !$info.diskChecked -or $info.refresh.Count -ne 5 -or $disk.coldOpenMs -le 0) {
                throw 'Incomplete or non-exclusive disk tree baseline'
            }
        } else {
            Write-Output "WM_NULL samples=$($sampler.Samples) maxReplyMs=$($sampler.MaxReplyMs) timeouts200ms=$($sampler.Timeouts) slowReplies200ms=$($sampler.SlowReplies) longestOverBudgetRun=$($sampler.LongestRun) peakAt=$($sampler.PeakAt) peakElapsedMs=$($sampler.PeakElapsedMs) firstTimeoutAt=$($sampler.FirstTimeoutAt)"
            Write-Output "WM_NULL firstReplyMs=$($sampler.FirstReplyMs) maxAfterFirstMs=$($sampler.MaxAfterStartupMs) timeoutsAfterFirst=$($sampler.TimeoutsAfterStartup)"
        }
        if ($app.HasExited) {
            if ($DiskTreeDiagnostics) { throw "Unexpected desktop exit $($app.ExitCode)" }
            throw "Unexpected desktop exit $($app.ExitCode) $([IO.File]::ReadAllText("$dir/err.log"))"
        }
        if ($sampler.Samples -lt 10 -or $sampler.LongestRun -ge 2) { throw 'Native message pump unavailable or stalled' }
        if ($Execution -and $LASTEXITCODE -eq 0) {
            $active = Get-Content -LiteralPath "$dir/.test/active.json" -Raw | ConvertFrom-Json
            $child = Get-Process -Id $active.pid
            if ($child.Path -ne (Resolve-Path -LiteralPath $active.outputExe).Path) { throw 'Run process mismatch' }
            if (!$app.CloseMainWindow() -or !$app.WaitForExit(6000) -or $app.ExitCode) { throw 'Close while running failed' }
            if (!$child.HasExited -or (Test-Path -LiteralPath $active.outputExe) -or
                (Get-ChildItem -LiteralPath "$dir/.test/tool temp" -Directory -Filter 'zan-agent-*')) { throw 'Shutdown leaked runtime or directory' }
            Write-Output 'PASS normal desktop close while running released child process, executable and directory'
        }
    } elseif ($NamespaceReturn) {
        node @browserArgs tests/editor.namespace.cjs --desktop $dir $namespaceOutput
    } elseif ($TabsMany) {
        node @browserArgs tests/editor.tabs-many.cjs --desktop $dir $manyOutput $TabsManyShortcut $manyMode
    } elseif ($Tabs) {
        node @browserArgs tests/editor.tabs.cjs $tabsMode $dir $tabsOutput $TabsCompare
    } elseif ($Changes) {
        for ($i=0; $i -lt 100 -and !$app.HasExited; $i++) {
            if (Select-String -LiteralPath "$dir/out.log" -Pattern 'dev server: http://127\.0\.0\.1:\d+/\w+/index\.html' -Quiet -ErrorAction SilentlyContinue) { break }
            Start-Sleep -Milliseconds 200
        }
        if ($app.HasExited -or $i -eq 100) { throw 'Missing isolated dev server for changes check' }
        node @browserArgs tests/editor.changes.cjs --desktop $dir
    } elseif ($Markdown) { node @browserArgs tests/editor.task.cjs $dir markdown } elseif ($Layout) { node @browserArgs tests/editor.templates.cjs $dir layout } elseif ($Templates) { node @browserArgs tests/editor.templates.cjs $dir } elseif ($Solution) { node @browserArgs tests/editor.task.cjs $dir solution } elseif ($AgentImpact) { node @browserArgs tests/editor.task.cjs $dir impact $mockPort } elseif ($AgentTask) { node @browserArgs tests/editor.task.cjs $dir } elseif ($Packages) { node @browserArgs tests/editor.sdk.cjs $dir packages } elseif ($Sdk) { node @browserArgs tests/editor.sdk.cjs $dir } elseif ($ProjectMap) { node @browserArgs tests/editor.map.cjs $dir $mockPort } elseif ($DebugTree) { node @browserArgs tests/editor.debug.cjs $dir } else { node @browserArgs tests/editor.project.cjs $dir }
    $result = $LASTEXITCODE
} finally {
    try {
    if ($occupied) { $occupied.Stop() }
    if (($ExitGuard -or $ExitDuringPreview) -and $exitTrace -and $exitTrace.sampler) {
        Write-ExitGuardSample 'before-cleanup'
        try {
            $lines = [IO.File]::ReadAllLines("$dir/changed.txt")
            if ($lines[0] -ceq 'exit1') {
                foreach ($line in $lines) {
                    if ($line -cmatch '^[0-9]+ [a-z0-9_= -]{1,160}$') { Write-Output "$exitMode web ms=$line" }
                }
            }
        } catch { Write-Output "$exitMode web trace unavailable" }
        $exitTrace.sampler.Dispose()
        # Join first so that a final in-flight probe cannot disappear from the report.
        $wm = $exitTrace.sampler
        Write-Output "$exitMode wmFinal samples=$($wm.Samples) failures=$($wm.Timeouts) apiTimeouts=$($wm.ApiTimeouts) liveFailures=$($wm.LiveFailures) invalid=$($wm.InvalidSamples) slowReplies=$($wm.SlowReplies) longestRun=$($wm.LongestRun)"
        if ($wm.FirstFailure) { Write-Output "$exitMode wmFirstFailure $($wm.FirstFailure)" }
        if ($wm.Timeouts -gt 1) { Write-Output "$exitMode wmLastFailure $($wm.LastFailure)" }
        if ($wm.TargetEnd) { Write-Output "$exitMode wmTargetEnd $($wm.TargetEnd)" }
    }
    if ($app -and !$app.HasExited) {
        if ($ExitGuard -or $ExitDuringPreview) { Write-Output "$exitMode host ms=$($clock.ElapsedMilliseconds) cleanup=CloseMainWindow" }
        $null = $app.CloseMainWindow()
        if (!$app.WaitForExit(3500)) {
            if ($ExitGuard -or $ExitDuringPreview) { Write-Output "$exitMode host ms=$($clock.ElapsedMilliseconds) cleanup=KillTree" }
            if ($SaveBatch) { $app.Kill() } else { $app.Kill($true) }
            $app.WaitForExit()
        }
        if ($ExitGuard -or $ExitDuringPreview) { Write-Output "$exitMode host ms=$($clock.ElapsedMilliseconds) cleanup=exited code=$($app.ExitCode)" }
    }
    if ($TabsMany -and $app -and $app.HasExited) {
        node tests/editor.tabs-many.cjs --verify $dir
        if ($LASTEXITCODE -or $app.ExitCode) { $result = 1 }
    }
    if (($SoakMinutes -or $NativeTabs) -and $webViewIds.Count) {
        # Observe only. Never terminate a browser process by name or by saved PID.
        $deadline = [DateTime]::UtcNow.AddSeconds(5)
        do {
            $remainingViews = @(Get-Process -Name msedgewebview2 -ErrorAction SilentlyContinue | Where-Object {
                $webViewIds.ContainsKey($_.Id) -and $_.StartTime -and
                    [Math]::Abs(($_.StartTime - $webViewIds[$_.Id]).TotalMilliseconds) -lt 1
            })
            if (!$remainingViews.Count) { break }
            Start-Sleep -Milliseconds 150
        } while ([DateTime]::UtcNow -lt $deadline)
    }
    } finally {
        if ($offlineImage) { $offlineImage.Dispose() }
        if ($offlineCatalog) { $offlineCatalog.Dispose() }
        if ($proxyGuard) { $proxyGuard.Dispose() }
    }
    if ((Test-Path -LiteralPath $dir) -and ($result -eq 0 -or !$KeepOnFailure)) {
        $resolved = (Resolve-Path -LiteralPath $dir).Path
        if ($resolved -eq [IO.Path]::GetFullPath($dir) -and !((Get-Item -LiteralPath $resolved).Attributes -band [IO.FileAttributes]::ReparsePoint) -and (Split-Path $resolved -Parent) -eq (Resolve-Path -LiteralPath $env:TEMP).Path -and (Split-Path $resolved -Leaf) -match '^zan-project-check-[a-f0-9]{32}$') {
            # Allow WebView background transfers more time to release the test profile.
            for ($attempt = 0; $attempt -lt 12; $attempt++) {
                try {
                    Remove-Item -LiteralPath $resolved -Recurse -Force -ErrorAction Stop
                    break
                } catch [System.IO.IOException], [System.UnauthorizedAccessException] {
                    if ($attempt -eq 11) { throw }
                    Start-Sleep -Milliseconds (150 * ($attempt + 1))
                }
            }
        }
    } elseif ($KeepOnFailure) { Write-Output "Test logs in $dir" }
    if ($SoakMinutes -or $NativeTabs) {
        $removed = !(Test-Path -LiteralPath $dir)
        $remaining = if ($webViewIds.Count) { $remainingViews.Count } else { $null }
        [ordered]@{event='cleanup'; fixtureRemoved=$removed; trackedWebViews=$webViewIds.Count
            remainingWebViews=$remaining; hostExited=($app -and $app.HasExited)} | ConvertTo-Json -Compress
        if (!$removed -or $remaining -gt 0) { throw 'Test fixture or tracked WebView2 process remains' }
        if ($NativeRecentTabs -and $result -eq 0) { Write-Output 'PASS WebView2 recent tabs (page events only), root switch, 26 unchanged files and clean exit' }
        elseif ($NativeTabs -and $result -eq 0) { Write-Output 'PASS WebView2 native tabs, 24 unchanged files and clean exit' }
    }
}
exit $result
