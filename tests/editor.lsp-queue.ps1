#requires -Version 7.4
# Windows, exclusive desktop. Real HTTP + SDK stdio, no editor traffic.
# pwsh -NoProfile -File tests/editor.lsp-queue.ps1 -EvidenceDirectory <new directory>
param([string]$Executable = 'bin/ZanAgent.exe', [string]$Sdk = 'bin/sdk', [string]$EvidenceDirectory)
$ErrorActionPreference = 'Stop'
if (!$IsWindows) { throw 'Requires Windows WebView2' }
$exe = (Resolve-Path -LiteralPath $Executable).Path
$sdkPath = (Resolve-Path -LiteralPath $Sdk).Path
$lsp = (Resolve-Path -LiteralPath "$sdkPath/toolchain/zan-lsp.exe").Path
$parent = (Resolve-Path -LiteralPath $env:TEMP).Path
$dir = Join-Path $parent ('zan-lsp-queue-' + [guid]::NewGuid().ToString('N'))
$root = "$dir/work".Replace('\','/')
$tap = Join-Path $dir 'bin\LspTap.exe'
$hold = "$dir/bin/hold"
$clock = [Diagnostics.Stopwatch]::StartNew()
$events = [Collections.Generic.List[object]]::new()
$report = [ordered]@{started=[DateTimeOffset]::Now.ToString('o'); events=$events; forced=$false; passed=$false}
$app = $tee = $server = $client = $null
if ($EvidenceDirectory) {
    $EvidenceDirectory = (New-Item -ItemType Directory -Path $EvidenceDirectory).FullName
}

function Add-Observation([string]$Name, $Data) {
    $events.Add([ordered]@{ms=$clock.ElapsedMilliseconds; event=$Name; data=$Data})
}

# Keep the same process handles through shutdown, including the real server behind the tap.
function Get-FixtureChild($Owner, [string]$Image) {
    $child = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$($Owner.Id)" -OperationTimeoutSec 5 |
        Where-Object ExecutablePath -EQ $Image)
    if ($child.Count -ne 1) { throw "Expected one fixture child $(Split-Path $Image -Leaf)" }
    $p = [Diagnostics.Process]::GetProcessById($child[0].ProcessId)
    $null = $p.Handle
    if ($p.HasExited -or $p.Path -ne $Image -or $p.StartTime -lt $Owner.StartTime) { throw 'Unexpected child identity' }
    return $p
}

# Start the entire burst without waiting on any single HTTP connection.
function Start-Request([string]$Method, [hashtable]$Payload = @{}) {
    $start = $clock.ElapsedMilliseconds
    $content = $null
    if ($Method -eq '__health__') {
        $task = $client.GetAsync('__health__')
    } else {
        $json = ConvertTo-Json @{method=$Method; params=$Payload} -Compress -Depth 8
        $content = [Net.Http.StringContent]::new($json, [Text.Encoding]::UTF8, 'application/json')
        $task = $client.PostAsync('api/rpc', $content)
    }
    return @{method=$Method; start=$start; task=$task; content=$content}
}

function Receive-Reply($Request, [long]$Until = 0) {
    $response = $null
    try {
        $task = $Request.task
        if ($Until) {
            $left = [int]($Until - $clock.ElapsedMilliseconds)
            if ($left -le 0 -or !$task.Wait($left)) { throw 'Deadline' }
        }
        $response = $task.GetAwaiter().GetResult()
        if ([int]$response.StatusCode -ne 200) { throw "HTTP $([int]$response.StatusCode)" }
        $text = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
        if ($Request.method -eq '__health__') { return $text }
        return ($text | ConvertFrom-Json -Depth 32)
    } catch {
        # Never include the authenticated session URL in the evidence.
        throw "$($Request.method) failed ($($_.Exception.GetBaseException().GetType().Name))"
    } finally {
        if ($response) { $response.Dispose() }
        if ($Request.content) { $Request.content.Dispose() }
    }
}

function Assert-Symbol($Reply, [string]$Name) {
    if (!$Reply.ok -or $Reply.symbols.name -cnotcontains $Name) { throw "Expected live symbol $Name" }
}

