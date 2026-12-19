# Dot-sourced only by editor.upgrade.ps1 -SessionHistory. All mutations go
# through the isolated host. Never seed or repair its WAL or transcripts here.
function Assert-SessionSandbox {
    if ($work -cne "$($sandbox.FullName)\Project" -or (Get-LocalDirectory "$work/.zan") -ne "$work\.zan") {
        throw 'Unexpected session workspace'
    }
    Assert-PlainPath "$work/.zan/sessions.wal"
    if ([IO.Directory]::Exists("$work/.zan/sessions")) { Assert-PlainPath "$work/.zan/sessions" }
}

function Get-UpgradePage([string]$Expected) {
    Assert-SessionSandbox
    $page = Invoke-LocalRpc 'getDashboardState' @{historyPage=1}
    if (!$page.activeProjectId -or ![IO.Path]::IsPathFullyQualified($page.activeProjectRoot) -or
        [IO.Path]::GetFullPath($page.activeProjectRoot) -ne $work -or
        $page.activeSessionId -cnotmatch '^sess_[0-9_]+\z' -or $page.activeSession.id -cne $page.activeSessionId -or
        ($Expected -and $page.activeSessionId -cne $Expected) -or !$page.context.historyVersion -or
        $page.context.total -ne $page.context.entries.Count -or $page.context.entries[0].role -cne 'system') {
        throw "Unexpected project, active session or history page in $Label"
    }
    $page
}

function Assert-ReviewTurns([object[]]$Entries, [string[]]$Messages, [int]$Offset) {
    if ($Entries.Count -ne $Offset + 2 * $Messages.Count) { throw "Wrong history length in $Label" }
    for ($i = 0; $i -lt $Messages.Count; $i++) {
        $user = $Entries[$Offset + 2 * $i]
        $agent = $Entries[$Offset + 2 * $i + 1]
        if ($user.role -cne 'user' -or $user.content -cne $Messages[$i] -or
            $agent.role -cne 'agent' -or $agent.toolName -cne 'code_reviewer') {
            throw "Wrong review turn $i in $Label"
        }
    }
}

# Strict UTF-8 decoding preserves BOM and line endings. Compare ordinally so
# retries, restores and restarts cannot silently reserialize earlier records.
function Assert-UpgradeSessions([string]$Changed, [switch]$DiskOnly) {
    Assert-SessionSandbox
    Assert-PlainPath "$work/.zan/sessions"
    $expected = $conversation.messages
    $active = $conversation.active
    $utf8 = [Text.UTF8Encoding]::new($false, $true)
    $wal = $utf8.GetString([IO.File]::ReadAllBytes("$work/.zan/sessions.wal"))
    $lines = $wal.Split("`n")
    if ($lines.Length -ne $expected.Count + 2 -or $lines[0] -cne "ACTIVE|$active" -or $lines[-1] -cne '') {
        throw "Unexpected session index or selection in $Label"
    }
    if (!$Changed -and $conversation.wal -and !$wal.Equals($conversation.wal, [StringComparison]::Ordinal)) {
        throw "Session index changed unexpectedly in $Label"
    }
    $rows = @{}
    $texts = @{}
    $sizes = @{}
    for ($i = 1; $i -lt $lines.Length - 1; $i++) {
        $fields = $lines[$i].Split('|')
        $sid = $fields[0]
        if ($fields.Length -ne 8 -or $sid -cnotmatch '^sess_[0-9_]+\z' -or !$expected.ContainsKey($sid) -or
            $fields[4] -cne [string](2 * $expected[$sid].Count) -or !$fields[6]) {
            throw "Unexpected WAL row $i in $Label"
        }
        $rows.Add($sid, $lines[$i])
        if ($sid -cne $Changed -and !$lines[$i].Equals($conversation.rows[$sid], [StringComparison]::Ordinal)) {
            throw "Unrelated WAL row changed in $Label"
        }
        $sizes[$sid] = 0
        if (!$expected[$sid].Count) {
            if ($fields[7]) { throw "Cleared session still has a preview in $Label" }
            continue
        }
        $file = "$work/.zan/sessions/$sid.jsonl"
        Assert-PlainPath $file
        $bytes = [IO.File]::ReadAllBytes($file)
        $sizes[$sid] = $bytes.Length
        $text = $utf8.GetString($bytes)
        $before = [string]$conversation.texts[$sid]
        if (!$text.EndsWith("`n") -or !$text.StartsWith($before, [StringComparison]::Ordinal) -or
            ($sid -cne $Changed -and $text.Length -ne $before.Length)) {
            throw "Transcript bytes changed unexpectedly in $Label"
        }
        $entries = @(foreach ($line in $text.Substring(0, $text.Length - 1).Split("`n")) { $line | ConvertFrom-Json })
        Assert-ReviewTurns $entries $expected[$sid] 0
        $texts[$sid] = $text
    }
    if ([IO.Directory]::GetFiles("$work/.zan/sessions", '*.jsonl').Length -ne $texts.Count) {
        throw "Unexpected transcript (temporary, cleared or deleted) in $Label"
    }
    if (!$DiskOnly) {
        $page = Get-UpgradePage $active
        Assert-ReviewTurns $page.context.entries $expected[$active] 1
        $seen = @{}
        foreach ($row in $page.sessions) {
            $seen.Add($row.id, $true)
            if ($row.temporary -or $row.storageNotice -or !$expected.ContainsKey($row.id) -or
                $row.messageCount -ne 2 * $expected[$row.id].Count -or $row.storedBytes -ne $sizes[$row.id] -or
                $row.title -cne $rows[$row.id].Split('|')[6]) {
                throw "Session list disagrees with disk in $Label"
            }
        }
        if ($seen.Count -ne $expected.Count) { throw "Missing session in $Label" }
    }
    $conversation.rows = $rows
    $conversation.texts = $texts
    $conversation.wal = $wal
}

