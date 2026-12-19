#requires -Version 7.3
# Windows, trusted local development builds only. Supply the baseline directory
# and new build's frozen SHA-256 values (at least 16 hex digits). Override the
# old digests for another confirmed baseline. Both builds share the SDK loader.
# Builds indexing Monaco's third-party notice also ship both loose notices.
# Only the test harness switches directories. No WebUpdater or download is used.
# For original legacy binaries, run only under system-enforced outbound isolation.
# -OfflineWebViewPolicy requires both trusted images to support offline-v1.
# Image markers and browser flags cannot enforce a network boundary.
# Through F6747F3025E05EC7, saving removes the UTF-8 BOM. Opt in separately
# for each frozen build that must preserve it and expose rawDigest.
# -SessionHistory needs paged history in A (batch 11) and versioned
# clear/delete in B (batch 13). Older upgrade pairs keep the original path.
param(
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-fA-F]{16,64}\z')][string]$NewExeSha256,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-fA-F]{16,64}\z')][string]$NewAssetsSha256,
    [Parameter(Mandatory)][ValidateNotNullOrEmpty()][string]$OldDir,
    [string]$NewDir = "$PSScriptRoot\..\bin",
    [string]$Sdk = "$PSScriptRoot\..\bin\sdk",
    [ValidatePattern('^[0-9a-fA-F]{16,64}\z')][string]$OldExeSha256 = '29356507ED2EA2DB32E0ACF78A004DC572C999BD6421678291745F76F2A1862D',
    [ValidatePattern('^[0-9a-fA-F]{16,64}\z')][string]$OldAssetsSha256 = 'E0728858A71C893CCDEF86D5563469D1503E25CAB3F577A726798DD74404262D',
    [ValidatePattern('^[0-9a-fA-F]{16,64}\z')][string]$OldLoaderSha256 = '462B36FD1BE6CA9F7563466A89E57C41EF4A4DEF3E0A84FA885D203AEA4A3AAF',
    [switch]$OldPreservesBom,
    [switch]$NewPreservesBom,
    [switch]$SessionHistory,
    [switch]$OfflineWebViewPolicy
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if (!$IsWindows) { throw 'Requires Windows and WebView2' }
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
if ($SessionHistory) {
    . "$PSScriptRoot/editor.upgrade.history.ps1"
    $conversation = @{messages=@{}; rows=@{}; texts=@{}; wal=''}
}

# Frozen against the two inputs of scripts/build.sh, independent of bin/.
$noticeHashes = [ordered]@{
    'licenses/monaco.txt' = '33e4ff1a06ef62ba21788ea162564ee8165269a24a9ce6ef301837447eab0ac6'
    'licenses/ThirdPartyNotices.txt' = '790537262fc78a764e121e6b92b959bcd3f5c310b47d9d9b9e92e17fe0af5336'
}

function Assert-PlainPath([string]$Path) {
    if ([IO.File]::GetAttributes($Path) -band [IO.FileAttributes]::ReparsePoint) { throw "Unexpected link $Path" }
}

function Get-LocalDirectory([string]$Path) {
    $full = [IO.Path]::GetFullPath($Path, $PWD.Path)
    if ($full -notmatch '^[A-Z]:\\' -or [IO.DriveInfo]::new($full.Substring(0,3)).DriveType -ne 'Fixed') {
        throw 'Use a local fixed drive'
    }
    $dir = [IO.DirectoryInfo]::new($full)
    for ($parent = $dir; $parent; $parent = $parent.Parent) { Assert-PlainPath $parent.FullName }
    if (!$dir.Exists) { throw "Missing directory $full" }
    $dir.FullName
}

function Get-FileDigest([string]$Path) {
    Assert-PlainPath $Path
    $stream = [IO.File]::OpenRead($Path)
    try { [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($stream)).ToLowerInvariant() }
    finally { $stream.Dispose() }
}

function Get-TextDigest([string]$Text) {
    [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($Text))).ToLowerInvariant()
}

function Assert-OfflineWebViewPolicy([string]$Image) {
    # Reject legacy binaries before either launch. This complements the pinned
    # image hashes, and cannot establish which switches a runtime will honor.
    foreach ($marker in 'ZAN_DEV_WEBVIEW_POLICY','offline-v1','--disable-background-networking',
        '--host-resolver-rules="MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"',
        '--proxy-server=http://127.0.0.1:1 --proxy-bypass-list=<-loopback>;127.0.0.1') {
        if (!$Image.Contains($marker, [StringComparison]::Ordinal)) {
            throw 'Both development builds must support offline-v1. Rebuild the baseline with the same WebSecurity policy.'
        }
    }
}