function Read-Traffic {
    $logs = @(Get-ChildItem -LiteralPath "$dir/bin" -Filter '*.wire')
    if ($logs.Count -ne 1) { throw 'Expected one continuous language session' }
    # The native client writes one compact JSON line per Content-Length frame.
    $stream = [IO.File]::Open($logs[0].FullName, 'Open', 'Read', 'ReadWrite')
    try {
        $reader = [IO.StreamReader]::new($stream)
        while ($null -ne ($line = $reader.ReadLine())) {
            if ($line.StartsWith('{')) { $line | ConvertFrom-Json -Depth 32 }
        }
    } finally { $stream.Dispose() }
}

function Release-Barrier {
    if ([IO.File]::Exists($hold)) {
        [IO.File]::Delete($hold)
        Add-Observation 'released'
    }
}

function Start-Saturation([switch]$WithLegacy) {
    # Two active workers and 16 pending slots. The tap stops reading after the
    # first frame. Two busy responses prove saturation without timing a sleep.
    $begin = $clock.ElapsedMilliseconds
    $until = $begin + 2000
    [IO.File]::WriteAllText($hold, 'queue')
    $first = Start-Request wb_lsp_symbols $ticket
    while (![IO.File]::Exists("$dir/bin/waiting")) {
        if ($first.task.IsCompleted -or $clock.ElapsedMilliseconds -ge $until) { throw 'No outstanding symbol request' }
        Start-Sleep -Milliseconds 5
    }
    [IO.File]::Delete("$dir/bin/waiting")
    Add-Observation 'held' @{legacy=[bool]$WithLegacy}
    $second = Start-Request wb_lsp_symbols $ticket
    $pending = @($first,$second)
    $legacy = $null
    if ($WithLegacy) {
        # Stage the first two reads before the legacy query. Verify actual
        # ordering on the wire after release, independent of HTTP arrival order.
        if ((Receive-Reply (Start-Request __health__) $until) -cne 'ready') { throw 'Initial health probe failed' }
        $legacy = Start-Request wb_lsp_symbols @{path=$editFile; content='class ObsoleteDraft {}'}
        $pending += $legacy
        if ((Receive-Reply (Start-Request __health__) $until) -cne 'ready') { throw 'Legacy health probe failed' }
    }
    while ($pending.Count -lt 20) { $pending += Start-Request wb_lsp_symbols $ticket }
    do {
        $done = @($pending | Where-Object { $_.task.IsCompleted })
        if ($done.Count -ge 2) { break }
        Start-Sleep -Milliseconds 5
    } while ($clock.ElapsedMilliseconds -lt $until)
    Add-Observation 'earlyReplies' @{count=$done.Count; elapsedMs=$clock.ElapsedMilliseconds-$begin}
    if ($done.Count -ne 2) { throw "Expected two immediate busy replies, got $($done.Count)" }
    foreach ($item in $done) {
        $reply = Receive-Reply $item $until
        if ($reply.ok -isnot [bool] -or $reply.ok -or $reply.retry -isnot [bool] -or !$reply.retry -or
            $reply.staleTarget -or $reply.staleDocument -or $reply.error -notmatch '繁忙') {
            throw 'Overload did not return a specific retryable busy error'
        }
        if ($item -eq $legacy) { throw 'Legacy query rejected before admission, edit race not exercised' }
    }
    $accepted = @($pending | Where-Object { $_ -notin $done })
    $health = Start-Request __health__
    $workspace = Start-Request wb_workspace_info
    if ((Receive-Reply $health $until) -cne 'ready') { throw 'Health probe failed' }
    $healthMs = $clock.ElapsedMilliseconds - $health.start
    $info = Receive-Reply $workspace $until
    if (!$info.ok -or $info.rootPath -ne $root) { throw 'Workspace unavailable during saturation' }
    if ($accepted.Count -ne 18 -or $first.task.IsCompleted -or $second.task.IsCompleted -or
        ($accepted.task.IsCompleted -contains $true) -or
        $tee.HasExited -or $server.HasExited -or ![IO.File]::Exists($hold)) { throw 'Lost the live barrier' }
    Add-Observation 'saturated' @{pending=$accepted.Count; healthObservedMs=$healthMs
        workspaceObservedMs=$clock.ElapsedMilliseconds-$workspace.start; busy=$reply.error}
    return @{accepted=$accepted; legacy=$legacy; begin=$begin}
}

