# Host side of the isolated -PreviewColdStart WebView2 fixture.
param(
    [Parameter(Mandatory)][Diagnostics.Process]$Application,
    [Parameter(Mandatory)][string]$Root,
    [Parameter(Mandatory)][string]$Compiler
)
$ErrorActionPreference = 'Stop'
$cache = "$Root/.test/rt_cache"
$tools = "$Root/.test/tool temp"
$clock = [Diagnostics.Stopwatch]::StartNew()

function Wait-PreviewStep([string]$Name, [long]$Deadline) {
    while ($clock.ElapsedMilliseconds -lt $Deadline) {
        if ([IO.File]::Exists("$Root/preview-failure.txt")) {
            $failure = [IO.File]::ReadAllText("$Root/preview-failure.txt") | ConvertFrom-Json
            throw "Preview $($failure.stage) failed: $($failure.reason) phase=$($failure.last) code=$($failure.exitCode)"
        }
        if ($Application.HasExited) { throw "Host exited before $Name (code $($Application.ExitCode))" }
        if ([IO.File]::Exists("$Root/preview-$Name.txt")) {
            return ([IO.File]::ReadAllText("$Root/preview-$Name.txt") | ConvertFrom-Json)
        }
        Start-Sleep -Milliseconds 40
    }
    throw "Preview deadline reached waiting for $Name at $($clock.ElapsedMilliseconds) ms"
}

function Confirm-PreviewStep([string]$Name) {
    # Publish the ack only after closing the file. Each transition is used once.
    $temp = "$Root/.test/preview-ack.tmp"
    [IO.File]::WriteAllText($temp,$Name)
    [IO.File]::Move($temp,"$Root/preview-ack-$Name.txt")
}

