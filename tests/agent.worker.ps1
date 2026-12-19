# Run from the workspace root with PowerShell 7, Node.js and the Zan SDK.
# Shared Agent/editor journal only: ./tests/agent.worker.ps1 -Scenarios recovery
# Cross-project points handoff: ./tests/agent.worker.ps1 -Scenarios solutionpoints
# Markdown field-table analysis only (no build): node tests/worker/solutionpoints.cjs
# Loopback transport with sample bodies only (no build): node tests/worker/solutionpoints.cjs --http
param([string]$Sdk = $env:ZAN_HOME, [string[]]$Scenarios = @(), [switch]$Publish)
$ErrorActionPreference = 'Stop'
if (!$Sdk) { $Sdk = (Resolve-Path '../zan-lang').Path }
$compiler = Join-Path $Sdk 'toolchain/zanc.exe'
if (!(Test-Path -LiteralPath $compiler)) { $compiler = Join-Path $Sdk 'build/zanc.exe' }
$main = (Resolve-Path 'src/App.zan').Path
$files = Get-ChildItem src -Recurse -File -Filter '*.zan' | Where-Object FullName -ne $main | ForEach-Object FullName

function Assert-WorkerDirectory([string]$Path, [Nullable[datetime]]$Created) {
    for ($item = [IO.DirectoryInfo]::new($Path); $item; $item = $item.Parent) {
        if (!$item.Exists -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "Missing or linked Worker directory $($item.FullName)"
        }
    }
    if ($IsWindows -and $null -ne $Created -and [IO.Directory]::GetCreationTimeUtc($Path) -ne $Created) {
        throw "Replaced Worker directory $Path"
    }
}

function Remove-WorkerBuild {
    if ($buildName -cnotmatch '\Azan-worker-build-[a-f0-9]{32}\z' -or
        $dir -cne (Join-Path $tempRoot $buildName) -or $cache -cne (Join-Path $dir 'rt_cache')) {
        throw "Unexpected Worker build path $dir"
    }
    Assert-WorkerDirectory $dir $buildCreated
    if ($null -ne $cacheCreated) {
        Assert-WorkerDirectory $cache $cacheCreated
        # Only host artifacts produced by RuntimeBuilder. Leave unfamiliar SDK outputs intact.
        $units = 'zanc2_zanrt_core|zan_embed_api|zan_inflate|zanrt_(io_mt|io|sync|wasm|file|decimal|co|mem|crash|' +
                 'timer_(base|diag|sched|gc|dbl)|crypto_Hw(Aes|Asym|Base64|Cpu|Crc|Gcm|Hash|Pixel|Sm4))'
        $artifact = "\A(($units)\.(obj|o)|libzan(crash|crypto|timer)\.a)(\.stamp)?\z"
        foreach ($entry in Get-ChildItem -LiteralPath $cache -Force) {
            if (!$entry.PSIsContainer -and !($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) -and
                $entry.Name -cmatch $artifact) {
                [IO.File]::Delete($entry.FullName)
            }
        }
        if (!(Get-ChildItem -LiteralPath $cache -Force)) { [IO.Directory]::Delete($cache, $false) }
        foreach ($entry in Get-ChildItem -LiteralPath $dir -Force) {
            if ($entry.Name -ceq 'worker.exe' -and !$entry.PSIsContainer -and
                !($entry.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
                [IO.File]::Delete($entry.FullName)
            }
        }
    }
    if (Get-ChildItem -LiteralPath $dir -Force) { throw "Unrecognized or linked entries in $dir" }
    [IO.Directory]::Delete($dir, $false)
}

$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
Assert-WorkerDirectory $tempRoot
$buildName = 'zan-worker-build-' + [guid]::NewGuid().ToString('N')
$dir = Join-Path $tempRoot $buildName
$cache = Join-Path $dir 'rt_cache'
$exe = Join-Path $dir 'worker.exe'
$previous = $env:ZAN_HOME
$previousRuntimeCache = $env:ZAN_RUNTIME_CACHE_DIR
$previousBuildCache = $env:ZAN_BUILD_CACHE
$cacheCreated = $null
$buildCreated = (New-Item -ItemType Directory -Path $dir).CreationTimeUtc
try {
    Assert-WorkerDirectory $dir $buildCreated
    $cacheCreated = (New-Item -ItemType Directory -Path $cache).CreationTimeUtc
    Assert-WorkerDirectory $cache $cacheCreated
    $env:ZAN_HOME = $Sdk
    $env:ZAN_RUNTIME_CACHE_DIR = $cache
    $env:ZAN_BUILD_CACHE = '0'
    $flags = @()
    if ($Publish) {
        $flags = @('--publish','-O2','--define','PUBLISH')
        if ((Get-Content -LiteralPath "$Sdk/VERSION" -Raw).Trim() -eq '0.2.22') { $flags += '--no-strict-null' }
    }
    & $compiler tests/worker/verify_agent_worker.zan tests/worker/WorkerRecovery.zan tests/worker/WorkerIntegration.SolutionPoints.zan @files @flags --auto-stdlib --pkg-dir "$Sdk/packages" -o $exe
    if ($LASTEXITCODE -ne 0) { throw 'Worker test build failed' }
    node tests/agent.worker.cjs $exe @Scenarios
    if ($LASTEXITCODE -ne 0) { throw 'Worker test failed' }
} finally {
    $env:ZAN_HOME = $previous
    $env:ZAN_RUNTIME_CACHE_DIR = $previousRuntimeCache
    $env:ZAN_BUILD_CACHE = $previousBuildCache
    try { Remove-WorkerBuild }
    catch { Write-Warning "Worker cleanup incomplete at $dir. $_" -WarningAction Continue }
}