function Test-EditAndRetry {
    $before = @(Read-Traffic).Count
    $wave = Start-Saturation -WithLegacy
    # Both edits use the untagged compatibility protocol. A tagged open alone
    # would fence out the old query, even without any queue protection.
    $change = Start-Request wb_lsp_change @{path=$editFile; baseVersion=$opened.version; content='class LatestDraft {}'}
    $edited = Receive-Reply $change ($wave.begin + 3000)
    if (!$edited.ok -or $edited.version -le $opened.version -or $tee.HasExited -or $server.HasExited -or
        $wave.legacy.task.IsCompleted) { throw 'New edit was not acknowledged ahead of the queued full text' }
    Add-Observation 'newEdit' @{version=$edited.version}
    Release-Barrier
    foreach ($job in $wave.accepted) {
        $answer = Receive-Reply $job
        if ($job -eq $wave.legacy) { $old = $answer }
        else { Assert-Symbol $answer 'QueueAnchor' }
    }
    $current = Receive-Reply (Start-Request wb_lsp_symbols @{path=$editFile; documentVersion=$edited.version})
    $messages = @(Read-Traffic | Select-Object -Skip $before)
    $forwarded = @($messages | Where-Object method -eq 'textDocument/documentSymbol').Count
    $changes = @($messages | Where-Object method -eq 'textDocument/didChange')
    Add-Observation 'drained' @{symbols=$forwarded; changes=$changes.Count; oldOk=$old.ok
        staleDocument=$old.staleDocument; retry=$old.retry; latestVisible=($current.symbols.name -ccontains 'LatestDraft')}
    if ($old.ok -ne $false -or !$old.staleDocument -or $old.retry) { throw 'Queued full text did not expire' }
    Assert-Symbol $current 'LatestDraft'
    # 17 accepted versioned reads plus one current-document barrier. Neither
    # rejected request nor the expired full text may reach the language server.
    if ($forwarded -ne 18 -or $changes.Count -ne 1 -or
        $messages[0].method -ne 'textDocument/documentSymbol' -or $messages[1].method -ne 'textDocument/documentSymbol' -or
        $messages[2].method -ne 'textDocument/didChange' -or
        $changes[0].params.textDocument.version -ne $edited.version -or
        $changes[0].params.contentChanges[0].text -cne 'class LatestDraft {}') { throw 'Unexpected stdio traffic' }
    Assert-Symbol (Receive-Reply (Start-Request wb_lsp_symbols $ticket)) 'QueueAnchor'
    if ((Get-FileHash -LiteralPath "$root/$editFile").Hash -ne $diskHash) { throw 'The unsaved edit affected disk' }
    Add-Observation 'retrySucceeded' @{version=$ticket.documentVersion; diskUnchanged=$true}
    Write-Output 'PASS busy 2/20, health and workspace, stale full text, later unsaved edit, same-version retry'
}

function Test-QueueShutdown {
    $wave = Start-Saturation
    $app.Refresh()
    $closing = $clock.ElapsedMilliseconds
    if ($tee.HasExited -or $server.HasExited -or ($wave.accepted.task.IsCompleted -contains $true)) {
        throw 'Shutdown began without the expected live requests'
    }
    # Complete shutdown while still held, before the tap's own 5 s watchdog.
    $remaining = [int]($wave.begin + 4000 - $closing)
    if ($remaining -le 0 -or !$app.CloseMainWindow() -or !$app.WaitForExit($remaining) -or $app.ExitCode -ne 0) {
        throw 'Host did not exit normally with outstanding language queries'
    }
    Add-Observation 'hostExited' @{elapsedMs=$clock.ElapsedMilliseconds-$closing; exit=$app.ExitCode}
    foreach ($p in $tee,$server) {
        $left = [int]($wave.begin + 4500 - $clock.ElapsedMilliseconds)
        if ($left -le 0 -or !$p.WaitForExit($left)) { throw 'Language child survived host shutdown' }
    }
    $network = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties()
    if ($network.GetActiveTcpListeners() | Where-Object {
        $_.Address.Equals([Net.IPAddress]::Loopback) -and $_.Port -eq $client.BaseAddress.Port
    }) { throw 'Loopback endpoint still listening or immediately reused' }
    $disconnected = 0
    $deadline = $clock.ElapsedMilliseconds + 1000
    foreach ($job in $wave.accepted) {
        try {
            $left = [Math]::Max(1, [int]($deadline - $clock.ElapsedMilliseconds))
            $response = $job.task.WaitAsync([TimeSpan]::FromMilliseconds($left)).GetAwaiter().GetResult()
        } catch {
            if (!$job.task.IsFaulted -or $job.task.Exception.InnerException -isnot [Net.Http.HttpRequestException]) {
                throw 'Shutdown left a pending waiter or unexpected transport error'
            }
            $disconnected++
            continue
        } finally { $job.content.Dispose() }
        try {
            $reply = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult() | ConvertFrom-Json
            if ([int]$response.StatusCode -ne 200 -or $reply.ok -ne $false -or !$reply.retry) { throw 'Unexpected shutdown reply' }
        } finally { $response.Dispose() }
    }
    Add-Observation 'shutdown' @{elapsedMs=$clock.ElapsedMilliseconds-$closing; disconnected=$disconnected; listenerClosed=$true
        retryable=18-$disconnected; hostExit=$app.ExitCode; tapExit=$tee.ExitCode; serverExit=$server.ExitCode}
    Write-Output 'PASS natural host exit with 18 outstanding requests, tap and SDK server exited'
}