function Get-BuildDigests([string]$Folder, [hashtable]$Expected) {
    $actual = @{}
    foreach ($name in 'ZanAgent.exe','web_assets.bin','WebView2Loader.dll') {
        $actual[$name] = Get-FileDigest "$Folder/$name"
        if (!$actual[$name].StartsWith($Expected[$name], [StringComparison]::OrdinalIgnoreCase)) {
            throw "SHA256 mismatch $name"
        }
    }
    # scripts/build.sh embeds exactly the bytes also shipped alongside the EXE.
    $image = [Text.Encoding]::Latin1.GetString([IO.File]::ReadAllBytes("$Folder/ZanAgent.exe"))
    $assets = [Text.Encoding]::Latin1.GetString([IO.File]::ReadAllBytes("$Folder/web_assets.bin"))
    if (!$assets.Length -or !$image.Contains($assets, [StringComparison]::Ordinal)) { throw 'Mismatched embedded assets' }
    # Use the verified EXE's asset index so removing the entire licenses folder
    # cannot turn a current build into a legacy three-file build.
    if ($image.Contains('/assets/monaco/ThirdPartyNotices.txt', [StringComparison]::Ordinal)) {
        Assert-PlainPath "$Folder/licenses"
        foreach ($name in $noticeHashes.Keys) {
            if (![IO.File]::Exists("$Folder/$name")) { throw "Missing $name" }
            $actual[$name] = Get-FileDigest "$Folder/$name"
            if ($actual[$name] -cne $noticeHashes[$name]) { throw "SHA256 mismatch $name" }
        }
    }
    if ($OfflineWebViewPolicy) { Assert-OfflineWebViewPolicy $image }
    $actual
}

function Copy-BuildFiles([string]$Source, [string]$Destination, [hashtable]$Hashes) {
    foreach ($name in 'ZanAgent.exe','web_assets.bin','WebView2Loader.dll') {
        [IO.File]::Copy("$Source/$name", "$Destination/$name")
    }
    if (!$Hashes.ContainsKey('licenses/monaco.txt')) { return }
    $null = [IO.Directory]::CreateDirectory("$Destination/licenses")
    foreach ($name in $noticeHashes.Keys) {
        # Check each incomplete installation before adding the next notice.
        $reason = ''
        try { $null = Get-BuildDigests $Destination $Hashes }
        catch { $reason = $_.Exception.Message }
        if ($reason -cne "Missing $name") { throw "Wrong rejection for missing $name ($reason)" }
        Write-Output "PASS harness rejected missing $name before launch"
        [IO.File]::Copy("$Source/$name", "$Destination/$name")
    }
}

# Mirror the Windows SDK payload filter. Copy regular files independently.
# Always check the entire file set, including the managed marker and hidden files.
function Get-SdkSnapshot([string]$Folder, [hashtable]$Expected, [string[]]$Copies = @()) {
    Assert-PlainPath $Folder
    $tree = @{}
    $stack = [Collections.Generic.Stack[IO.DirectoryInfo]]::new()
    $stack.Push([IO.DirectoryInfo]::new($Folder))
    while ($stack.Count) {
        foreach ($entry in $stack.Pop().EnumerateFileSystemInfos()) {
            if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Linked SDK entry $entry" }
            if ($entry.Name -match '^(rt_cache|node_modules|\.git|\.github|\.zan_agent|\.zanbuild|\.zan|_scratch|\.build|obj|logs|__pycache__|\.ds_store|thumbs\.db)$') { continue }
            $rel = [IO.Path]::GetRelativePath($Folder, $entry.FullName).Replace('\','/')
            if ($entry -is [IO.DirectoryInfo]) {
                foreach ($dest in $Copies) { $null = [IO.Directory]::CreateDirectory("$dest/$rel") }
                $stack.Push($entry)
                continue
            }
            if ($entry.Name -match '\.(log|tmp|bak|pyc|db|db-shm|db-wal|pdb|ilk|swp|verify)$') { continue }
            $hash = Get-FileDigest $entry.FullName
            if ($null -ne $Expected -and $Expected[$rel] -cne $hash) { throw "SHA256 mismatch sdk/$rel" }
            $tree.Add($rel, $hash)
            foreach ($dest in $Copies) { [IO.File]::Copy($entry.FullName, "$dest/$rel", $false) }
        }
    }
    if ($null -ne $Expected -and $Expected.Count -ne $tree.Count) { throw 'Incomplete SDK copy' }
    $tree
}

function Assert-Installation([string]$Folder, [hashtable]$Expected) {
    Assert-PlainPath $Folder
    $null = Get-BuildDigests $Folder $Expected
    $null = Get-SdkSnapshot "$Folder/sdk" $snapshot
}

function Assert-DamageRejected([string]$Name) {
    # Never launch a damaged image. Use the same preflight as a real switch.
    $file = "$next/$Name"
    Assert-PlainPath $file
    [IO.FileInfo]::new($file).IsReadOnly = $false
    if ($Name -eq 'web_assets.bin' -and $oldHashes[$Name] -cne $newHashes[$Name]) {
        [IO.File]::Copy("$prior/$Name", $file, $true)
        [IO.FileInfo]::new($file).IsReadOnly = $false
        # Even with individually valid digests, A's resources do not belong to B.
        $mixed = $newHashes.Clone()
        $mixed[$Name] = $oldHashes[$Name]
        $pairError = ''
        try { $null = Get-BuildDigests $next $mixed }
        catch { $pairError = $_.Exception.Message }
        if ($pairError -cne 'Mismatched embedded assets') { throw 'Expected rejection of mixed build resources' }
        Write-Output 'PASS harness rejected mixed A resources and B executable'
    } else {
        $handle = [IO.File]::Open($file, 'Open', 'ReadWrite', 'None')
        try {
            $byte = $handle.ReadByte()
            if ($byte -lt 0) { throw "Empty fixture $Name" }
            $handle.Position = 0
            $handle.WriteByte($byte -bxor 1)
        } finally { $handle.Dispose() }
    }
    $reason = ''
    try { Assert-Installation $next $newHashes }
    catch { $reason = $_.Exception.Message }
    if ($reason -cne "SHA256 mismatch $Name") { throw "Wrong rejection for $Name ($reason)" }
    Write-Output "PASS harness rejected damaged $Name before launch"
}

function Wait-Workbench([Diagnostics.Process]$App) {
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $embedded = $false
    $url = ''
    while (!$App.HasExited -and $clock.ElapsedMilliseconds -lt 30000) {
        $line = $App.StandardOutput.ReadLineAsync()
        if (!$line.Wait([Math]::Max(1, [int](30000 - $clock.ElapsedMilliseconds))) -or $null -eq $line.Result) { break }
        if ($line.Result.Contains('no disk webRoot found, serving embedded assets')) { $embedded = $true }
        if ($line.Result -cmatch 'dev server: (http://127\.0\.0\.1:\d{5}/[a-f0-9]{32}/)index\.html$') {
            $url = $Matches[1] + 'api/rpc'
            $null = $App.StandardOutput.ReadToEndAsync()
            break
        }
    }
    if (!$embedded -or !$url) { throw 'No embedded development server' }
    $scope = [System.Windows.Automation.TreeScope]::Descendants
    $button = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::AutomationIdProperty, 'btnRunProject')
    while (!$App.HasExited -and $clock.ElapsedMilliseconds -lt 45000) {
        Start-Sleep -Milliseconds 200
        $App.Refresh()
        if ($App.MainWindowHandle -eq [IntPtr]::Zero) { continue }
        try {
            $window = [System.Windows.Automation.AutomationElement]::FromHandle($App.MainWindowHandle)
            if (!$window -or !$window.FindFirst($scope, $button)) { continue }
            foreach ($node in $window.FindAll($scope, [System.Windows.Automation.Condition]::TrueCondition)) {
                if ($node.Current.Name -match 'App\.zan') { return $url }
            }
        } catch [System.Windows.Automation.ElementNotAvailableException] { continue }
    }
    throw 'WebView2 did not show the project and Run control'
}