function Get-PreviewChild([int]$ChildId, [string]$Image, [string]$OutputFile) {
    if ($ChildId -le 0) { throw 'Missing preview PID' }
    $child = Get-Process -Id $ChildId
    $null = $child.Handle
    $row = Get-CimInstance Win32_Process -Filter "ProcessId=$ChildId AND ParentProcessId=$($Application.Id)"
    if (!$row -or $child.HasExited -or $child.StartTime -lt $Application.StartTime -or
        $child.Path -ne $Image -or $row.ExecutablePath -ne $Image) { throw "Unverified preview child $ChildId" }
    if ($OutputFile -and !($row.CommandLine.Replace('/','\').Contains($OutputFile,[StringComparison]::OrdinalIgnoreCase))) {
        throw 'Compiler does not target the isolated Retry executable'
    }
    return $child
}

function Get-PreviewCacheSnapshot {
    $files = @(Get-ChildItem -LiteralPath $cache -Force | Sort-Object Name)
    $objects = @($files | Where-Object Extension -eq '.obj')
    $archives = @($files | Where-Object Extension -eq '.a')
    $stamps = @($files | Where-Object Extension -eq '.stamp')
    if ($objects.Count -ne 17 -or $archives.Count -ne 3 -or $stamps.Count -ne 20 -or $files.Count -ne 40) {
        throw "Unexpected Retry cache: objects=$($objects.Count) archives=$($archives.Count) stamps=$($stamps.Count) entries=$($files.Count)"
    }
    foreach ($file in $files) {
        if ($file.PSIsContainer -or !$file.Length -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
            ($file.Extension -ne '.stamp' -and $stamps.Name -cnotcontains ($file.Name+'.stamp'))) {
            throw "Incomplete Retry cache entry $($file.Name)"
        }
        # Equal contents alone would miss recompiling identical objects and stamps.
        $hash = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash
        "$($file.Name)|$($file.Length)|$($file.CreationTimeUtc.Ticks)|$($file.LastWriteTimeUtc.Ticks)|$hash"
    }
}

function Assert-PreviewReleased($Process, [string]$Directory) {
    if (!$Process.HasExited -or (Test-Path -LiteralPath $Directory)) {
        throw "Preview process $($Process.Id) or its tool directory survived cancellation"
    }
}

$null = Wait-PreviewStep 'ready' 20000
if (Get-ChildItem -LiteralPath $cache -Force) { throw 'Runtime cache already populated before cold launch' }
$sampler = [WindowSampler]::new($Application.Id)
try {
    Write-Output 'PreviewColdStart ready cacheEntries=0'
    Confirm-PreviewStep 'ready'
    foreach ($run in 'cold','warm','cancel','retry') {
        $limit = if ($run -eq 'cold') { 60000 } else { 10000 }
        $deadline = $clock.ElapsedMilliseconds + $limit
        $replies = $sampler.Samples - $sampler.Timeouts - $sampler.SlowReplies
        $build = Wait-PreviewStep "$run-building" $deadline
        if ($run -eq 'retry') {
            # Retry starts in the WebView immediately upon observing cancelled.
            Assert-PreviewReleased $builder $toolDir
            Write-Output "PreviewColdStart cancel phase=cancelled stopMs=$($build.cancelMs) released=True"
        }
        $owned = @(Get-ChildItem -LiteralPath $tools -Directory -Filter 'zan-agent-*')
        if ($owned.Count -ne 1 -or $owned[0].LinkType) { throw "$run expected one isolated preview directory" }
        $toolDir = $owned[0].FullName
        $exe = Join-Path $toolDir 'Retry_preview.exe'
        $builder = Get-PreviewChild $build.pid $Compiler $exe
        $inputs = (Get-FileHash -LiteralPath "$toolDir/Retry.zan","$toolDir/Retry.html").Hash -join ':'
        if ($run -eq 'cold') { $originalInputs = $inputs }
        elseif ($inputs -cne $originalInputs) { throw "$run preview inputs changed" }
        Write-Output "PreviewColdStart $run phase=building pid=$($builder.Id) ms=$($build.ms)"
        Confirm-PreviewStep "$run-building"
        if ($run -eq 'cancel') { continue }

        $live = Wait-PreviewStep "$run-running" $deadline
        $runtime = Get-PreviewChild $live.pid $exe
        if (!$builder.HasExited -or $builder.ExitCode -ne 0 -or $live.ms -gt $limit) {
            throw "$run compiler did not finish successfully within $limit ms"
        }
        $responded = $sampler.Samples - $sampler.Timeouts - $sampler.SlowReplies - $replies
        Write-Output "PreviewColdStart $run phase=running pid=$($runtime.Id) startToRunningMs=$($live.ms) wmReplies=$responded"
        if ($responded -lt 1) { throw "No timely workbench response during $run preview" }
        Confirm-PreviewStep "$run-running"
        $stop = Wait-PreviewStep "$run-cancelled" ($clock.ElapsedMilliseconds+10000)
        Assert-PreviewReleased $runtime $toolDir
        if (Get-ChildItem -LiteralPath $tools -Directory -Filter 'zan-agent-*') { throw "$run tool directory leaked" }
        $snapshot = (Get-PreviewCacheSnapshot) -join "`n"
        if ($run -eq 'cold') {
            $baseline = $snapshot
            $coldMs = $live.ms
        } elseif ($baseline -cne $snapshot) {
            throw "$run rewrote a runtime object, archive or stamp"
        }
        if ($run -eq 'warm') { $warmMs = $live.ms }
        Write-Output "PreviewColdStart $run phase=cancelled stopMs=$($stop.ms) released=True objects=17 archives=3 stamps=20 unchanged=$($run -ne 'cold')"
        Confirm-PreviewStep "$run-cancelled"
    }
    if (!$Application.WaitForExit(10000) -or $Application.ExitCode -ne 0) { throw 'Workbench did not close cleanly' }
} finally {
    $sampler.Dispose()
    Write-Output "PreviewColdStart wmSamples=$($sampler.Samples) failures=$($sampler.Timeouts) slow=$($sampler.SlowReplies) maxMs=$($sampler.MaxReplyMs) longestRun=$($sampler.LongestRun) invalid=$($sampler.InvalidSamples)"
    if ($sampler.FirstFailure) { Write-Output "PreviewColdStart wmFirstFailure $($sampler.FirstFailure)" }
}
if ($sampler.Samples -lt 10 -or $sampler.LongestRun -ge 2 -or $sampler.MaxReplyMs -ge 1000) {
    throw 'Workbench unresponsive or insufficient WM_NULL samples'
}
Write-Output "PASS PreviewColdStart coldMs=$coldMs warmMs=$warmMs retryMs=$($live.ms) cacheUnchanged=True cancelDuringBuild=True"