function Select-UpgradeSession([string]$Id) {
    $null = Get-UpgradePage $conversation.active
    if (!$conversation.messages.ContainsKey($Id)) { throw 'Unknown test session' }
    $reply = Invoke-LocalRpc 'dispatchAction' "select_session:$Id"
    if (!$reply.ok -or $reply.activeSessionId -cne $Id) { throw "Session selection failed in $Label" }
    $conversation.wal = $conversation.wal.Replace("ACTIVE|$($conversation.active)`n", "ACTIVE|$Id`n")
    $conversation.active = $Id
    Assert-UpgradeSessions
}

# /review is a synchronous local VFS check in both builds, with no model call.
function Add-UpgradeReview([string]$Marker, [switch]$Blocked, [switch]$Temporary) {
    $sid = $conversation.active
    if ($Temporary) { $sid = $conversation.tempId }
    $page = Get-UpgradePage $sid
    $message = "/review 交接 $Marker"
    $request = @{projectId=$page.activeProjectId; sessionId=$sid; message=$message}
    $reply = Invoke-LocalRpc 'dispatchAction' ('send_task_message:' + ($request | ConvertTo-Json -Compress))
    if ($Blocked) {
        if ($reply.ok -ne $false -or !$reply.pendingSave) { throw "Expected pending-save rejection in $Label" }
        $after = Get-UpgradePage $sid
        if ($after.context.historyVersion -cne $page.context.historyVersion -or
            ($after.context.entries | ConvertTo-Json -Depth 5 -Compress) -cne ($page.context.entries | ConvertTo-Json -Depth 5 -Compress)) {
            throw "Rejected message changed the live history in $Label"
        }
        Assert-UpgradeSessions
        return
    }
    if (!$reply.ok -or $reply.status -cne 'REVIEW_DONE') { throw "Local review failed in $Label" }
    if ($Temporary) {
        $page = Get-UpgradePage $sid
        if (!$page.activeSession.temporary -or $page.activeSession.storedBytes) { throw 'Temporary session persisted' }
        Assert-ReviewTurns $page.context.entries @($message) 1
        Assert-UpgradeSessions -DiskOnly
        return
    }
    $conversation.messages[$sid] += $message
    Assert-UpgradeSessions -Changed $sid
}