function Invoke-LocalRpc([string]$Method, [object]$Params, [hashtable]$Capture) {
    if ($app.HasExited) { throw "Unexpected exit before $Method" }
    $json = @{method=$Method; params=$Params} | ConvertTo-Json -Depth 8 -Compress
    $content = [Net.Http.StringContent]::new($json, [Text.Encoding]::UTF8, 'application/json')
    $response = $null
    try {
        $task = $client.PostAsync($endpoint, $content)
        if ($null -ne $Capture) {
            # The native journal is atomically published before staging starts.
            # Let the writer retire it normally even if our read is still open.
            while (!$task.IsCompleted -and ![IO.File]::Exists($journal)) { [Threading.Thread]::Sleep(1) }
            if (![IO.File]::Exists($journal)) { throw 'Missed native save journal' }
            $stream = [IO.File]::Open($journal, 'Open', 'Read', [IO.FileShare]'ReadWrite, Delete')
            try {
                $Capture.bytes = [byte[]]::new($stream.Length)
                $stream.ReadExactly($Capture.bytes, 0, $Capture.bytes.Length)
            } finally { $stream.Dispose() }
        }
        $response = $task.GetAwaiter().GetResult()
        if (!$response.IsSuccessStatusCode) { throw "HTTP status $([int]$response.StatusCode)" }
        $raw = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
        $raw | ConvertFrom-Json
    } catch {
        # Never print the session URL.
        if ($_.Exception.Message -ceq 'Missed native save journal') { throw }
        throw "Local RPC failed for $Method ($($_.Exception.GetType().Name))"
    } finally {
        if ($response) { $response.Dispose() }
        $content.Dispose()
    }
}

