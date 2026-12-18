# Run from the workspace root in PowerShell 7 with ZAN_HOME, NODE_PATH and CHROME_PATH set.
param([string]$Executable = 'bin/ZanAgent.exe', [switch]$UseWebSource, [switch]$Workflow, [switch]$ExitGuard, [switch]$SaveBatch, [switch]$Recovery, [switch]$Execution, [switch]$Responsiveness, [switch]$IndexPerformance, [switch]$TreePerformance, [switch]$ChatPerformance, [switch]$PortConflict, [switch]$Bundled, [switch]$DebugTree, [switch]$ProjectMap, [switch]$Sdk, [switch]$Templates, [switch]$Layout, [switch]$Packages, [switch]$Markdown, [switch]$AgentTask, [switch]$AgentImpact, [switch]$Solution, [switch]$KeepOnFailure, [ValidateRange(0,50)][int]$ColdStarts=0)
$ErrorActionPreference = 'Stop'
$dir = Join-Path $env:TEMP ('zan-project-check-'+[guid]::NewGuid().ToString('N'))
$appDir = if ($Templates -or $Bundled) { "$dir/bin/Zan Agent" } else { "$dir/bin" }
$result = 1
$app = $null
$occupied = $null
if ($PortConflict -and !$ColdStarts) { $ColdStarts = 1 }
try {
    New-Item -ItemType Directory -Path $dir,$appDir,"$dir/.test/profile","$dir/.test/localdata","$dir/.test/appdata","$dir/.test/webview","$dir/.test/tool temp" | Out-Null
    Copy-Item -LiteralPath $Executable -Destination "$appDir/ZanAgent.exe"
    Copy-Item -LiteralPath 'bin/WebView2Loader.dll','bin/web_assets.bin' -Destination $appDir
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
    } else {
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
        if ($Sdk -or $Packages) {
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
    $isolated = @{TMP="$dir/.test/tool temp";TEMP="$dir/.test/tool temp";LLM_API_KEY='';LLM_BASE_URL='';ZAN_WEBROOT='';USERPROFILE="$dir/.test/profile";HOME="$dir/.test/profile";APPDATA="$dir/.test/appdata";LOCALAPPDATA="$dir/.test/localdata";WEBVIEW2_USER_DATA_FOLDER="$dir/.test/webview"}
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
                try { $startup = Invoke-RestMethod -Uri ($Matches[1] + 'api/rpc') -Method Post -ContentType 'application/json' -Body '{"method":"wb_workspace_info","params":{}}' -TimeoutSec 5 } catch {}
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
    $measurement = $TreePerformance -or $IndexPerformance -or $ChatPerformance
    if (($measurement -or $Responsiveness -or $Workflow -or $Execution -or $ColdStarts) -and !('WindowSampler' -as [type])) { Add-Type -Path (Resolve-Path 'tests/WindowSampler.cs').Path }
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
        $index = (Get-Content -LiteralPath 'web/index.html' -Raw).Replace('<script src="editor.js">','<script src="measure.js"></script><script src="editor.js">')
        [IO.File]::WriteAllText("$testWeb/index.html", $index)
        $measure = if ($ChatPerformance) { 'tests/editor.chat.js' } elseif ($TreePerformance) { 'tests/editor.tree.js' } else { 'tests/editor.index.js' }
        Copy-Item -LiteralPath $measure -Destination "$testWeb/measure.js"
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
                if (@(Get-ChildItem -LiteralPath $store -Recurse -File -Filter '*.draft').Count -ne 3) { throw 'Missing recovery copies' }
                $app.Kill($true)
                $app.WaitForExit()
                $draftDir = (Get-ChildItem -LiteralPath $store -Directory | Select-Object -First 1).FullName
                $corrupt = Join-Path $draftDir (('f' * 32) + '.draft')
                $stage = Join-Path $draftDir (('e' * 32) + '.draft.part')
                [IO.File]::WriteAllText($corrupt,'incomplete')
                [IO.File]::WriteAllText($stage,'interrupted')
                [IO.File]::SetLastWriteTimeUtc($stage,[DateTime]::UtcNow.AddDays(-2))
                [IO.File]::WriteAllText("$dir/src/Checkout.zan","class External {}")
                Remove-Item -LiteralPath "$dir/src/Invoice.zan"
                Write-Output 'PASS forced shutdown with three unsaved native WebView2 buffers and unchanged workspace source'
            } else {
                if (!$app.WaitForExit(7000) -or $app.ExitCode) { throw "Unexpected exit in $step" }
                if ([IO.File]::ReadAllText("$dir/src/App.zan") -ne 'class Recovered { /* 积分 */ }' -or
                    [IO.File]::ReadAllText("$dir/src/Checkout.zan") -ne 'class External {}' -or
                    [IO.File]::ReadAllText("$dir/src/Invoice.zan") -ne 'class Recreated {}') { throw 'Wrong disk contents after recovery' }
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
        $index = [IO.File]::ReadAllText((Resolve-Path 'web/index.html')).Replace('</body>','<script src="save-batch.js"></script></body>')
        [IO.File]::WriteAllText("$testWeb/index.html",$index)
        Copy-Item -LiteralPath 'tests/editor.save-batch.js' -Destination "$testWeb/save-batch.js"
        if ($UseWebSource) { Get-ChildItem -LiteralPath web -File | Where-Object Name -ne 'index.html' | Copy-Item -Destination $testWeb }
        $isolated.ZAN_WEBROOT = $testWeb
        # The profile (including saves) must be outside every project, even for the editor crash.
        $editorRoot = "$dir/editor"
        $first = "$editorRoot/src/A.txt"
        $second = "$editorRoot/src/B.txt"
        $profileDir = "$dir/.test/localdata/ZanWorkbench"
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
            foreach ($item in $dir,"$dir/.test","$dir/.test/localdata",$profileDir,$store,$editorRoot,"$editorRoot/src",$path) {
                if ((Get-Item -LiteralPath $item -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Unsafe fixture path $item" }
            }
            if ((Get-FileHash -LiteralPath $path).Hash -ne $hash) { throw "Save record changed $path" }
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
        foreach ($step in 'crash','reopen','peer','keep','legacy','probe','commit') {
            $preview = $step -in 'probe','commit'
            $workspace = if ($preview) { "$dir/$step" } elseif ($step -eq 'legacy') { "$dir/LegacyEditor" } elseif ($step -eq 'peer') { $peer } else { $editorRoot }
            if ($preview -or $step -eq 'legacy') {
                New-SaveProject $workspace
                $previewRecord = New-SaveRecordCopy $workspace $step
                $previewHash = (Get-FileHash -LiteralPath $previewRecord).Hash
                $previewFiles = Get-SaveSnapshot $workspace
            }
            # EditorRecovery draft IDs still use the exact workspace spelling.
            $signal = "$profileDir/recovery/$(Get-SaveKey $workspace -ExactCase)/$('b' * 32).draft"
            [IO.File]::WriteAllText("$workspace/step.txt",$step)
            [IO.File]::WriteAllText("$workspace/phase.txt",'init')
            [IO.File]::WriteAllText("$workspace/ready.txt",'')
            $app = Start-Process -FilePath $exe -WindowStyle Hidden -PassThru -WorkingDirectory $workspace -Environment $isolated -RedirectStandardOutput "$dir/$step.log" -RedirectStandardError "$dir/$step.err"
            if ($app.Path -ne $exe) { throw "Unexpected fixture executable for $step" }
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
                    $phase = if ([IO.File]::Exists($signal)) {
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
                        if ((Get-SaveSnapshot) -cne $beforeKeep) { throw 'Keep cancellation changed targets or stages' }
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
                Write-Output "PASS interrupted isolated PID $($app.Id) with $($committed.Count) created and $($stages.Count) staged"
                continue
            }
            if ($phase -ne 'done') { throw "Save batch timed out in $step at $phase" }
            if (!$app.WaitForExit(6000) -or $app.ExitCode) { throw "Unexpected exit in $step" }
            if ($step -eq 'legacy') {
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
    if ($ExitGuard) {
        $testWeb = "$dir/.test/web"
        New-Item -ItemType Directory -Path $testWeb | Out-Null
        $index = [IO.File]::ReadAllText((Resolve-Path 'web/index.html')).Replace('</body>','<script src="design-check.js"></script><script src="exit.js"></script></body>')
        [IO.File]::WriteAllText("$testWeb/index.html",$index)
        Copy-Item -LiteralPath 'tests/editor.designer.js' -Destination "$testWeb/design-check.js"
        Copy-Item -LiteralPath 'tests/editor.exit.js' -Destination "$testWeb/exit.js"
        if ($UseWebSource) { Get-ChildItem -LiteralPath web -File | Where-Object Name -ne 'index.html' | Copy-Item -Destination $testWeb }
        $isolated.ZAN_WEBROOT = $testWeb
        $source = "$dir/src/App.zan"
        $initial = [IO.File]::ReadAllText($source)
        $stamp = [IO.File]::GetLastWriteTimeUtc($source)
        $app = Start-Process -FilePath "$appDir/ZanAgent.exe" -WindowStyle Hidden -PassThru -WorkingDirectory $dir -Environment $isolated -RedirectStandardOutput "$dir/out.log" -RedirectStandardError "$dir/err.log"
        $clock = [Diagnostics.Stopwatch]::StartNew()
        $sent = $changed = $refreshed = $clean = $false
        $confirmedPreview = ''
        $shutdownCompiler = $null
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
                    if ($stage -eq 'shutdown') { $shutdownCompiler = $child }
                }
                [IO.File]::WriteAllText("$dir/confirmed.txt",$phase)
                $confirmedPreview = $phase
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
        if (!$clean -or !$sent -or !$changed -or !$refreshed -or !$app.HasExited -or $app.ExitCode -or [IO.File]::ReadAllText("$dir/phase.txt") -ne 'done') { throw "Unexpected close or timeout during $phase" }
        if ([IO.File]::ReadAllText($source) -ne $initial.Replace('Pay(3)','Pay(7)') -or [IO.File]::ReadAllText("$dir/src/Checkout.zan") -notmatch 'saved before exit') { throw 'Wrong files after exit' }
        $code = [IO.File]::ReadAllText("$dir/src/OrderForm.zan")
        if ($code -notmatch 'KeepBusiness' -or ([regex]::Matches($code,'void OnSubmit\(')).Count -ne 1 -or [IO.File]::ReadAllText("$dir/src/OrderForm.html") -notmatch '提交订单') { throw 'Designer files did not survive exit' }
        if (Get-ChildItem "$dir/src" -Filter '*.tmp') { throw 'Unexpected temporary files after save' }
        if (!$shutdownCompiler -or !$shutdownCompiler.HasExited -or
            (Get-ChildItem -LiteralPath "$dir/.test/tool temp" -Directory -Filter 'zan-agent-*')) { throw 'Preview not released on application exit' }
        Write-Output 'PASS preview compiler and running process cancellation, cleanup on stop and shutdown, stale stop, retry, compiler diagnostics, normal and abnormal exit'
        Write-Output 'PASS designer preflight, paired conflict rejection, retry, updated tabs, project isolation, undo, new files and post-exit disk verification'
        Write-Output 'PASS system close cancellation, guarded hot reload, same-time conflict, delete/recreate, stale overwrite, queued saves, lost acknowledgement, attachment, draft, title close and saved file after exit'
        $result = 0
        exit 0
    }
    if ($Responsiveness -or $ColdStarts) {
        $testWeb = "$dir/.test/web"
        New-Item -ItemType Directory -Path $testWeb,"$dir/notes" | Out-Null
        foreach ($i in 1..1500) { [IO.File]::WriteAllText("$dir/notes/doc$i.md", ("# Doc $i`n" + ("Ordinary example text for full workspace search.`n" * 100))) }
        [IO.File]::WriteAllText("$dir/timing.json", '{}')
        $index = (Get-Content -LiteralPath 'web/index.html' -Raw).Replace('</body>','<script src="measure.js"></script></body>')
        if ($ColdStarts) { $index = $index.Replace('<script src="measure.js"','<script data-cold="1" src="measure.js"') }
        [IO.File]::WriteAllText("$testWeb/index.html", $index)
        Copy-Item -LiteralPath 'tests/editor.measure.js' -Destination "$testWeb/measure.js"
        if ($UseWebSource) { Get-ChildItem -LiteralPath web -File | Where-Object Name -ne 'index.html' | Copy-Item -Destination $testWeb }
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
    $app = Start-Process -FilePath "$appDir/ZanAgent.exe" -WindowStyle Hidden -PassThru -WorkingDirectory $dir -Environment $isolated -RedirectStandardOutput "$dir/out.log" -RedirectStandardError "$dir/err.log"
    if ($measurement -or $Responsiveness -or $Workflow -or $Execution) {
        $sampler = [WindowSampler]::new($app.Id)
        try {
            if ($measurement) {
                $clock = [Diagnostics.Stopwatch]::StartNew()
                while ($clock.ElapsedMilliseconds -lt 75000 -and !$app.HasExited) {
                    Start-Sleep -Milliseconds 100
                    try { $info = [IO.File]::ReadAllText("$dir/timing.json") | ConvertFrom-Json } catch { continue }
                    if ($info.done) { break }
                }
                Write-Output "WebView2 $([IO.File]::ReadAllText("$dir/timing.json"))"
                if (!$info.done -or $info.error -or !$info.native) { throw "Workspace measurement failed $(Get-Content -LiteralPath "$dir/err.log" -Tail 4)" }
                $LASTEXITCODE = 0
            } elseif ($Execution) { node tests/editor.project.cjs $dir execution }
            elseif ($Workflow) { node tests/editor.workflow.cjs $dir $mockPort } else { node tests/editor.responsive.cjs $dir }
        } finally { $sampler.Dispose() }
        Write-Output "WM_NULL samples=$($sampler.Samples) maxReplyMs=$($sampler.MaxReplyMs) timeouts200ms=$($sampler.Timeouts) slowReplies200ms=$($sampler.SlowReplies) longestOverBudgetRun=$($sampler.LongestRun) peakAt=$($sampler.PeakAt) peakElapsedMs=$($sampler.PeakElapsedMs) firstTimeoutAt=$($sampler.FirstTimeoutAt)"
        Write-Output "WM_NULL firstReplyMs=$($sampler.FirstReplyMs) maxAfterFirstMs=$($sampler.MaxAfterStartupMs) timeoutsAfterFirst=$($sampler.TimeoutsAfterStartup)"
        if ($app.HasExited) { throw "Unexpected desktop exit $($app.ExitCode) $([IO.File]::ReadAllText("$dir/err.log"))" }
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
    } elseif ($Markdown) { node tests/editor.task.cjs $dir markdown } elseif ($Layout) { node tests/editor.templates.cjs $dir layout } elseif ($Templates) { node tests/editor.templates.cjs $dir } elseif ($Solution) { node tests/editor.task.cjs $dir solution } elseif ($AgentImpact) { node tests/editor.task.cjs $dir impact $mockPort } elseif ($AgentTask) { node tests/editor.task.cjs $dir } elseif ($Packages) { node tests/editor.sdk.cjs $dir packages } elseif ($Sdk) { node tests/editor.sdk.cjs $dir } elseif ($ProjectMap) { node tests/editor.map.cjs $dir $mockPort } elseif ($DebugTree) { node tests/editor.debug.cjs $dir } else { node tests/editor.project.cjs $dir }
    $result = $LASTEXITCODE
} finally {
    if ($occupied) { $occupied.Stop() }
    if ($app -and !$app.HasExited) {
        $null = $app.CloseMainWindow()
        if (!$app.WaitForExit(3500)) {
            if ($SaveBatch) { $app.Kill() } else { $app.Kill($true) }
            $app.WaitForExit()
        }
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
}
exit $result