function Test-BlockedSessionAppend {
    Assert-UpgradeSessions
    Add-UpgradeReview 'blocked' -Blocked
    Write-Output "PASS $Label pending save blocked chat, page, WAL and JSONL preserved"
}

function Initialize-UpgradeSessions {
    $page = Get-UpgradePage
    if ($page.sessions.Count -ne 1 -or $page.activeSession.temporary -or $page.context.total -ne 1) {
        throw 'Expected a fresh isolated project'
    }
    $conversation.keep = $conversation.active = $page.activeSessionId
    $conversation.messages.Add($conversation.keep, @())
    Add-UpgradeReview 'A1'
    foreach ($key in 'emptyId','deleteId') {
        $null = Get-UpgradePage $conversation.active
        $reply = Invoke-LocalRpc 'dispatchAction' "create_session:升级验证 $key|0"
        if (!$reply.ok -or $reply.sessionId -cnotmatch '^sess_[0-9_]+\z') { throw 'Session creation failed' }
        $conversation[$key] = $conversation.active = $reply.sessionId
        $conversation.messages.Add($reply.sessionId, @())
        Add-UpgradeReview $key
    }
    Select-UpgradeSession $conversation.keep
    $page = Get-UpgradePage $conversation.keep
    $reply = Invoke-LocalRpc 'dispatchAction' "temporary_session:$($page.activeProjectId)|$($conversation.keep)"
    if (!$reply.ok) { throw 'Could not start a temporary session' }
    $temporary = Get-UpgradePage
    if (!$temporary.activeSession.temporary) { throw 'Expected a memory-only session' }
    $conversation.tempId = $temporary.activeSessionId
    Add-UpgradeReview 'temporary' -Temporary
    # Temporary rows remain in memory until exit. Restore the durable selection
    # and require only the three ordinary rows on the next cold open.
    $reply = Invoke-LocalRpc 'dispatchAction' "select_session:$($conversation.keep)"
    if (!$reply.ok -or $reply.activeSessionId -cne $conversation.keep) { throw 'Could not return to A1' }
    Write-Output 'PASS A seeded three ordinary sessions and one memory-only review'
}

function Test-UpgradedSessions {
    Add-UpgradeReview 'B1'
    Select-UpgradeSession $conversation.emptyId
    $page = Get-UpgradePage $conversation.emptyId
    $request = @{projectId=$page.activeProjectId; sessionId=$page.activeSessionId
        historyVersion=$page.context.historyVersion; total=$page.context.total}
    $reply = Invoke-LocalRpc 'dispatchAction' ('clear_history:' + ($request | ConvertTo-Json -Compress))
    if (!$reply.ok) { throw 'B failed to clear A history' }
    $conversation.messages[$conversation.emptyId] = @()
    Assert-UpgradeSessions -Changed $conversation.emptyId

    # Open the target once even on volumes without reliable change times,
    # then confirm its deletion from the list while the survivor is active.
    Select-UpgradeSession $conversation.deleteId
    Select-UpgradeSession $conversation.keep
    $page = Get-UpgradePage $conversation.keep
    $victim = @($page.sessions | Where-Object { $_.id -ceq $conversation.deleteId })
    if ($victim.Count -ne 1 -or !$victim[0].deleteVersion) { throw 'Missing target deletion version' }
    $request = @{projectId=$page.activeProjectId; sessionId=$victim[0].id; deleteVersion=$victim[0].deleteVersion}
    $reply = Invoke-LocalRpc 'dispatchAction' ('delete_session:' + ($request | ConvertTo-Json -Compress))
    if (!$reply.ok) { throw 'B failed to delete inactive A session' }
    $conversation.messages.Remove($conversation.deleteId)
    Assert-UpgradeSessions -Changed $conversation.deleteId
    Write-Output 'PASS B retained A1, appended B1, cleared one A history and deleted another inactive session'
}