function New-UpgradeProcess([string]$Executable, [string]$SandboxRoot, [switch]$OfflineWebViewPolicy) {
    $rootDir = Get-LocalDirectory $SandboxRoot
    $catalog = "$rootDir\packages.json"
    if ((Get-FileDigest $catalog) -cne (Get-TextDigest '{"schema":1,"packages":[]}')) { throw 'Expected empty offline catalog' }
    $info = [Diagnostics.ProcessStartInfo]::new($Executable)
    $info.WorkingDirectory = Get-LocalDirectory "$rootDir\Project"
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.WindowStyle = 'Hidden'
    $info.RedirectStandardOutput = $info.RedirectStandardError = $true
    $info.Environment.Clear()
    foreach ($key in 'SystemRoot','WINDIR','SystemDrive','ComSpec','OS','NUMBER_OF_PROCESSORS','PATHEXT',
        'PROCESSOR_ARCHITECTURE','ProgramFiles','ProgramFiles(x86)','ProgramW6432','ProgramData','ALLUSERSPROFILE') {
        $value = [Environment]::GetEnvironmentVariable($key)
        if ($value) { $info.Environment[$key] = $value }
    }
    $info.Environment['PATH'] = "$env:SystemRoot\System32"
    $info.Environment['HOME'] = $info.Environment['USERPROFILE'] = Get-LocalDirectory "$rootDir\user"
    $info.Environment['APPDATA'] = Get-LocalDirectory "$rootDir\roaming"
    $info.Environment['LOCALAPPDATA'] = Get-LocalDirectory "$rootDir\local"
    $info.Environment['TMP'] = $info.Environment['TEMP'] = Get-LocalDirectory "$rootDir\tmp"
    $info.Environment['ZAN_RUNTIME_CACHE_DIR'] = Get-LocalDirectory "$rootDir\cache"
    # SDK 0.2.22 uses LOCALAPPDATA after WebSecurity clears WEBVIEW2_USER_DATA_FOLDER.
    $null = Get-LocalDirectory "$rootDir\local\ZanGui\WebView2\default"
    $info.Environment['ZAN_PACKAGE_CENTER_FILE'] = $catalog
    if ($OfflineWebViewPolicy) { $info.Environment['ZAN_DEV_WEBVIEW_POLICY'] = 'offline-v1' }
    $info
}

function Invoke-WorkbenchStep([string]$Label, [string]$Folder, [hashtable]$Hashes, [bool]$PreservesBom, [scriptblock]$Action) {
    Assert-Installation $Folder $Hashes
    $exe = [IO.Path]::GetFullPath("$Folder/ZanAgent.exe")
    $info = New-UpgradeProcess $exe $sandbox.FullName -OfflineWebViewPolicy:$OfflineWebViewPolicy
    foreach ($versionOnly in $true, $false) {
        $info.ArgumentList.Clear()
        if ($versionOnly) { $info.ArgumentList.Add('--version') }
        $app = [Diagnostics.Process]::Start($info)
        try {
            $null = $app.StandardError.ReadToEndAsync()
            if ($versionOnly) {
                $stdout = $app.StandardOutput.ReadToEndAsync()
                if (!$app.WaitForExit(10000) -or $app.ExitCode -ne 0 -or !$stdout.Wait(2000) -or
                    $stdout.Result.Trim() -cnotmatch '^ZanAgent \d+\.\d+\.\d+ windows-x64 development$') {
                    throw "Expected a Windows development build for $Label"
                }
                continue
            }
            # Process.Path relies on the main module, which Windows may not yet
            # list when Start returns. Only retry an unavailable path on this PID.
            $startup = [Diagnostics.Stopwatch]::StartNew()
            $actualPath = $app.Path
            if (!$actualPath) {
                Write-Output "Waiting for executable path for $Label PID=$($app.Id)"
                while (!$actualPath -and !$app.HasExited -and $startup.ElapsedMilliseconds -lt 3000) {
                    Start-Sleep -Milliseconds 25
                    $app.Refresh()
                    $actualPath = $app.Path
                }
            }
            if ($app.HasExited) { throw "Early exit for $Label PID=$($app.Id) code=$($app.ExitCode)" }
            if (!$actualPath) { throw "Executable path unavailable for $Label PID=$($app.Id)" }
            if ($actualPath -ne $exe) { throw "Wrong executable for $Label PID=$($app.Id), expected $exe, got $actualPath" }
            $endpoint = Wait-Workbench $app
            $workspace = Invoke-LocalRpc 'wb_workspace_info' @{}
            if (!$workspace.ok -or !$workspace.hasZanProj -or $workspace.sdkVersion -cne $sdkVersion -or
                [IO.Path]::GetFullPath($workspace.rootPath) -ne $work) { throw "Wrong workspace or SDK for $Label" }
            $root = $workspace.rootPath
            $paths = @{sdkRoot='sdk'; zancPath='sdk/toolchain/zanc.exe'; lspPath='sdk/toolchain/zan-lsp.exe'
                dapPath='sdk/toolchain/zan-dap.exe'; gdbPath='sdk/toolchain/debugger/bin/gdb.exe'
                stdlibDir='sdk/stdlib'; packagesDir='sdk/packages'; templatesDir='sdk/templates'}
            foreach ($key in $paths.Keys) {
                if ([IO.Path]::GetFullPath($workspace.$key) -ne [IO.Path]::GetFullPath("$Folder/$($paths[$key])")) {
                    throw "Wrong $key for $Label"
                }
            }
            & $Action
            if (!$app.CloseMainWindow() -or !$app.WaitForExit(15000) -or $app.ExitCode -ne 0) {
                throw "Normal close failed for $Label"
            }
            if ($SessionHistory) { Assert-UpgradeSessions -DiskOnly }
            Write-Output "PASS $Label, embedded UI, private SDK, normal exit PID=$($app.Id)"
        } finally {
            try {
                if (!$app.HasExited) {
                    $app.Kill($true)
                    if (!$app.WaitForExit(10000)) { throw "Cannot stop $Label" }
                }
            } finally { $app.Dispose() }
        }
    }
}