New-Item -ItemType Directory -Path $dir | Out-Null
try {
    foreach ($name in 'bin','page','profile','local','roaming','temp','work/src') {
        $null = [IO.Directory]::CreateDirectory("$dir/$name")
    }
    $report.inputs = @{}
    foreach ($name in 'ZanAgent.exe','WebView2Loader.dll','web_assets.bin') {
        $source = if ($name -eq 'ZanAgent.exe') { $exe } else { Join-Path (Split-Path $exe) $name }
        [IO.File]::Copy($source, "$dir/bin/$name")
        $report.inputs[$name] = (Get-FileHash -LiteralPath "$dir/bin/$name").Hash
    }
    $tapSource = Join-Path $PSScriptRoot 'editor.lsp-tap.cs'
    foreach ($file in $PSCommandPath,$tapSource,$lsp) {
        $report.inputs[(Split-Path $file -Leaf)] = (Get-FileHash -LiteralPath $file).Hash
    }
    & "$env:SystemRoot/Microsoft.NET/Framework64/v4.0.30319/csc.exe" /nologo /noconfig /reference:System.dll /target:exe "/out:$tap" $tapSource
    if ($LASTEXITCODE) { throw 'Cannot compile isolated stdio tap' }
    $editFile = 'src/Draft.zan'
    [IO.File]::WriteAllText("$root/src/App.zan", 'class QueueAnchor {}')
    [IO.File]::WriteAllText("$root/$editFile", 'class DiskDraft {}')
    $diskHash = (Get-FileHash -LiteralPath "$root/$editFile").Hash
    [IO.File]::WriteAllText("$dir/page/index.html", '<!doctype html><title>LSP queue</title>')
    $isolated = @{
        ZAN_AGENT_EXTERNAL_SDK='1'; ZAN_HOME=$sdkPath; ZAN_SDK_PATH=$sdkPath; ZAN_LSP_PATH=$tap
        TEST_REAL_ZAN_LSP=$lsp; TEST_LSP_REFERENCE_PROBE='0'; ZAN_WEBROOT="$dir/page"
        ZAN_STDLIB_DIR="$sdkPath/stdlib"; ZAN_PACKAGES_PATH="$sdkPath/packages"
        ZAN_TOOLCHAIN_DIR="$sdkPath/toolchain"; ZANC_PATH="$sdkPath/toolchain/zanc.exe"
        USERPROFILE="$dir/profile"; HOME="$dir/profile"; APPDATA="$dir/roaming"; LOCALAPPDATA="$dir/local"
        TEMP="$dir/temp"; TMP="$dir/temp"; LLM_API_KEY=''; LLM_BASE_URL=''; WEBVIEW2_USER_DATA_FOLDER="$dir/profile/webview"
    }
    $report.scheduler = @{shards=$env:ZAN_IO_SHARDS; workers=$env:ZAN_CO_WORKERS}
    $app = Start-Process -FilePath "$dir/bin/ZanAgent.exe" -WorkingDirectory $root -WindowStyle Hidden `
        -Environment $isolated -PassThru -RedirectStandardOutput "$dir/out.log" -RedirectStandardError "$dir/err.log"
    $deadline = $clock.ElapsedMilliseconds + 30000
    $base = $null
    while (!$app.HasExited -and $clock.ElapsedMilliseconds -lt $deadline) {
        if ((Get-Content -LiteralPath "$dir/out.log" -Raw) -cmatch 'dev server: (http://127\.0\.0\.1:\d+/[a-f0-9]{32}/)index\.html') {
            $base = $Matches[1]
            break
        }
        Start-Sleep -Milliseconds 100
    }
    if (!$base) { throw 'No isolated development server' }
    $handler = [Net.Http.HttpClientHandler]::new()
    $handler.UseProxy = $handler.AllowAutoRedirect = $false
    $handler.MaxConnectionsPerServer = 24
    $client = [Net.Http.HttpClient]::new($handler)
    $client.BaseAddress = $base
    $client.Timeout = [TimeSpan]::FromSeconds(12)
    $info = Receive-Reply (Start-Request wb_workspace_info)
    if (!$info.ok -or $info.rootPath -ne $root -or $info.lspPath -ne $tap.Replace('\','/')) { throw 'Wrong workspace or tap' }
    $null = Receive-Reply (Start-Request wb_lsp_start @{rootPath=$root; warmFile='src/App.zan'})
    $deadline = $clock.ElapsedMilliseconds + 30000
    do {
        $status = Receive-Reply (Start-Request wb_lsp_status) $deadline
        if ($status.warmed -and $status.running -and $status.workspaceRoot -eq $root) { break }
        if ($status.lastError -or $clock.ElapsedMilliseconds -ge $deadline) { throw 'Cannot warm the real LSP' }
        Start-Sleep -Milliseconds 100
    } while ($true)
    $tee = Get-FixtureChild $app $tap
    $server = Get-FixtureChild $tee $lsp
    # A blanket rejection of all legacy full text must not pass the race test.
    Assert-Symbol (Receive-Reply (Start-Request wb_lsp_symbols @{path=$editFile; content='class LegacyAllowed {}'})) 'LegacyAllowed'
    $closed = Receive-Reply (Start-Request wb_lsp_close @{path=$editFile})
    if (!$closed.ok -or !$closed.sent) { throw 'Cannot close the legacy control document' }
    $anchor = Receive-Reply (Start-Request wb_lsp_open @{path='src/App.zan'})
    $opened = Receive-Reply (Start-Request wb_lsp_open @{path=$editFile})
    if (!$anchor.ok -or !$opened.ok -or $anchor.version -le 0 -or $opened.version -le 0) { throw 'Open failed' }
    $ticket = @{path='src/App.zan'; documentVersion=$anchor.version; expectedRoot=$root
        lspSession=$anchor.lspSession; targetSeq=$anchor.targetSeq; openVersion=$anchor.openVersion}
    Assert-Symbol (Receive-Reply (Start-Request wb_lsp_symbols $ticket)) 'QueueAnchor'
    Assert-Symbol (Receive-Reply (Start-Request wb_lsp_symbols @{path=$editFile; documentVersion=$opened.version})) 'DiskDraft'
    Add-Observation 'ready' @{hostPid=$app.Id; tapPid=$tee.Id; lspPid=$server.Id; version=$opened.version}
    Test-EditAndRetry
    Test-QueueShutdown
    $report.passed = $true
} catch {
    $report.failure = $_.Exception.Message
    throw
} finally {
    try {
        Release-Barrier
        if ($client) { $client.Dispose() }
        if ($app -and !$app.HasExited) {
            $null = $app.CloseMainWindow()
            if (!$app.WaitForExit(5000)) {
                if ($app.Path -ne (Join-Path $dir 'bin\ZanAgent.exe')) { throw 'Refusing to terminate an unverified host' }
                $report.forced = $true
                $app.Kill($true)
                if (!$app.WaitForExit(5000)) { throw 'Fixture host still running' }
            }
        }
        foreach ($p in $app,$tee,$server) { if ($p) { $p.Dispose() } }
        $target = Get-Item -LiteralPath $dir
        if ($target.FullName -ne $dir -or $target.Parent.FullName -ne $parent -or
            $target.Name -notmatch '^zan-lsp-queue-[0-9a-f]{32}$' -or ($target.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw 'Unexpected queue fixture directory'
        }
        for ($i=1; $i -le 10; $i++) {
            try { Remove-Item -LiteralPath $target.FullName -Recurse -Force -ErrorAction Stop; break }
            catch [IO.IOException], [UnauthorizedAccessException] { if ($i -eq 10) { throw }; Start-Sleep -Milliseconds (100*$i) }
        }
        $report.cleaned = ![IO.Directory]::Exists($dir)
    } finally {
        if (!$report.cleaned -or $report.forced) { $report.passed = $false }
        if ($EvidenceDirectory) {
            $report | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath "$EvidenceDirectory/queue.json"
        }
    }
}
