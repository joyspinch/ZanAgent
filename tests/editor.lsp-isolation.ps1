# PowerShell 7.4+, Windows, exclusive desktop. Run against a development build.
# The empty page leaves the native RPCs as the only producer of LSP traffic.
# Default: four legacy sessions. -ProtocolProbe selects independent target races.
# -ReferenceProbe adds the controlled 1,002-location comparison to either run.
# -ConcurrentProbe measures health and workspace info alongside legacy refreshes.
param([string]$Executable = 'bin/ZanAgent.exe', [string]$Sdk = 'bin/sdk', [string]$EvidenceDirectory,
    [switch]$ReferenceProbe, [switch]$ProtocolProbe, [switch]$ConcurrentProbe)
$ErrorActionPreference = 'Stop'
if ($ConcurrentProbe -and $ProtocolProbe) { throw '-ProtocolProbe skips the refreshes required by -ConcurrentProbe' }
$sdkPath = (Resolve-Path -LiteralPath $Sdk).Path
$parent = (Resolve-Path -LiteralPath $env:TEMP).Path
$dir = Join-Path $parent ('zan-lsp-check-' + [guid]::NewGuid().ToString('N'))
$root = "$dir/work".Replace('\','/')
$tap = Join-Path $dir 'bin\LspTap.exe'
$app = $null
$issues = [Collections.Generic.List[string]]::new()
$sessions = [Collections.Generic.HashSet[string]]::new()
$opens = [Collections.Generic.List[hashtable]]::new()
$phase = if ($ProtocolProbe) { 'protocol' } else { 'legacy' }
$clock = [Diagnostics.Stopwatch]::StartNew()
$timeline = [Collections.Generic.List[object]]::new()
$tapProcesses = @{}
$barrier = ''
if ($EvidenceDirectory) {
    $EvidenceDirectory = (New-Item -ItemType Directory -Path $EvidenceDirectory).FullName
}

# Retain handles only for this fixture's tee processes. Windows can then report
# the exit time and code even if the process dies during a synchronous HTTP call.
function Watch-FixtureTap {
    if (!$EvidenceDirectory) { return }
    foreach ($process in [Diagnostics.Process]::GetProcessesByName('LspTap')) {
        try {
            if ($tapProcesses.ContainsKey($process.Id) -or $process.MainModule.FileName -ne $tap) { continue }
            $null = $process.Handle
            $tapProcesses[$process.Id] = $process
            $process = $null
        } catch {
            $timeline.Add(@{time=[DateTimeOffset]::Now.ToString('o'); event='tap-observation-error'; error=$_.Exception.Message})
        } finally { if ($process) { $process.Dispose() } }
    }
}

# Passive tracing only. Buffer observations until teardown.
function Trace-Barrier([string]$Event, $Pending = $null) {
    if (!$EvidenceDirectory) { return }
    $row = [ordered]@{time=[DateTimeOffset]::Now.ToString('o'); ms=$clock.ElapsedMilliseconds
        phase=$phase; barrier=$barrier; event=$Event}
    if ($Pending) { $row.httpTask = $Pending.Status.ToString() }
    $row.taps = @(foreach ($process in $tapProcesses.Values) {
        $state = @{pid=$process.Id}
        try {
            $state.alive = !$process.HasExited
            if (!$state.alive) {
                $state.exitTime = $process.ExitTime.ToString('o')
                $state.exitCode = $process.ExitCode
            }
        } catch { $state.error = $_.Exception.Message }
        $state
    })
    $timeline.Add($row)
}

# One ready runspace per endpoint so a blocked list call cannot delay observing
# the other replies. Never wait for a diagnostic client while the tap is held.
function Start-ConcurrentProbe {
    $reader = {
        param($Queue, $Ready, $Timings, $Kind)
        $ErrorActionPreference = 'Stop'
        $Ready.Set()
        foreach ($ticket in $Queue.GetConsumingEnumerable()) {
            $handler = [Net.Http.HttpClientHandler]::new()
            $handler.UseProxy = $false
            $handler.AllowAutoRedirect = $false
            $client = [Net.Http.HttpClient]::new($handler)
            $client.Timeout = [TimeSpan]::FromSeconds(30)
            $health = $ticket.uri -replace '/api/rpc$', '/__health__'
            $content = [Net.Http.StringContent]::new('{"method":"wb_workspace_info","params":{}}',
                [Text.Encoding]::UTF8, 'application/json')
            $http = $null
            $row = [ordered]@{barrier=$ticket.name; method=$Kind; success=$false
                holdAtSend=[IO.File]::Exists($ticket.hold); start=[DateTimeOffset]::Now.ToString('o')}
            $watch = [Diagnostics.Stopwatch]::StartNew()
            try {
                if ($Kind -eq '__health__') {
                    $http = $client.GetAsync($health).GetAwaiter().GetResult()
                } else {
                    $http = $client.PostAsync($ticket.uri, $content).GetAwaiter().GetResult()
                }
                $watch.Stop()
                $row.end = [DateTimeOffset]::Now.ToString('o')
                $row.holdAtReply = [IO.File]::Exists($ticket.hold)
                $row.status = [int]$http.StatusCode
                $data = $http.Content.ReadAsStringAsync().GetAwaiter().GetResult()
                if ($Kind -eq '__health__') {
                    $row.ready = $data -ceq 'ready'
                    $row.success = $http.IsSuccessStatusCode -and $row.ready
                } else {
                    $info = $data | ConvertFrom-Json
                    $row.rootMatch = $info.rootPath -eq $ticket.root
                    $row.success = $http.IsSuccessStatusCode -and $info.ok -and $row.rootMatch
                }
            } catch {
                $watch.Stop()
                if (!$row.end) { $row.end = [DateTimeOffset]::Now.ToString('o') }
                $row.error = $_.Exception.GetBaseException().GetType().Name
            } finally {
                $row.ms = [Math]::Round($watch.Elapsed.TotalMilliseconds, 3)
                $Timings.Enqueue([pscustomobject]$row)
                if ($http) { $http.Dispose() }
                $content.Dispose()
                $client.Dispose()
            }
        }
    }
    foreach ($kind in '__health__','wb_workspace_info') {
        $slot = @{queue=[Collections.Concurrent.BlockingCollection[object]]::new()
            ready=[Threading.ManualResetEventSlim]::new($false); ps=[PowerShell]::Create()}
        $probeReaders.Add($slot)
        $null = $slot.ps.AddScript($reader.ToString()).AddArgument($slot.queue).AddArgument($slot.ready).
            AddArgument($probeTimings).AddArgument($kind)
        $slot.job = $slot.ps.BeginInvoke()
        if (!$slot.ready.Wait(5000)) { throw "Concurrent reader not ready for $kind" }
    }
}

function Stop-ConcurrentProbe {
    $errors = [Collections.Generic.List[string]]::new()
    foreach ($slot in $probeReaders) { $slot.queue.CompleteAdding() }
    foreach ($slot in $probeReaders) {
        try {
            if ($slot.job) { $null = $slot.ps.EndInvoke($slot.job) }
        } catch { $errors.Add($_.Exception.GetBaseException().GetType().Name) }
        foreach ($failure in $slot.ps.Streams.Error) { $errors.Add($failure.Exception.GetType().Name) }
        $slot.ps.Dispose()
        $slot.queue.Dispose()
        $slot.ready.Dispose()
    }
    $rows = @($probeTimings.ToArray() | Sort-Object start)
    $json = ConvertTo-Json -InputObject $rows -Depth 5
    if ($EvidenceDirectory) {
        Set-Content -LiteralPath "$EvidenceDirectory/concurrent.json" -Value $json -ErrorAction Continue
        if ($errors.Count) {
            Set-Content -LiteralPath "$EvidenceDirectory/probe-errors.log" -Value $errors -ErrorAction Continue
        }
    } else {
        Write-Output $json
        foreach ($failure in $errors) { Write-Warning $failure }
    }
    if ($errors.Count -or $rows.Count -ne 12 -or $rows.success -contains $false) {
        $issues.Add('Concurrent refresh diagnostics failed or incomplete')
    }
}

function Invoke-WorkbenchRpc([string]$Method, [hashtable]$Payload = @{}) {
    $body = ConvertTo-Json -InputObject @{method=$Method; params=$Payload} -Depth 12 -Compress
    if ($barrier) { Trace-Barrier "$Method-start" }
    $sample = $null
    if ($ConcurrentProbe -and $Method -eq 'wb_list_files' -and
        $barrier -in 'refresh-same','refresh-add','refresh-sameAgain','refresh-remove') {
        $ticket = @{uri=$endpoint; name=$barrier; hold="$dir/bin/hold"; root=$root}
        foreach ($slot in $probeReaders) { $slot.queue.Add($ticket) }
        $sample = [ordered]@{barrier=$barrier; method=$Method; success=$false
            holdAtSend=[IO.File]::Exists($ticket.hold); start=[DateTimeOffset]::Now.ToString('o')}
        $watch = [Diagnostics.Stopwatch]::StartNew()
    }
    try {
        $reply = Invoke-RestMethod -Uri $endpoint -NoProxy -Method Post -ContentType 'application/json; charset=utf-8' `
            -Body ([Text.Encoding]::UTF8.GetBytes($body)) -TimeoutSec 30
        if ($sample) { $watch.Stop(); $sample.success = [bool]$reply.ok }
    } catch {
        if ($sample) { $sample.error = $_.Exception.GetBaseException().GetType().Name }
        throw
    } finally {
        if ($sample) {
            $watch.Stop()
            $sample.end = [DateTimeOffset]::Now.ToString('o')
            $sample.holdAtReply = [IO.File]::Exists($ticket.hold)
            $sample.ms = [Math]::Round($watch.Elapsed.TotalMilliseconds, 3)
            $probeTimings.Enqueue([pscustomobject]$sample)
        }
        if ($barrier) { Trace-Barrier "$Method-end" }
    }
    if ($EvidenceDirectory) {
        $row = @{time=[DateTimeOffset]::Now.ToString('o'); phase=$phase; session=$sessions.Count+1; method=$Method
            params=$Payload; reply=$reply}
        if ($phase -ne 'legacy') { $row.session = $reply.lspSession ?? $Payload.lspSession }
        Add-Content -LiteralPath "$EvidenceDirectory/rpc.jsonl" -Value (ConvertTo-Json $row -Depth 24 -Compress)
    }
    return $reply
}

function Wait-LspRoot([string]$Workspace) {
    for ($i=0; $i -lt 300; $i++) {
        $status = Invoke-WorkbenchRpc wb_lsp_status
        if ($status.warmed -and $status.running -and $status.workspaceRoot -eq $Workspace) {
            $script:warmStatus = $status
            Watch-FixtureTap
            Trace-Barrier 'warmed'
            return
        }
        if ($status.lastError) { throw $status.lastError }
        Start-Sleep -Milliseconds 100
    }
    throw "LSP not ready for $Workspace"
}

function Set-LspRoot([string]$FromRoot, [string]$ToRoot) {
    $info = Invoke-WorkbenchRpc wb_set_project @{path=$ToRoot; expectedRoot=$FromRoot}
    if (!$info.ok -or $info.rootPath -ne $ToRoot) { throw "Cannot switch to $ToRoot" }
    Wait-LspRoot $ToRoot
}

function Read-EditorSource([string]$Workspace, [string]$File) {
    $read = Invoke-WorkbenchRpc wb_read_file @{expectedRoot=$Workspace; path=$File; withDigest=$true}
    if (!$read.ok -or !$read.digest -or !$read.rawDigest) { throw "Cannot read $File" }
    return $read
}

function Add-SingleOpen($Reply, [string]$File, [string]$Text, [switch]$Warm) {
    $seq = $Reply.targetSeq
    if ($warmStatus.lspSession -le 0 -or $Reply.lspSession -ne $warmStatus.lspSession -or
        ($seq -isnot [int] -and $seq -isnot [long]) -or $seq -le 0 -or ($opens.Count -and $seq -le $opens[-1].seq) -or
        (!$Warm -and ($Reply.path -cne $File -or $Reply.fullPath -ne "$($warmStatus.workspaceRoot)/$File" -or
            $Reply.version -le 0 -or $seq -le $warmStatus.targetSeq))) { throw "Invalid activation for $File" }
    $opens.Add(@{uri="untitled:Single-$($Reply.lspSession)-$seq.zan"; seq=$seq; path=$File
        version=$Reply.version; text=$Text})
}

function Test-LocalDocument([string]$Workspace, [string]$File) {
    $disk = Read-EditorSource $Workspace $File
    $opens.Clear()
    if ($warmStatus.targetIsolation) {
        if ($warmStatus.mainTarget -cne '') { throw "Expected standalone workspace $Workspace" }
        # The child rejects its nested entry and warms its only top-level
        # source, Child.zan. Grand.zan is owned only after the next switch.
        if ($Workspace -in "$root/server","$root/server/nested") {
            if ($warmStatus.targetSeq -ne 1) { throw "Wrong warm ticket in $Workspace" }
            Add-SingleOpen $warmStatus $File $disk.content -Warm
        } elseif ($warmStatus.targetSeq -ne 0) { throw "Unexpected warm document in $Workspace" }
    }
    $opened = Invoke-WorkbenchRpc wb_lsp_open @{path=$File; content=$disk.content}
    if (!$opened.ok -or $opened.version -le 0) { throw "Local open failed for $File" }
    if ($warmStatus.targetIsolation) { Add-SingleOpen $opened $File $disk.content }
    # A fresh class name distinguishes a real server edit from reading disk on return.
    $name = 'EditedProbe' + $sessions.Count
    $content = $disk.content -creplace '^class \w+', "class $name"
    if ($content -ceq $disk.content) { throw "No edit for $File" }
    $edit = @{path=$File; baseVersion=$opened.version; content=$content}
    if ((Invoke-WorkbenchRpc wb_lsp_status).incrementalSync) {
        $edit.range = @{start=@{line=0; character=6}; end=@{line=0; character=$disk.content.IndexOf(' {')}}
        $edit.content = $name
    }
    $changed = Invoke-WorkbenchRpc wb_lsp_change $edit
    if (!$changed.ok -or $changed.version -le $opened.version) { throw "Local edit failed for $File" }
    if ($warmStatus.targetIsolation) {
        if ($changed.lspSession -ne $opened.lspSession -or $changed.targetSeq -ne $opened.targetSeq) {
            throw "Edit left its activation for $File"
        }
        $opens[-1].change = $changed.version
    }
    $version = $changed.version
    $stale = Invoke-WorkbenchRpc wb_lsp_symbols @{path=$File; documentVersion=$opened.version}
    if (!$stale.staleDocument -or $stale.ok) { throw "Stale version accepted for $File" }
    $symbols = Invoke-WorkbenchRpc wb_lsp_symbols @{path=$File; documentVersion=$version}
    if (!$symbols.ok -or (ConvertTo-Json -InputObject $symbols.symbols -Depth 12) -notmatch $name) {
        throw "Server missed the local unsaved edit in $File"
    }
    return @{path=$File; content=$content; expectedDigest=$disk.digest; expectedRaw=$disk.rawDigest; baseVersion=$version}
}

function Test-ForeignDocument([string]$Workspace, [string]$File) {
    $read = Read-EditorSource $Workspace $File
    $text = $read.content + "`r`n// unsaved"
    # Call native entry points even when a new editor would suppress the RPC.
    $open = Invoke-WorkbenchRpc wb_lsp_open @{path=$File; content=$text}
    $fromDisk = Invoke-WorkbenchRpc wb_lsp_open @{path=$File}
    $change = Invoke-WorkbenchRpc wb_lsp_change @{path=$File; content=$text}
    if ($open.ok -or $open.version -gt 0 -or $fromDisk.ok -or !$fromDisk.outsideProject) { $issues.Add("open $File") }
    if ($change.ok -or $change.version -gt 0) { $issues.Add("change $File") }
    $point = @{line=0; character=0}
    $patch = Invoke-WorkbenchRpc wb_lsp_change @{path=$File; baseVersion=[int]$change.version
        range=@{start=$point; end=$point}; content='// delta'}
    if ($patch.ok) { $issues.Add("incremental change $File") }
    $legacy = Invoke-WorkbenchRpc wb_lsp_symbols @{path="$Workspace/$File"; content=$text}
    if ($legacy.ok) { $issues.Add("legacy query with content $File") }
    $diag = Invoke-WorkbenchRpc wb_lsp_diagnostics @{path=$File}
    if ($diag.version -gt 0 -or $diag.diagnostics.Count) { $issues.Add("diagnostics $File") }
}

function Test-TemporaryBlock([hashtable]$Entry) {
    $key = "$root/server-tools".ToLowerInvariant()
    $hash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData(
        [Text.Encoding]::UTF8.GetBytes($key))).ToLowerInvariant()
    $saves = "$dir/local/ZanWorkbench/saves"
    $null = New-Item -ItemType Directory -Path $saves -Force
    $journal = "$saves/$hash.pending"
    $request = @{path=$Entry.path; documentVersion=$Entry.baseVersion}
    foreach ($mode in 'occupied','journal','invalidJournal') {
        $owner = $null
        try {
            if ($mode -eq 'occupied') {
                $created = $false
                $owner = [Threading.EventWaitHandle]::new($false, [Threading.EventResetMode]::ManualReset,
                    "Global\ZanAgent.Save.$hash", [ref]$created)
                if (!$created) { throw 'Unexpected existing owner for isolated directory' }
            } elseif ($mode -eq 'journal') {
                $null = New-Item -ItemType File -Path $journal
            } else {
                $null = New-Item -ItemType Directory -Path $journal
            }
            # A blocked ancestor must prevent a provisional manifest from
            # retiring the editor's unsaved document during a tree refresh.
            Set-Content -LiteralPath "$key/zan.proj" -Value 'name = Staging'
            if ($mode -eq 'occupied') {
                $recheck = Invoke-WorkbenchRpc wb_lsp_open @{path=$Entry.path; content='class ShouldNeverArrive {}'}
                $deferred = Invoke-WorkbenchRpc wb_lsp_symbols $request
                if (!$recheck.retry -or !$deferred.retry -or $deferred.ok) { $issues.Add('Reopen reused a blocked path') }
            }
            $tree = Invoke-WorkbenchRpc wb_list_files
            if (!$tree.ok -or $tree.projects.path -notcontains 'server-tools') { throw "Missing staged manifest for $mode" }
            foreach ($method in 'wb_lsp_symbols','wb_lsp_diagnostics','wb_lsp_open','wb_lsp_change') {
                $payload = if ($method -in 'wb_lsp_open','wb_lsp_change') {
                    @{path=$Entry.path; content='class ShouldNeverArrive {}'}
                } else { $request }
                $blocked = Invoke-WorkbenchRpc $method $payload
                if (!$blocked.retry -or $blocked.ok -or $blocked.outsideProject -or $blocked.staleDocument) {
                    $issues.Add("$mode did not defer $method")
                }
            }
        } finally {
            if (Test-Path -LiteralPath "$key/zan.proj") {
                Rename-Item -LiteralPath "$key/zan.proj" -NewName "$mode.txt"
            }
            if ($owner) { $owner.Dispose() }
            if (Test-Path -LiteralPath $journal) { Rename-Item -LiteralPath $journal -NewName "$mode.inactive" }
        }
        # Retry directly, no list, new open or full-text resync in between.
        $live = Invoke-WorkbenchRpc wb_lsp_symbols $request
        if (!$live.ok -or $live.symbols.name -notcontains 'EditedProbe0') { throw "$mode lost the unsaved version" }
    }
}

function Wait-Tap([string]$Name) {
    for ($i=0; $i -lt 300 -and !(Test-Path -LiteralPath "$dir/bin/waiting"); $i++) {
        Start-Sleep -Milliseconds 10
    }
    if (!(Test-Path -LiteralPath "$dir/bin/waiting")) {
        Trace-Barrier 'waiting-missing'
        throw "No outstanding LSP request for $Name"
    }
    Trace-Barrier 'waiting-observed'
    Rename-Item -LiteralPath "$dir/bin/waiting" -NewName "$Name.waiting"
}

function Invoke-HeldRpc([string]$Name, [string]$Method, [hashtable]$Request, [scriptblock]$During) {
    $barrier = $Name
    $task = $null
    $handler = [Net.Http.HttpClientHandler]::new()
    $handler.UseProxy = $false
    $client = [Net.Http.HttpClient]::new($handler)
    $client.Timeout = [TimeSpan]::FromSeconds(10)
    $body = ConvertTo-Json @{method=$Method; params=$Request} -Depth 12 -Compress
    $content = [Net.Http.StringContent]::new($body, [Text.Encoding]::UTF8, 'application/json')
    try {
        Trace-Barrier 'before-hold'
        Set-Content -LiteralPath "$dir/bin/hold" -Value $Name
        try {
            Trace-Barrier "$Method-post"
            $task = $client.PostAsync($endpoint, $content)
            Wait-Tap $Name
            Trace-Barrier 'during-start' $task
            & $During
        } finally {
            Trace-Barrier 'before-release' $task
            Rename-Item -LiteralPath "$dir/bin/hold" -NewName "$Name.released"
            Trace-Barrier 'released' $task
        }
        $http = $task.GetAwaiter().GetResult()
        Trace-Barrier "$Method-reply" $task
        try {
            $null = $http.EnsureSuccessStatusCode()
            $answer = $http.Content.ReadAsStringAsync().GetAwaiter().GetResult() | ConvertFrom-Json
        } finally { $http.Dispose() }
        if ($EvidenceDirectory) {
            Set-Content -LiteralPath "$EvidenceDirectory/$Name.json" -Value (ConvertTo-Json $answer -Depth 16)
            if ($ProtocolProbe) { Set-Content -LiteralPath "$EvidenceDirectory/$Name-request.json" -Value $body }
        }
        return $answer
    } finally {
        Trace-Barrier 'held-rpc-end' $task
        $content.Dispose()
        $client.Dispose()
    }
}

function Test-RefreshDuringQuery([hashtable]$Entry) {
    $request = @{path=$Entry.path; documentVersion=$Entry.baseVersion}
    foreach ($mode in 'same','add','sameAgain','remove','nativeAdd','nativeEdit','nativeRemove') {
        $answer = Invoke-HeldRpc "refresh-$mode" wb_lsp_symbols $request {
            if ($mode -eq 'add') { Set-Content -LiteralPath "$root/unopened/package.json" -Value '{}' }
            if ($mode -eq 'remove') {
                Rename-Item -LiteralPath "$root/unopened/package.json" -NewName 'former-package.json'
            }
            if ($mode -eq 'nativeRemove') {
                $deleted = Invoke-WorkbenchRpc wb_delete_file @{rootPath=$root; path='unopened/go.mod'}
                if (!$deleted.ok) { throw 'Cannot delete unopened manifest' }
            } elseif ($mode -in 'nativeAdd','nativeEdit') {
                $written = Invoke-WorkbenchRpc wb_write_file @{expectedRoot=$root; path='unopened/go.mod'; content=$mode}
                if (!$written.ok) { throw "Cannot write unopened manifest for $mode" }
            } else {
                $tree = Invoke-WorkbenchRpc wb_list_files
                if (!$tree.ok -or ($tree.projects.path -contains 'unopened') -ne ($mode -in 'add','sameAgain')) {
                    throw "Unexpected tree for $mode"
                }
            }
        }
        if ($mode -in 'add','remove','nativeAdd','nativeRemove') {
            if (!$answer.staleDocument -or $answer.ok) { $issues.Add("Unopened boundary missed for $mode") }
        } elseif (!$answer.ok -or $answer.symbols.name -notcontains 'EditedProbe0') {
            $issues.Add("Unchanged tree invalidated $mode")
        }
    }
}

function Test-ReferenceBatch([hashtable]$Position, [string]$SourceRoot = $root) {
    # Opt-in controlled server output, separate from the real references assertion.
    $point = @{line=0; character=0}
    $range = @{start=$point; end=$point}
    $folder = "$SourceRoot/reference-batch/shared"
    $null = New-Item -ItemType Directory -Path "$folder/nested" -Force
    Set-Content -LiteralPath "$folder/nested/go.mod" -Value ''
    $rows = @(foreach ($i in 1..1000) {
        Set-Content -LiteralPath "$folder/Ref$i.zan" -Value "class Ref$i {}"
        @{uri="file:///$folder/Ref$i.zan"; range=$range}
    })
    Set-Content -LiteralPath "$folder/nested/Excluded.zan" -Value 'class Excluded {}'
    $rows += @{uri="file:///$folder/nested/Excluded.zan"; range=$range}
    $rows += @{uri="file:///$SourceRoot/server/Child.zan"; range=$range}
    if (!(Invoke-WorkbenchRpc wb_list_files).ok) { throw 'Cannot refresh reference boundaries' }
    $fixture = "$dir/bin/references.json"
    Set-Content -LiteralPath $fixture -Value (ConvertTo-Json -InputObject $rows -Depth 8 -Compress)
    try {
        $watch = [Diagnostics.Stopwatch]::StartNew()
        $reply = Invoke-WorkbenchRpc wb_lsp_references $Position
        $watch.Stop()
        if (!$reply.ok -or $reply.locations.Count -ne 1000) { throw 'Wrong large reference count' }
        for ($i=1; $i -le 1000; $i++) {
            if ($reply.locations[$i-1].fullPath -ne "$folder/Ref$i.zan") { throw "Wrong reference $i" }
        }
        Write-Output "Controlled references 1002 inputs, 1000 local, RPC plus evidence logging $($watch.ElapsedMilliseconds) ms"
        if ($Position.lspSession) {
            # Keep the 1,002-row baseline identical. Test non-project siblings separately.
            $cross = @($rows[0], @{uri="file:///$($Position.expectedRoot)/tests/Other.zan"; range=$range})
            Set-Content -LiteralPath $fixture -Value (ConvertTo-Json -InputObject $cross -Depth 8 -Compress)
            $filtered = Invoke-WorkbenchRpc wb_lsp_references $Position
            if (!$filtered.ok -or $filtered.locations.Count -ne 1 -or
                $filtered.locations[0].fullPath -ne "$folder/Ref1.zan") { throw 'Cross-target reference leaked' }
        }
    } finally { Rename-Item -LiteralPath $fixture -NewName 'references.used' }
}

function Test-SourceReferences([string]$FromRoot) {
    $phase = 'references'
    $workspace = "$dir/references".Replace('\','/')
    $null = New-Item -ItemType Directory -Path "$workspace/src/server","$workspace/tests" -Force
    Set-Content -LiteralPath "$workspace/src/server/zan.proj" -Value 'name = Child'
    Set-Content -LiteralPath "$workspace/src/server/Child.zan" -Value 'class Child {}'
    Set-Content -LiteralPath "$workspace/tests/Other.zan" -Value 'class Other {}'
    $prior = @(Get-WireLogs).Name
    Set-LspRoot $FromRoot $workspace
    if (!$warmStatus.targetIsolation -or $warmStatus.mainTarget -cne 'src/' -or $warmStatus.lspSession -le 0) {
        throw 'Missing reference target'
    }
    $ticket = @{expectedRoot=$workspace; path='src/Query.zan'; lspSession=$warmStatus.lspSession; targetSeq=0}
    $text = 'class QueryProbe { public int OriginalValue() { return 1; } }'
    Set-Content -LiteralPath "$workspace/src/Query.zan" -Value $text -NoNewline
    $opened = Open-ProbeDocument $ticket $text
    $position = $ticket + @{documentVersion=$opened.version; line=0; character=8}
    $real = Invoke-WorkbenchRpc wb_lsp_references $position
    if (!$real.ok -or !$real.locations.Count -or @($real.locations | Where-Object path -ne $ticket.path).Count) {
        throw 'Unexpected real source references'
    }
    Test-ReferenceBatch $position "$workspace/src"
    $logs = @(Get-WireLogs $prior)
    if ($logs.Count -ne 1) { throw 'Reference query launched another target' }
    $frames = @(Read-Wire $logs[0].FullName)
    Assert-Initialize $frames[0] $workspace $false
    $queries = @($frames | Where-Object method -eq 'textDocument/references')
    if ($queries.Count -ne 3 -or @($queries | Where-Object {
        $_.params.textDocument.uri -cne "file:///$workspace/src/Query.zan"
    }).Count) { throw 'Misrouted reference query' }
}

function Test-ManifestChanges([hashtable]$Entry) {
    $file = $Entry.path
    $manifest = 'server-tools/zan.proj'
    $added = @{path=$manifest; content="name = Tools`n"; expectedDigest='missing'; expectedRaw='missing'}
    # Source first, manifest last. No didSave for the newly detached document.
    $batch = Invoke-WorkbenchRpc wb_lsp_save_batch @{op='save'; editor=$true; expectedRoot=$root; files=@($Entry,$added)}
    if (!$batch.ok -or (Read-EditorSource $root $file).content -cne $Entry.content) { throw 'Boundary batch failed' }
    foreach ($mode in 'native','external') {
        if ($mode -eq 'external') {
            Set-Content -LiteralPath "$root/server-tools/package.json" -Value '{}'
            $tree = Invoke-WorkbenchRpc wb_list_files
            if (!$tree.ok -or $tree.files.path -contains $file) { throw 'Tree missed new package.json' }
        }
        $old = Invoke-WorkbenchRpc wb_lsp_symbols @{path=$file; documentVersion=$Entry.baseVersion}
        if ($old.ok -or !$old.outsideProject) { $issues.Add("$mode accepted previous document") }
        Test-ForeignDocument $root $file
        $saved = Invoke-WorkbenchRpc wb_lsp_save @{expectedRoot=$root; path=$file}
        if (!$saved.ok) { throw "$mode blocked disk-only save" }
        if ($mode -eq 'native') {
            $deleted = Invoke-WorkbenchRpc wb_delete_file @{rootPath=$root; path=$manifest}
            if (!$deleted.ok) { throw 'Cannot remove native manifest' }
        } else {
            Rename-Item -LiteralPath "$root/server-tools/package.json" -NewName 'former-package.json'
            $tree = Invoke-WorkbenchRpc wb_list_files
            if (!$tree.ok -or $tree.files.path -notcontains $file) { throw 'Tree missed removed package.json' }
        }
        $stale = Invoke-WorkbenchRpc wb_lsp_symbols @{path=$file; documentVersion=$Entry.baseVersion}
        if (!$stale.staleDocument -or $stale.ok) { $issues.Add("$mode reused closed version") }
        $opened = Invoke-WorkbenchRpc wb_lsp_open @{path=$file}
        if (!$opened.ok -or $opened.version -le $Entry.baseVersion) { throw "$mode reopen failed" }
        if ($warmStatus.targetIsolation) { Add-SingleOpen $opened $file $Entry.content }
        $Entry.baseVersion = $opened.version
        $live = Invoke-WorkbenchRpc wb_lsp_symbols @{path=$file; documentVersion=$opened.version}
        if (!$live.ok -or $live.symbols.name -notcontains 'EditedProbe3') { throw "$mode lost local symbols" }
    }
}

function Get-WireLogs($Except) {
    Get-ChildItem -LiteralPath "$dir/bin" -Filter '*.wire' | Where-Object { $_.Name -notin $Except }
}

function Read-Wire([string]$Path) {
    # RpcStdioTransport sends one compact JSON line following each Content-Length header.
    Get-Content -LiteralPath $Path -Encoding utf8 |
        Where-Object { $_.StartsWith('{') } | ForEach-Object { ConvertFrom-Json -InputObject $_ }
}

function Assert-Initialize($Message, [string]$Workspace, [bool]$Single) {
    $p = $Message.params
    if ($Message.method -cne 'initialize') { throw "Missing native initialize for $Workspace" }
    if ($Single) {
        if ('rootPath' -notin $p.psobject.Properties.Name -or 'rootUri' -notin $p.psobject.Properties.Name -or
            $null -ne $p.rootPath -or $null -ne $p.rootUri -or $p.workspaceFolders -isnot [array] -or
            $p.workspaceFolders.Count) { throw "Standalone initialize exposed a workspace for $Workspace" }
    } elseif ($p.rootPath -ne $Workspace -or ($warmStatus.targetIsolation -and $p.rootUri -ne "file:///$Workspace")) {
        throw "Wrong initialize root for $Workspace"
    }
}

function Assert-SingleTraffic($Messages) {
    # Consume confirmed activations in order, including automatic warmups.
    $index = 0
    $active = $null
    $lastVersion = 0
    foreach ($message in $Messages) {
        if ($message.method -notlike 'textDocument/*') { continue }
        $td = $message.params.textDocument
        if ($message.method -eq 'textDocument/didOpen') {
            if ($active -or $index -ge $opens.Count) { throw "Unexpected activation $($td.uri)" }
            $active = $opens[$index++]
            if ($td.text -cne $active.text -or $td.version -le $lastVersion -or
                ($active.version -and $td.version -ne $active.version)) { throw "Wrong snapshot for $($active.path)" }
            $lastVersion = $td.version
        }
        if (!$active -or $td.uri -cne $active.uri) { throw "Unbound $($message.method) for $($td.uri)" }
        if ($message.method -eq 'textDocument/didChange') {
            if ($td.version -ne $active.change -or $td.version -le $lastVersion) { throw "Wrong change for $($td.uri)" }
            $lastVersion = $td.version
        }
        if ($message.method -eq 'textDocument/didClose') {
            if ($active.change -and $lastVersion -ne $active.change) { throw "Edit lost before close for $($td.uri)" }
            $active = $null
        }
    }
    if ($index -ne $opens.Count -or !$active -or ($active.change -and $lastVersion -ne $active.change)) {
        throw 'Missing standalone document or edit'
    }
}

function Test-LspTraffic([string]$Workspace, [hashtable]$Local, [bool]$Saved) {
    # A real response drains earlier notifications without assuming a sleep time.
    $symbolReply = Invoke-WorkbenchRpc wb_lsp_symbols @{path=$Local.path; documentVersion=$Local.baseVersion}
    if (!$symbolReply.ok) { throw "Local document lost in $Workspace" }
    if ($warmStatus.targetIsolation) {
        $final = Invoke-WorkbenchRpc wb_lsp_status
        if ($final.workspaceRoot -ne $Workspace -or $final.lspSession -ne $warmStatus.lspSession -or
            $opens[-1].path -cne $Local.path -or $opens[-1].seq -ne $final.targetSeq) {
            throw "Wrong final activation in $Workspace"
        }
    }
    $logs = @(Get-ChildItem -LiteralPath "$dir/bin" -Filter '*.wire' | Where-Object { !$sessions.Contains($_.Name) })
    if ($logs.Count -ne 1) { throw "Expected one fresh LSP session for $Workspace, got $($logs.Count)" }
    $null = $sessions.Add($logs[0].Name)
    if ($EvidenceDirectory) {
        Copy-Item -LiteralPath $logs[0].FullName -Destination "$EvidenceDirectory/session-$($sessions.Count).wire"
    }
    $messages = @(Read-Wire $logs[0].FullName)
    Assert-Initialize $messages[0] $Workspace $warmStatus.targetIsolation
    if ($warmStatus.targetIsolation) { Assert-SingleTraffic $messages }
    $methods = @(foreach ($message in $messages) {
        if ($message.method -notlike 'textDocument/*') { continue }
        if ($warmStatus.targetIsolation) { $message.method; continue }
        $actual = ([uri]$message.params.textDocument.uri).LocalPath.Replace('\','/')
        if ($actual -ne "$Workspace/$($Local.path)") {
            $issues.Add("$Workspace sent $($message.method) for $actual")
        } else { $message.method }
    })
    if (($Workspace -eq "$root/server/nested" -or ($warmStatus.targetIsolation -and $Workspace -eq "$root/server")) -and
        ($methods.Count -lt 2 -or $methods[0] -ne 'textDocument/didOpen' -or $methods[1] -ne 'textDocument/documentSymbol')) {
        throw "Expected automatic warmup of the owned $($Local.path) before the editor edit"
    }
    if ($sessions.Count -eq 4) {
        # Include the symbol request before the batch and the final barrier.
        $tail = ($methods | Select-Object -Last 8) -join ','
        $cycle = 'textDocument/didClose,textDocument/didOpen,textDocument/documentSymbol'
        if ($tail -ne "textDocument/documentSymbol,$cycle,$cycle,textDocument/documentSymbol") {
            $issues.Add("Unexpected traffic while changing project manifests: $tail")
        }
    }
    if ($sessions.Count -eq 1 -and ($methods -contains 'textDocument/didClose' -or
        @($methods -eq 'textDocument/didOpen').Count -ne 1 -or @($methods -eq 'textDocument/didChange').Count -ne 1)) {
        $issues.Add('Temporary block or tree refresh closed/replaced the unsaved document')
    }
    $required = @('didOpen','didChange','documentSymbol')
    if ($Saved) { $required += 'didSave' }
    foreach ($method in $required) {
        if ($methods -notcontains "textDocument/$method") { throw "Missing local $method for $Workspace" }
    }
    Write-Output "Observed $Workspace $($methods -join ', ')"
}

function Open-ProbeDocument([hashtable]$Ticket, [string]$Text) {
    $request = $Ticket + @{content=$Text}
    if ($Ticket.targetSeq) { $request.active = $true }
    # A cold auxiliary process reserves one ticket across all warming retries.
    for ($i=0; $i -lt 120; $i++) {
        $reply = Invoke-WorkbenchRpc wb_lsp_open $request
        if ($reply.lspSession -ne $Ticket.lspSession -or $reply.targetSeq -ne $Ticket.targetSeq) {
            throw "Activation changed for $($Ticket.path)"
        }
        if (!$reply.warming) { break }
        Start-Sleep -Milliseconds 100
    }
    if (!$reply.ok -or $reply.version -le 0 -or $reply.path -cne $Ticket.path -or
        $reply.fullPath -ne "$($Ticket.expectedRoot)/$($Ticket.path)") { throw "Open failed for $($Ticket.path)" }
    if ($Ticket.targetSeq) { Add-SingleOpen $reply $Ticket.path $Text }
    return $reply
}

function Assert-Symbol([hashtable]$Ticket, $Version, [string]$Symbol) {
    $answer = Invoke-WorkbenchRpc wb_lsp_symbols ($Ticket + @{documentVersion=$Version})
    if (!$answer.ok -or $answer.symbols.name -cnotcontains $Symbol) { throw "Lost $Symbol at version $Version" }
}

function Assert-Stale([string]$Method, [hashtable]$Request) {
    $reply = Invoke-WorkbenchRpc $Method $Request
    if ($reply.ok -or $reply.sent -or !($reply.staleDocument -or $reply.staleTarget)) {
        throw "$Method accepted or misclassified a stale request for $($Request.path)"
    }
}

function Test-WarmBoundary([string]$From, [string]$To, [bool]$CreateSource) {
    $phase = Split-Path $To -Leaf
    $barrier = $phase
    $null = New-Item -ItemType Directory -Path $To
    if (!$CreateSource) {
        $null = New-Item -ItemType Directory -Path "$To/src"
        Set-Content -LiteralPath "$To/src/App.zan" -Value 'class Detached {}'
    }
    $prior = @(Get-WireLogs).Name
    $initialTarget = if ($CreateSource) { '' } else { 'src/' }
    $expected = if ($CreateSource) { 'src/' } else { '' }
    Trace-Barrier 'before-hold'
    Set-Content -LiteralPath "$dir/bin/hold" -Value $phase
    try {
        $info = Invoke-WorkbenchRpc wb_set_project @{path=$To; expectedRoot=$From}
        if (!$info.ok -or $info.rootPath -ne $To) { throw "Cannot switch to $To" }
        Wait-Tap $phase
        Watch-FixtureTap
        Trace-Barrier 'during-start'
        $initial = Invoke-WorkbenchRpc wb_lsp_status
        $starting = @(Get-WireLogs $prior)
        if ($starting.Count -ne 1 -or !$initial.warming -or $initial.workspaceRoot -ne $To -or
            !$initial.targetIsolation -or $initial.lspSession -le 0 -or $initial.mainTarget -cne $initialTarget) {
            throw "Wrong initial target in $phase"
        }
        if ($CreateSource) {
            $null = New-Item -ItemType Directory -Path "$To/src"
            foreach ($id in 'Alpha','Beta') { Set-Content -LiteralPath "$To/src/$id.zan" -Value "class $id {}" }
        } else { Set-Content -LiteralPath "$To/src/package.json" -Value '{}' }
        $tree = Invoke-WorkbenchRpc wb_list_files
        if (!$tree.ok -or ($tree.projects.path -contains 'src') -eq $CreateSource -or
            ($CreateSource -and $tree.files.path -notcontains 'src/Beta.zan')) { throw "Wrong tree in $phase" }
    } finally {
        Trace-Barrier 'before-release'
        Rename-Item -LiteralPath "$dir/bin/hold" -NewName "$phase.released"
        Trace-Barrier 'released'
        $barrier = ''
    }
    # No second list or start may repair a missed transition.
    Wait-LspRoot $To
    if ($warmStatus.mainTarget -cne $expected -or $warmStatus.lspSession -le $initial.lspSession) {
        throw "Warmup retained the obsolete target in $phase"
    }
    if ($CreateSource) {
        Assert-Stale wb_lsp_open @{expectedRoot=$To; path='src/Alpha.zan'; lspSession=$initial.lspSession
            targetSeq=0; content='class Retired {}'}
        $docs = foreach ($id in 'Alpha','Beta') {
            $ticket = @{expectedRoot=$To; path="src/$id.zan"; lspSession=$warmStatus.lspSession; targetSeq=0}
            $opened = Open-ProbeDocument $ticket "class $id {}"
            @{ticket=$ticket; version=$opened.version; name=$id}
        }
        foreach ($doc in $docs) { Assert-Symbol $doc.ticket $doc.version $doc.name }
    } else {
        $blocked = Invoke-WorkbenchRpc wb_lsp_open @{path='src/App.zan'; expectedRoot=$To}
        if ($blocked.ok -or !$blocked.outsideProject) { throw 'Detached src still accepted' }
    }
    $logs = @(Get-WireLogs $prior)
    if ($logs.Count -ne 2) { throw "Expected initial and replacement transports in $phase" }
    foreach ($log in $logs) {
        $frames = @(Read-Wire $log.FullName)
        $original = $log.Name -eq $starting[0].Name
        Assert-Initialize $frames[0] $To ($original -eq $CreateSource)
        foreach ($frame in $frames) {
            if ($frame.method -notlike 'textDocument/*') { continue }
            if (!$CreateSource -or $original -or $frame.params.textDocument.uri -cnotin
                "file:///$To/src/Alpha.zan","file:///$To/src/Beta.zan") { throw "Cross-target warmup in $phase" }
        }
    }
}

function Assert-Diagnostics([hashtable]$Ticket, $Version, [bool]$ExpectError) {
    for ($i=0; $i -lt 100; $i++) {
        $reply = Invoke-WorkbenchRpc wb_lsp_diagnostics ($Ticket + @{documentVersion=$Version})
        if (!$reply.ok -or $reply.path -cne $Ticket.path -or $reply.lspSession -ne $Ticket.lspSession -or
            $reply.targetSeq -ne $Ticket.targetSeq) { throw 'Diagnostics followed the wrong activation' }
        if (!$reply.pending) {
            if ($reply.version -ne $Version -or $reply.diagnostics -isnot [array] -or
                ($reply.diagnostics.severity -contains 1) -ne $ExpectError) { throw "Wrong diagnostics for $($Ticket.path)" }
            return
        }
        Start-Sleep -Milliseconds 100
    }
    throw "Diagnostics remained pending for $($Ticket.path)"
}

function Test-SingleTickets([string]$Workspace) {
    $opens.Clear()
    $base = @{expectedRoot=$Workspace; lspSession=$warmStatus.lspSession}
    $seq = $warmStatus.targetSeq + 1
    $bad = $base + @{path='tests/Bad.zan'; targetSeq=$seq}
    $cancel = $base + @{path='tests/Good.zan'; targetSeq=$seq+1}
    $good = $base + @{path='tests/Good.zan'; targetSeq=$seq+2}
    $broken = 'class Broken { public int Missing() { return 1 + ; } }'
    $clean = 'class CleanProbe { public int Value() { return 1; } }'
    Set-Content -LiteralPath "$Workspace/tests/Bad.zan" -Value $broken
    Set-Content -LiteralPath "$Workspace/tests/Good.zan" -Value $clean
    $first = Open-ProbeDocument $bad $broken
    Assert-Diagnostics $bad $first.version $true
    $closed = Invoke-WorkbenchRpc wb_lsp_close ($cancel + @{documentVersion=0})
    if (!$closed.ok -or $closed.sent) { throw 'Future close evicted the active target' }
    Assert-Stale wb_lsp_open ($cancel + @{active=$true; content=$clean})
    Assert-Diagnostics $bad $first.version $true
    $second = Open-ProbeDocument $good $clean
    Assert-Stale wb_lsp_open ($bad + @{active=$true; content=$broken})
    Assert-Stale wb_lsp_close ($bad + @{documentVersion=$first.version})
    Assert-Stale wb_lsp_diagnostics ($bad + @{documentVersion=$first.version})
    Assert-Diagnostics $good $second.version $false
    Assert-Symbol $good $second.version 'CleanProbe'
}

function Test-ProbeSaves([hashtable]$Ticket, $Old, $Current, [string]$Text) {
    $workspace = $Ticket.expectedRoot
    $disk = Read-EditorSource $workspace $Ticket.path
    foreach ($mode in 'legacy','batch','current') {
        $entry = @{path=$Ticket.path; expectedDigest=$disk.digest; expectedRaw=$disk.rawDigest
            content="class DiskOnly$mode {}"; baseVersion=$Old}
        if ($mode -ne 'legacy') {
            $entry.lspSession = $Ticket.lspSession
            $entry.targetSeq = $Ticket.targetSeq
        }
        if ($mode -eq 'current') { $entry.content = $Text; $entry.baseVersion = $Current }
        if ($mode -eq 'batch') {
            $save = Invoke-WorkbenchRpc wb_lsp_save_batch @{op='save'; editor=$true; expectedRoot=$workspace; files=@($entry)}
        } else {
            $entry.expectedRoot = $workspace
            $save = Invoke-WorkbenchRpc wb_lsp_save $entry
        }
        $disk = Read-EditorSource $workspace $Ticket.path
        if (!$save.ok -or $disk.content -cne $entry.content -or $disk.bom -or
            (Get-FileHash -LiteralPath "$workspace/$($Ticket.path)").Hash -ne $disk.rawDigest) {
            throw "Wrong disk result for $mode save"
        }
        Assert-Symbol $Ticket $Current 'CurrentDraft'
    }
}

function Test-MixedProtocol([string]$Workspace, [string]$Wire) {
    $legacy = @{expectedRoot=$Workspace; path='src/Live.zan'}
    $ticket = $legacy + @{lspSession=$warmStatus.lspSession; targetSeq=0}
    $original = 'class Original {}'
    $discard = 'class Discarded {}'
    $current = 'class CurrentDraft {}'
    Set-Content -LiteralPath "$Workspace/src/Live.zan" -Value $original -NoNewline
    $first = Open-ProbeDocument $ticket $original
    Assert-Symbol $ticket $first.version 'Original'
    # The tap holds didChange on its way to the server. The caller has not
    # consumed the HTTP reply yet, so close can only use the earlier version.
    $close = $ticket + @{documentVersion=$first.version}
    $edit = $ticket + @{baseVersion=$first.version; openVersion=$first.version; content=$discard}
    $changed = Invoke-HeldRpc 'discard' wb_lsp_change $edit {
        $released = Invoke-WorkbenchRpc wb_lsp_close $close
        if (!$released.ok -or !$released.sent) { throw 'In-flight edit survived discard' }
    }
    if (!$changed.ok -or $changed.version -le $first.version -or $changed.lspSession -ne $ticket.lspSession -or
        $changed.targetSeq -ne 0) { throw 'Missing in-flight edit' }
    Assert-Stale wb_lsp_symbols ($ticket + @{documentVersion=$changed.version})
    Assert-Stale wb_lsp_change ($legacy + @{content=$discard})
    $again = Open-ProbeDocument $ticket $original
    if ($again.version -le $changed.version) { throw 'Reopen reused a discarded version' }
    Assert-Stale wb_lsp_close $close
    Assert-Stale wb_lsp_close ($ticket + @{openVersion=$first.version; documentVersion=$again.version})
    Assert-Stale wb_lsp_change ($ticket + @{openVersion=$first.version; content=$discard})
    $live = Invoke-WorkbenchRpc wb_lsp_change ($ticket + @{baseVersion=$again.version; openVersion=$again.version; content=$current})
    if (!$live.ok -or $live.version -le $again.version -or $live.lspSession -ne $ticket.lspSession -or
        $live.targetSeq -ne 0) { throw 'Scoped change failed' }
    foreach ($method in 'wb_lsp_open','wb_lsp_change','wb_lsp_symbols') {
        Assert-Stale $method ($legacy + @{content=$original})
    }
    Assert-Stale wb_lsp_close $legacy
    Assert-Stale wb_lsp_symbols ($ticket + @{content=$original})
    Assert-Symbol $ticket $live.version 'CurrentDraft'
    Test-ProbeSaves $ticket $again.version $live.version $current

    # Exercise malformed tickets on an unscoped sibling. Its legacy path is
    # actually writable, so a silent fallback cannot pass these negatives.
    Set-Content -LiteralPath "$Workspace/src/Peer.zan" -Value 'class DiskPeer {}'
    $other = @{path='src/Peer.zan'; content='class LegacyPeer {}'}
    Assert-Stale wb_lsp_symbols ($other + @{lspSession=$ticket.lspSession})
    Assert-Stale wb_lsp_symbols ($other + @{targetSeq=0})
    Assert-Stale wb_lsp_symbols ($other + @{openVersion=$first.version})
    Assert-Stale wb_lsp_symbols ($other + @{lspSession=$ticket.lspSession; targetSeq='0'})
    $peer = Invoke-WorkbenchRpc wb_lsp_symbols $other
    if (!$peer.ok -or $peer.symbols.name -cnotcontains 'LegacyPeer') { throw 'Unrelated legacy document blocked' }
    Assert-Symbol $ticket $live.version 'CurrentDraft'
    $messages = @(Read-Wire $Wire)
    Assert-Initialize $messages[0] $Workspace $false
    $events = foreach ($message in $messages) {
        if ($message.method -notlike 'textDocument/*') { continue }
        $td = $message.params.textDocument
        if ($td.uri -ceq "file:///$Workspace/src/Peer.zan") {
            if ($message.method -notin 'textDocument/didOpen','textDocument/documentSymbol') { throw 'Unexpected peer write' }
            continue
        }
        if ($td.uri -cne "file:///$Workspace/src/Live.zan") { throw "Cross-target traffic for $($td.uri)" }
        switch ($message.method) {
            'textDocument/didOpen' { "open $($td.version) $($td.text)" }
            'textDocument/didChange' { "edit $($td.version) $($message.params.contentChanges[0].text)" }
            'textDocument/didClose' { 'close' }
            'textDocument/didSave' { 'save' }
            'textDocument/documentSymbol' { 'read' }
            default { throw "Unexpected method $($message.method)" }
        }
    }
    # A symbol barrier follows each disk write. Only the third (current)
    # receipt may produce didSave, even if exactly one save was sent overall.
    $expected = @("open $($first.version) $original",'read',"edit $($changed.version) $discard",'close',
        "open $($again.version) $original","edit $($live.version) $current",'read','read','read','save','read','read')
    if (($events -join '|') -cne ($expected -join '|')) { throw "Unexpected edit/save sequence $events" }
}

function Test-ProtocolProbe {
    $reverse = "$dir/warm-detach".Replace('\','/')
    $forward = "$dir/warm-create".Replace('\','/')
    Test-WarmBoundary $root $reverse $false
    Test-WarmBoundary $reverse $forward $true
    $phase = 'protocol'
    $workspace = "$dir/protocol".Replace('\','/')
    $null = New-Item -ItemType Directory -Path "$workspace/src","$workspace/tests" -Force
    $before = @(Get-WireLogs).Name
    Set-LspRoot $forward $workspace
    if ($warmStatus.mainTarget -cne 'src/' -or $warmStatus.targetSeq -ne 0) { throw 'Expected cold auxiliary slot' }
    $mainLog = @(Get-WireLogs $before)
    if ($mainLog.Count -ne 1) { throw 'Expected one main process' }
    Test-SingleTickets $workspace
    Watch-FixtureTap
    Test-MixedProtocol $workspace $mainLog[0].FullName
    $logs = @(Get-WireLogs $before)
    $aux = @($logs | Where-Object Name -ne $mainLog[0].Name)
    if ($aux.Count -ne 1) { throw 'Expected one auxiliary process' }
    $messages = @(Read-Wire $aux[0].FullName)
    Assert-Initialize $messages[0] $workspace $true
    Assert-SingleTraffic $messages
    if ($ReferenceProbe) { Test-SourceReferences $workspace }
    Write-Output 'PASS warm target changes, mixed protocol, in-flight close, standalone diagnostics and save routing'
}

New-Item -ItemType Directory -Path $dir | Out-Null
try {
    foreach ($name in 'bin','page','profile','local','roaming','temp','work') {
        New-Item -ItemType Directory -Path "$dir/$name" | Out-Null
    }
    Copy-Item -LiteralPath $Executable -Destination "$dir/bin/ZanAgent.exe"
    $assets = Split-Path (Resolve-Path -LiteralPath $Executable).Path
    Copy-Item -LiteralPath "$assets/WebView2Loader.dll","$assets/web_assets.bin" -Destination "$dir/bin"
    Set-Content -LiteralPath "$dir/page/index.html" -Value '<!DOCTYPE html><title>LSP isolation</title>'
    $csc = "$env:SystemRoot/Microsoft.NET/Framework64/v4.0.30319/csc.exe"
    $tapSource = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot 'editor.lsp-tap.cs')).Path
    & $csc /nologo /noconfig /reference:System.dll /target:exe "/out:$tap" $tapSource
    if ($LASTEXITCODE) { throw 'Cannot build the test-only stdio tee' }
    $isolated = @{
        ZAN_AGENT_EXTERNAL_SDK='1'; ZAN_HOME=$sdkPath; ZAN_SDK_PATH=$sdkPath; ZAN_LSP_PATH=$tap
        TEST_REAL_ZAN_LSP=(Resolve-Path -LiteralPath "$sdkPath/toolchain/zan-lsp.exe").Path
        TEST_LSP_REFERENCE_PROBE=$(if ($ReferenceProbe) { '1' } else { '0' })
        ZAN_STDLIB_DIR="$sdkPath/stdlib"; ZAN_PACKAGES_PATH="$sdkPath/packages"; ZAN_WEBROOT="$dir/page"
        ZAN_TOOLCHAIN_DIR="$sdkPath/toolchain"; ZANC_PATH="$sdkPath/toolchain/zanc.exe"
        USERPROFILE="$dir/profile"; HOME="$dir/profile"; APPDATA="$dir/roaming"; LOCALAPPDATA="$dir/local"
        TEMP="$dir/temp"; TMP="$dir/temp"; LLM_API_KEY=''; LLM_BASE_URL=''
    }
    $local = 'server-tools/Local.zan'
    $child = 'server/Child.zan'
    $grand = 'server/nested/Grand.zan'
    $foreign = @($child,$grand,'src/App.zan','go/Go.zan','rust/Rust.zan','py/Python.zan')
    foreach ($file in @($local) + $foreign) {
        $folder = Split-Path "$root/$file"
        New-Item -ItemType Directory -Path $folder -Force | Out-Null
        $class = [IO.Path]::GetFileNameWithoutExtension($file) + 'Probe'
        $source = "class $class { public int OriginalValue() { return 1; } }`r`n// IsolationMarker 中文 😀`r`n"
        [IO.File]::WriteAllText("$root/$file", $source, [Text.UTF8Encoding]::new($file -eq $child))
    }
    # A root switch automatically warms the configured entry or preferred src/App.zan.
    Set-Content -LiteralPath "$root/server/zan.proj" -Value "name = Child`nentry = nested/Grand.zan"
    Set-Content -LiteralPath "$root/server/nested/zan.proj" -Value "name = Grand`nentry = Grand.zan"
    Set-Content -LiteralPath "$root/src/package.json" -Value '{}'
    $null = New-Item -ItemType Directory -Path "$root/unopened"
    Set-Content -LiteralPath "$root/unopened/Unused.zan" -Value 'class Unused {}'
    Set-Content -LiteralPath "$root/go/go.mod","$root/rust/Cargo.toml","$root/py/pyproject.toml" -Value ''
    $app = Start-Process -FilePath "$dir/bin/ZanAgent.exe" -WorkingDirectory $root -WindowStyle Hidden `
        -Environment $isolated -PassThru -RedirectStandardOutput "$dir/out.log" -RedirectStandardError "$dir/err.log"
    $endpoint = ''
    for ($i=0; $i -lt 150 -and !$app.HasExited; $i++) {
        Start-Sleep -Milliseconds 200
        if ((Get-Content -LiteralPath "$dir/out.log" -Raw) -match 'dev server: (http://127\.0\.0\.1:\d+/[a-f0-9]{32}/)index\.html') {
            $endpoint = $Matches[1] + 'api/rpc'
            break
        }
    }
    if (!$endpoint) { throw 'No isolated development server' }
    $info = Invoke-WorkbenchRpc wb_workspace_info
    if ($info.rootPath -ne $root -or $info.lspPath -ne $tap.Replace('\','/')) { throw 'Wrong workspace or LSP' }
    $cold = Invoke-WorkbenchRpc wb_lsp_status
    if ($cold.warmed -or $cold.warming -or $cold.running) { throw 'Explicit warmup requires a cold session' }
    if ($ProtocolProbe) {
        if (!$cold.targetIsolation) { throw 'Protocol probe requires target isolation' }
        Test-ProtocolProbe
        return
    }
    $null = Invoke-WorkbenchRpc wb_lsp_start @{rootPath=$root; warmFile=$child}
    Wait-LspRoot $root
    $listing = Invoke-WorkbenchRpc wb_list_files
    $search = Invoke-WorkbenchRpc wb_search_text @{expectedRoot=$root; query='IsolationMarker'; interactive=$true}
    if (!$listing.ok -or !$search.ok -or $listing.files.path -notcontains $local) { throw 'Missing local source' }
    $entry = Test-LocalDocument $root $local
    $position = @{path=$local; documentVersion=$entry.baseVersion; line=0; character=8}
    foreach ($method in 'definition','references') {
        $locations = (Invoke-WorkbenchRpc "wb_lsp_$method" $position).locations
        if ($locations.path -notcontains $local -or @($locations | Where-Object path -ne $local).Count) {
            $issues.Add("Unexpected local $method results")
        }
    }
    $rename = Invoke-WorkbenchRpc wb_lsp_rename ($position + @{newName='RenamedProbe'})
    if (!$rename.ok -or $rename.files.Count -ne 1 -or $rename.files[0].path -ne $local -or !$rename.files[0].edits.Count) {
        $issues.Add('Local rename preview lost')
    }
    Test-TemporaryBlock $entry
    try {
        if ($ConcurrentProbe) {
            $probeReaders = [Collections.Generic.List[object]]::new()
            $probeTimings = [Collections.Concurrent.ConcurrentQueue[object]]::new()
            Start-ConcurrentProbe
        }
        Test-RefreshDuringQuery $entry
    } finally {
        if ($ConcurrentProbe) { Stop-ConcurrentProbe }
    }
    if ($ReferenceProbe -and !$warmStatus.targetIsolation) { Test-ReferenceBatch $position }
    foreach ($file in $foreign) {
        if ($search.hits.path -notcontains $file -or $listing.files.path -contains $file) { throw "Bad search/list boundary $file" }
        Test-ForeignDocument $root $file
    }
    foreach ($query in 'complete','hover','signature','definition','references','symbols','format','semantic_tokens',
        'inlay_hints','prepare_rename','rename','code_actions','highlight','folding') {
        $reply = Invoke-WorkbenchRpc "wb_lsp_$query" @{path=$child; line=0; character=8; newName='NewProbe'}
        if ($reply.ok) { $issues.Add("unversioned $query $child") }
    }
    $before = Read-EditorSource $root $child
    $single = @{path=$child; content=($before.content + "// single`r`n"); expectedRoot=$root
        expectedDigest=$before.digest; expectedRaw=$before.rawDigest; baseVersion=0}
    $saved = Invoke-WorkbenchRpc wb_lsp_save $single
    $conflict = Invoke-WorkbenchRpc wb_lsp_save $single
    if (!$saved.ok -or !$saved.bom -or !$conflict.conflict -or $conflict.diskRawDigest -ne $saved.rawDigest -or
        (Get-FileHash -LiteralPath "$root/$child").Hash -ne $saved.rawDigest) { throw 'Foreign single save or stale write' }
    $second = @{path=$child; content=($single.content + "// group`r`n"); expectedDigest=$saved.digest
        expectedRaw=$saved.rawDigest; baseVersion=0}
    $batch = Invoke-WorkbenchRpc wb_lsp_save_batch @{op='save'; expectedRoot=$root; editor=$true; files=@($entry,$second)}
    if (!$batch.ok -or $batch.items.Count -ne 2) { throw 'Mixed group save failed' }
    foreach ($item in $entry,$second) {
        $disk = Read-EditorSource $root $item.path
        if ($disk.content -cne $item.content -or $disk.bom -ne ($item.path -eq $child)) { throw "Wrong bytes for $($item.path)" }
    }
    $firstVersion = $entry.baseVersion
    Test-LspTraffic $root $entry $true

    Set-LspRoot $root "$root/server"
    $entry = Test-LocalDocument "$root/server" 'Child.zan'
    $owned = Invoke-WorkbenchRpc wb_lsp_save ($entry + @{expectedRoot="$root/server"})
    if (!$owned.ok -or !$owned.bom -or (Get-FileHash -LiteralPath "$root/$child").Hash -ne $owned.rawDigest) {
        throw 'Local save failed after switching to child'
    }
    Test-ForeignDocument "$root/server" 'nested/Grand.zan'
    Test-LspTraffic "$root/server" $entry $true
    Set-LspRoot "$root/server" "$root/server/nested"
    $entry = Test-LocalDocument "$root/server/nested" 'Grand.zan'
    Test-LspTraffic "$root/server/nested" $entry $false
    Set-LspRoot "$root/server/nested" $root
    $entry = Test-LocalDocument $root $local
    $old = Invoke-WorkbenchRpc wb_lsp_symbols @{path=$local; documentVersion=$firstVersion}
    if ($old.ok -or !$old.staleDocument) { $issues.Add('Previous workspace version reused') }
    Test-ForeignDocument $root $child
    Test-ManifestChanges $entry
    Test-LspTraffic $root $entry $false
    if ($ReferenceProbe -and $warmStatus.targetIsolation) { Test-SourceReferences $root }
    if ($issues.Count) {
        if ($EvidenceDirectory) { Set-Content -LiteralPath "$EvidenceDirectory/issues.log" -Value $issues }
        throw ($issues -join "`n")
    }
    Write-Output 'PASS native LSP isolation across four sessions, cross-project search and guarded single/group saves'
} finally {
    Trace-Barrier 'before-host-close'
    if ($app -and !$app.HasExited) {
        $null = $app.CloseMainWindow()
        if (!$app.WaitForExit(5000)) { $app.Kill($true); $app.WaitForExit() }
    }
    Trace-Barrier 'after-host-close'
    foreach ($process in $tapProcesses.Values) { $process.Dispose() }
    if ($EvidenceDirectory -and (Test-Path -LiteralPath "$dir/bin")) {
        ConvertTo-Json -InputObject $timeline -Depth 6 |
            Set-Content -LiteralPath "$EvidenceDirectory/timeline.json" -ErrorAction Continue
        Get-ChildItem -LiteralPath "$dir/bin" -Filter '*.wire' |
            Copy-Item -Destination $EvidenceDirectory -ErrorAction Continue
    }
    $target = Get-Item -LiteralPath $dir
    if ($target.FullName -ne $dir -or $target.Parent.FullName -ne $parent -or
        $target.Name -notmatch '^zan-lsp-check-[0-9a-f]{32}$' -or ($target.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Unexpected fixture path'
    }
    # WebView2 may still hold BrowserMetrics after the host exits.
    for ($attempt=1; $attempt -le 12; $attempt++) {
        try {
            Remove-Item -LiteralPath $target.FullName -Recurse -Force -ErrorAction Stop
            break
        } catch [IO.IOException], [UnauthorizedAccessException] {
            if ($attempt -eq 12) { throw }
            Start-Sleep -Milliseconds (150 * $attempt)
        }
    }
}