function Assert-ProjectText([string]$Expected) {
    $digest = Get-TextDigest $Expected
    if ((Get-FileDigest "$work/$note") -cne $digest) { throw 'Saved project bytes changed' }
    $doc = Invoke-LocalRpc 'wb_read_file' @{expectedRoot=$root; path=$note; withDigest=$true}
    if (!$doc.ok -or $doc.content -cne $Expected -or $doc.digest -cne $digest -or
        ($PreservesBom -and ($doc.rawDigest -cne $digest -or $doc.bom -ne $false))) {
        throw 'Native project read disagrees with disk'
    }
}

function Set-ProjectText([string]$Before, [string]$After) {
    Assert-ProjectText $Before
    $entry = @{path=$note; expectedDigest=(Get-TextDigest $Before); content=$After}
    if ($PreservesBom) { $entry.expectedRaw = $entry.expectedDigest }
    $reply = Invoke-LocalRpc 'wb_lsp_save_batch' @{op='save'; expectedRoot=$root; files=@($entry)}
    if (!$reply.ok -or $reply.items.Count -ne 1 -or $reply.items[0].digest -cne (Get-TextDigest $After) -or
        ($PreservesBom -and ($reply.items[0].rawDigest -cne (Get-TextDigest $After) -or $reply.items[0].bom -ne $false))) {
        throw 'Native project save failed'
    }
    Assert-ProjectText $After
}

function Assert-RecoverySource([string]$Text, [bool]$HasBom) {
    $raw = if ($HasBom) { "`u{FEFF}$Text" } else { $Text }
    $expected = [Text.Encoding]::UTF8.GetBytes($raw)
    $rawHash = Get-TextDigest $raw
    if ((Get-FileDigest "$work/$target") -cne $rawHash -or
        ![Linq.Enumerable]::SequenceEqual[byte]([IO.File]::ReadAllBytes("$work/$target"), $expected)) {
        throw "Unexpected source bytes for $target (BOM=$HasBom)"
    }
    $doc = Invoke-LocalRpc 'wb_read_file' @{expectedRoot=$root; path=$target; withDigest=$true}
    if (!$doc.ok -or !$Text.Equals($doc.content, [StringComparison]::Ordinal) -or
        $doc.digest -cne (Get-TextDigest $Text) -or
        ($PreservesBom -and ($doc.rawDigest -cne $rawHash -or $doc.bom -ne $HasBom))) {
        throw "Unexpected source text or digests for $target (BOM=$HasBom)"
    }
}

function Assert-CleanProject {
    $plan = Invoke-LocalRpc 'wb_lsp_save_batch' @{op='inspect'; expectedRoot=$root}
    $list = Invoke-LocalRpc 'wb_list_files' @{}
    if (!$plan.ok -or $plan.pending -ne $false -or !$list.ok -or $list.pendingSave -ne $false -or
        [IO.File]::Exists($journal) -or (Get-FileDigest "$work/$target") -cne $original -or
        [IO.Directory]::GetFiles("$work/src", 'Created*.txt').Length -or [IO.Directory]::GetFiles("$work/src", '*.tmp').Length) {
        throw 'Expected clean project with exact original BOM bytes'
    }
    Assert-RecoverySource $originalText $true
}

# Derive the inspection version from the captured envelope and expected disk
# bytes, independently of the first reader (which may be the rollback build).
function Assert-SampleJournal([hashtable]$Sample) {
    $bytes = $Sample.bytes
    if ($bytes.Length -le 65 -or $bytes[64] -ne 10) { throw 'Malformed journal header' }
    $header = [Text.Encoding]::ASCII.GetString($bytes, 0, 64)
    $body = [Text.UTF8Encoding]::new($false, $true).GetString($bytes, 65, $bytes.Length - 65)
    if ($header -cne (Get-TextDigest $body)) { throw 'Wrong journal checksum' }
    $plan = $body | ConvertFrom-Json
    if ($plan.kind -cne 'editor' -or $plan.items.Count -ne $Sample.files.Count) { throw 'Wrong captured editor plan' }
    $state = $header
    for ($i = 0; $i -lt $plan.items.Count; $i++) {
        $item = $plan.items[$i]
        $before = if ($i -eq 0) { $original } else { 'missing' }
        $after = $Sample.rawHashes[$i]
        if ($item.path -cne $Sample.files[$i].path -or $item.before -cne $before -or $item.after -cne $after) {
            throw "Wrong captured path or byte hashes at $i"
        }
        if ($i -eq 0 -and $item.original -cne [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("`u{FEFF}$originalText"))) {
            throw 'Captured backup is not the exact original BOM source'
        }
        $state += ':' + $after
    }
    $Sample.version = Get-TextDigest $state
}

