# Run from the workspace root with PowerShell 7, Node.js and the Zan SDK.
# Shared Agent/editor journal only: ./tests/agent.worker.ps1 -Scenarios recovery
param([string]$Sdk = $env:ZAN_HOME, [string[]]$Scenarios = @(), [switch]$Publish)
$ErrorActionPreference = 'Stop'
if (!$Sdk) { $Sdk = (Resolve-Path '../zan-lang').Path }
$compiler = Join-Path $Sdk 'toolchain/zanc.exe'
if (!(Test-Path -LiteralPath $compiler)) { $compiler = Join-Path $Sdk 'build/zanc.exe' }
$main = (Resolve-Path 'src/App.zan').Path
$files = Get-ChildItem src -Recurse -File -Filter '*.zan' | Where-Object FullName -ne $main | ForEach-Object FullName
$dir = Join-Path ([System.IO.Path]::GetTempPath()) ('zan-worker-build-' + [guid]::NewGuid().ToString('N'))
$exe = Join-Path $dir 'worker.exe'
$previous = $env:ZAN_HOME
New-Item -ItemType Directory -Path $dir | Out-Null
try {
    $env:ZAN_HOME = $Sdk
    $flags = @()
    if ($Publish) {
        $flags = @('--publish','-O2','--define','PUBLISH')
        if ((Get-Content -LiteralPath "$Sdk/VERSION" -Raw).Trim() -eq '0.2.22') { $flags += '--no-strict-null' }
    }
    & $compiler tests/worker/verify_agent_worker.zan tests/worker/WorkerRecovery.zan @files @flags --auto-stdlib --pkg-dir "$Sdk/packages" -o $exe
    if ($LASTEXITCODE -ne 0) { throw 'Worker test build failed' }
    node tests/agent.worker.cjs $exe @Scenarios
    if ($LASTEXITCODE -ne 0) { throw 'Worker test failed' }
} finally {
    $env:ZAN_HOME = $previous
    if (Test-Path -LiteralPath $exe -PathType Leaf) { Remove-Item -LiteralPath $exe }
    if (!(Get-ChildItem -LiteralPath $dir -Force)) { Remove-Item -LiteralPath $dir }
}