function Save-RecoverySample([hashtable]$Sample, [string]$Label) {
    Assert-CleanProject
    # Use enough real creations to observe the journal while staging. Never
    # manufacture a substitute journal if the capture window was missed.
    $changed = "// changed by $Label 中文🚀`r`nclass Recover {}`r`n"
    $files = @(@{path=$target; content=$changed; expectedDigest=(Get-TextDigest $originalText)})
    $files += @(foreach ($i in 1..96) { @{path="src/Created$i.txt"; content="$Label/$i"; expectedDigest='missing'} })
    if ($PreservesBom) {
        foreach ($file in $files) { $file.expectedRaw = if ($file.path -ceq $target) { $original } else { 'missing' } }
    }
    $Sample.files = $files
    # Freeze the writer's expectations before the RPC. The reader's BOM policy
    # must never reinterpret the other build's saved bytes during rollback.
    $Sample.rawHashes = @(foreach ($file in $files) {
        if ($PreservesBom -and $file.path -ceq $target) { Get-TextDigest "`u{FEFF}$changed" }
        else { Get-TextDigest $file.content }
    })
    $reply = Invoke-LocalRpc 'wb_lsp_save_batch' @{op='save'; expectedRoot=$root; files=$files} $Sample
    if (!$reply.ok -or $reply.items.Count -ne $files.Count -or [IO.File]::Exists($journal)) { throw "Failed sample save $Label" }
    for ($i = 0; $i -lt $files.Count; $i++) {
        $row = $reply.items[$i]
        if ($row.path -cne $files[$i].path -or $row.digest -cne (Get-TextDigest $files[$i].content) -or
            ($PreservesBom -and ($row.rawDigest -cne $Sample.rawHashes[$i] -or $row.bom -ne ($i -eq 0)))) {
            throw "Wrong sample save reply $Label at $i"
        }
    }
    Assert-RecoverySource $changed $PreservesBom
    Assert-SampleJournal $Sample
    $Sample.hash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($Sample.bytes)).ToLowerInvariant()
    Write-Output "PASS $Label source BOM=$PreservesBom textSHA256=$(Get-TextDigest $changed) rawSHA256=$($Sample.rawHashes[0]) journalSHA256=$($Sample.hash)"
}

function Assert-Preserved([hashtable]$Sample, [string]$Saved) {
    if ((Get-FileDigest $journal) -cne $Sample.hash -or (Get-FileDigest "$work/$note") -cne (Get-TextDigest $Saved)) {
        throw 'Pending record or independent save changed'
    }
    for ($i = 0; $i -lt $Sample.files.Count; $i++) {
        $file = $Sample.files[$i]
        if ((Get-FileDigest "$work/$($file.path)") -cne $Sample.rawHashes[$i]) { throw "Changed target $($file.path)" }
    }
}

function Install-RecoverySample([hashtable]$Sample, [string]$Saved) {
    # With both apps closed, reproduce the point after the last replacement
    # but before retirement. This is journal replay, without killing a process.
    $stream = [IO.File]::Open($journal, 'CreateNew', 'Write', 'None')
    try { $stream.Write($Sample.bytes, 0, $Sample.bytes.Length) }
    finally { $stream.Dispose() }
    Assert-Preserved $Sample $Saved
}

function Test-PendingSave([hashtable]$Sample, [string]$Saved, [switch]$Restore) {
    Assert-Preserved $Sample $Saved
    $list = Invoke-LocalRpc 'wb_list_files' @{}
    $plan = Invoke-LocalRpc 'wb_lsp_save_batch' @{op='inspect'; expectedRoot=$root}
    if (!$list.ok -or !$list.pendingSave -or $list.agentActive -or !$plan.ok -or !$plan.pending -or $plan.conflict -or
        $plan.kind -cne 'editor' -or $plan.version -cnotmatch '^[0-9a-f]{64}$' -or $plan.items.Count -ne $Sample.files.Count) {
        throw 'Pending editor save not recognized'
    }
    for ($i = 0; $i -lt $plan.items.Count; $i++) {
        $row = $plan.items[$i]
        if ($row.path -cne $Sample.files[$i].path -or $row.state -cne 'saved' -or $row.created -ne ($i -gt 0)) {
            throw "Wrong recovery preview at $i"
        }
    }
    if ($Sample.version -cne $plan.version) { throw 'Recovery version does not match expected bytes across builds' }
    Assert-ProjectText $Saved
    $blocked = Invoke-LocalRpc 'wb_lsp_save_batch' @{op='save'; expectedRoot=$root
        files=@(@{path=$note; content='must not land'; expectedDigest=(Get-TextDigest $Saved)})}
    if ($blocked.ok -ne $false -or !$blocked.pendingSave) { throw 'Overlapping batch was not blocked by pending save' }
    Assert-Preserved $Sample $Saved
    if ($SessionHistory) {
        Test-BlockedSessionAppend
        Assert-Preserved $Sample $Saved
    }
    if ($Restore) {
        $reply = Invoke-LocalRpc 'wb_lsp_save_batch' @{op='restore'; expectedRoot=$root; version=$plan.version}
        if (!$reply.ok -or !$reply.resolved) { throw 'Restore failed' }
        Assert-CleanProject
        Assert-ProjectText $Saved
        if ($SessionHistory) { Assert-UpgradeSessions }
    }
}

function Remove-UpgradeSandbox([string]$Path) {
    $resolved = (Get-Item -LiteralPath $Path -Force).FullName
    if ($resolved -cne $sandbox.FullName -or [IO.Path]::GetDirectoryName($resolved) -ne $tempRoot -or
        [IO.Path]::GetFileName($resolved) -cnotmatch '^zan-upgrade-[0-9a-f]{32}$') {
        throw 'Refusing to clean unexpected directory'
    }
    for ($attempt = 1; $attempt -le 20; $attempt++) {
        if (![IO.Directory]::Exists($resolved)) { return }
        Assert-PlainPath $resolved
        try {
            # PowerShell 7 does not follow directory links on recursive removal.
            Remove-Item -LiteralPath $resolved -Recurse -Force -ErrorAction Stop
            if (![IO.Directory]::Exists($resolved)) { return }
        } catch {
            if ($attempt -eq 20) { throw }
        }
        Start-Sleep -Milliseconds 500
    }
    throw "Isolation cleanup failed $resolved"
}

$OldDir = Get-LocalDirectory $OldDir
$NewDir = Get-LocalDirectory $NewDir
$Sdk = Get-LocalDirectory $Sdk
$tempRoot = [IO.Path]::TrimEndingDirectorySeparator((Get-LocalDirectory ([IO.Path]::GetTempPath())))
$oldHashes = Get-BuildDigests $OldDir @{
    'ZanAgent.exe'=$OldExeSha256
    'web_assets.bin'=$OldAssetsSha256
    'WebView2Loader.dll'=$OldLoaderSha256
}
$newHashes = Get-BuildDigests $NewDir @{
    'ZanAgent.exe'=$NewExeSha256
    'web_assets.bin'=$NewAssetsSha256
    'WebView2Loader.dll'=$oldHashes['WebView2Loader.dll']
}
if ($oldHashes['ZanAgent.exe'] -eq $newHashes['ZanAgent.exe']) { throw 'Two distinct development builds required' }
foreach ($name in '.zanagent-sdk','VERSION','toolchain','toolchain/WebView2Loader.dll','toolchain/zanc.exe',
    'toolchain/zan-lsp.exe','toolchain/zan-dap.exe','toolchain/debugger','toolchain/debugger/bin','toolchain/debugger/bin/gdb.exe',
    'stdlib','packages','templates','knowledge','knowledge/symbols.json','runtime','bootstrap','bootstrap/compiler_sources.txt') {
    Assert-PlainPath "$Sdk/$name"
}
$sdkVersion = [IO.File]::ReadAllText("$Sdk/VERSION").Trim()
if (!$sdkVersion -or [IO.File]::ReadAllText("$Sdk/.zanagent-sdk").Trim() -cne 'Generated by scripts/stage_sdk.py' -or
    (Get-FileDigest "$Sdk/toolchain/WebView2Loader.dll") -cne $oldHashes['WebView2Loader.dll']) { throw 'Expected matching managed SDK' }
foreach ($name in ($oldHashes.Keys + $newHashes.Keys | Sort-Object -Unique)) {
    Write-Output "$name SHA256 old=$($oldHashes[$name] ?? 'absent') new=$($newHashes[$name] ?? 'absent')"
}
Write-Output "Expected save BOM old=$([bool]$OldPreservesBom) new=$([bool]$NewPreservesBom)"

$handler = [Net.Http.HttpClientHandler]::new()
$handler.UseProxy = $handler.AllowAutoRedirect = $handler.UseCookies = $false
$client = [Net.Http.HttpClient]::new($handler)
$client.Timeout = [TimeSpan]::FromSeconds(30)
$dir = Join-Path $tempRoot ('zan-upgrade-' + [guid]::NewGuid().ToString('N'))
foreach ($source in $OldDir,$NewDir,$Sdk) {
    if ($dir.StartsWith($source.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Sandbox inside input directory' }
}
$sandbox = New-Item -ItemType Directory -Path $dir
$proxyGuard = $null
try {
    if ($OfflineWebViewPolicy) {
        # Reserve the fixed reject endpoint without ever listening. Fail before
        # launching either build if a local service already owns the endpoint.
        $proxyGuard = [Net.Sockets.Socket]::new('InterNetwork','Stream','Tcp')
        $proxyGuard.ExclusiveAddressUse = $true
        $proxyGuard.Bind([Net.IPEndPoint]::new([Net.IPAddress]::Loopback,1))
        Write-Output 'WebView policy offline-v1 requested. Runtime enforcement is not verified.'
    } else {
        Write-Warning 'No WebView policy requested. This mode requires system-enforced outbound isolation.'
    }
    $prior = "$dir\Build A"
    $next = "$dir\Build B"
    $work = "$dir\Project"
    foreach ($path in "$prior/sdk","$next/sdk","$work/src","$dir/user","$dir/roaming","$dir/tmp","$dir/cache",
        "$dir/local/ZanGui/WebView2/default") { $null = [IO.Directory]::CreateDirectory($path) }
    [IO.File]::WriteAllText("$dir/packages.json", '{"schema":1,"packages":[]}')
    [IO.FileInfo]::new("$dir/packages.json").IsReadOnly = $true
    Copy-BuildFiles $OldDir $prior $oldHashes
    Copy-BuildFiles $NewDir $next $newHashes
    $snapshot = Get-SdkSnapshot -Folder $Sdk -Copies @("$prior/sdk","$next/sdk")
    Assert-Installation $next $newHashes
    Write-Output "Managed SDK $sdkVersion, $($snapshot.Count) files per build"

    $note = 'src/Notes.txt'
    $target = 'src/Recover.zan'
    $journal = "$dir/local/ZanWorkbench/saves/$(Get-TextDigest $work.Replace('\','/').ToLowerInvariant()).pending"
    [IO.File]::WriteAllText("$work/zan.proj", "name = Example`ntype = console`nentry = src/App.zan`ncapabilities = []`n")
    [IO.File]::WriteAllText("$work/src/App.zan", "class App { public static void Main() {} }`n")
    [IO.File]::WriteAllText("$work/$note", 'initial')
    $originalText = "// 原文😀`r`nclass Recover {}`r`n"
    $original = Get-TextDigest "`u{FEFF}$originalText"
    [IO.File]::WriteAllText("$work/$target", $originalText, [Text.UTF8Encoding]::new($true))
    if ((Get-FileDigest "$work/$target") -cne $original) { throw 'Wrong initial source bytes' }
    $sampleA = @{}
    $sampleB = @{}
    Invoke-WorkbenchStep 'A save and capture' $prior $oldHashes $OldPreservesBom {
        Set-ProjectText 'initial' '旧版保存'
        if ($SessionHistory) { Initialize-UpgradeSessions }
        Save-RecoverySample $sampleA 'A'
    }
    Install-RecoverySample $sampleA '旧版保存'

    $damageCases = @('ZanAgent.exe','WebView2Loader.dll','sdk/VERSION')
    $damageCases += @($noticeHashes.Keys | Where-Object { $newHashes.ContainsKey($_) })
    foreach ($name in ($damageCases + 'web_assets.bin')) {
        Assert-DamageRejected $name
        Assert-Preserved $sampleA '旧版保存'
        if ($name -eq 'web_assets.bin') {
            # Keep B broken until A has really reopened and exited normally.
            Invoke-WorkbenchStep 'A after rejected B' $prior $oldHashes $OldPreservesBom { Test-PendingSave $sampleA '旧版保存' }
            Assert-Preserved $sampleA '旧版保存'
        }
        $source = if ($name -eq 'sdk/VERSION') { "$Sdk/VERSION" } else { "$NewDir/$name" }
        [IO.File]::Copy($source, "$next/$name", $true)
    }
    Invoke-WorkbenchStep 'B restore A and save' $next $newHashes $NewPreservesBom {
        Test-PendingSave $sampleA '旧版保存' -Restore
        if ($SessionHistory) { Test-UpgradedSessions }
        Set-ProjectText '旧版保存' '新版保存'
        Save-RecoverySample $sampleB 'B'
    }
    if ($SessionHistory) {
        # A pending editor save blocks chat. Exercise A's writer before
        # reinstalling B's journal for the original rollback/recovery check.
        Invoke-WorkbenchStep 'Rollback to A before journal replay' $prior $oldHashes $OldPreservesBom {
            Assert-ProjectText '新版保存'
            Assert-UpgradeSessions
            Select-UpgradeSession $conversation.emptyId
            Select-UpgradeSession $conversation.keep
            Add-UpgradeReview 'A2'
            Write-Output 'PASS A reopened B history, cleared row empty, deleted row absent, appended A2'
        }
    }
    Install-RecoverySample $sampleB '新版保存'
    Invoke-WorkbenchStep 'Rollback to A with B journal' $prior $oldHashes $OldPreservesBom { Test-PendingSave $sampleB '新版保存' }
    Assert-Preserved $sampleB '新版保存'
    Invoke-WorkbenchStep 'B again, restore and save' $next $newHashes $NewPreservesBom {
        Test-PendingSave $sampleB '新版保存' -Restore
        if ($SessionHistory) {
            Select-UpgradeSession $conversation.emptyId
            Select-UpgradeSession $conversation.keep
            Add-UpgradeReview 'B2'
            Write-Output 'PASS B reopened A rollback history, retained A1/B1/A2, appended B2'
        }
        Set-ProjectText '新版保存' '再次保存'
        Assert-CleanProject
    }
    if ((Get-FileDigest "$work/$note") -cne (Get-TextDigest '再次保存') -or (Get-FileDigest "$work/$target") -cne $original -or
        [IO.Directory]::GetFiles([IO.Path]::GetDirectoryName($journal)).Length) { throw 'Unexpected state after final exit' }
    $null = Get-BuildDigests $prior $oldHashes
    $null = Get-BuildDigests $next $newHashes
    $oldAfter = Get-BuildDigests $OldDir $oldHashes
    $newAfter = Get-BuildDigests $NewDir $newHashes
    foreach ($name in ($oldHashes.Keys + $newHashes.Keys | Sort-Object -Unique)) {
        Write-Output "$name final SHA256 old=$($oldAfter[$name] ?? 'absent') new=$($newAfter[$name] ?? 'absent')"
    }
    $null = Get-SdkSnapshot $Sdk $snapshot
    Write-Output 'PASS both builds, matching notices and managed SDK payload unchanged'
} finally {
    if ($proxyGuard) { $proxyGuard.Dispose() }
    $client.Dispose()
    Remove-UpgradeSandbox $dir
}
Write-Output 'PASS offline side-by-side development builds, rollback, re-entry and isolated cleanup'
