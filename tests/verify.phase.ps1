# Run the native integration suite from a disposable project, never the user's workspace.
param([string]$Sdk = 'bin/sdk')
$ErrorActionPreference = 'Stop'
$Sdk = (Resolve-Path -LiteralPath $Sdk).Path
$main = (Resolve-Path 'src/App.zan').Path
$files = Get-ChildItem src -Recurse -File -Filter '*.zan' | Where-Object FullName -ne $main | ForEach-Object FullName
$parent = (Resolve-Path -LiteralPath $env:TEMP).Path
$dir = Join-Path $parent ('zan-phase-check-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $dir | Out-Null
try {
    Copy-Item -LiteralPath src/web_assets.bin -Destination $dir
    New-Item -ItemType Directory -Path "$dir/src" | Out-Null
    Copy-Item -LiteralPath src/App.zan -Destination "$dir/src"
    $oldSdk = $env:ZAN_HOME
    try {
        $env:ZAN_HOME = $Sdk
        & "$Sdk/toolchain/zanc.exe" tests/verify_phase_all.zan @files --auto-stdlib --pkg-dir "$Sdk/packages" -o "$dir/phase.exe"
        if ($LASTEXITCODE) { throw 'Native suite build failed' }
    } finally { $env:ZAN_HOME = $oldSdk }
    $start = [Diagnostics.ProcessStartInfo]::new("$dir/phase.exe")
    $start.WorkingDirectory = $dir
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.RedirectStandardOutput = $true
    $start.StandardOutputEncoding = [Text.Encoding]::UTF8
    foreach ($key in 'USERPROFILE','HOME','APPDATA','LOCALAPPDATA','TEMP','TMP') { $start.Environment[$key] = $dir }
    foreach ($key in 'LLM_API_KEY','LLM_BASE_URL') { $start.Environment.Remove($key) | Out-Null }
    $start.Environment['ZAN_HOME'] = $Sdk
    $start.Environment['ZAN_AGENT_EXTERNAL_SDK'] = '1'
    $process = [Diagnostics.Process]::Start($start)
    try {
        $read = $process.StandardOutput.ReadToEndAsync()
        if (!$process.WaitForExit(180000)) { $process.Kill($true); $process.WaitForExit(); throw 'Native suite timed out' }
        $output = $read.GetAwaiter().GetResult()
        $output -split '\r?\n'
        if ($process.ExitCode -or $output -notmatch '验证统计: [1-9]\d* 项通过, 0 项失败') { throw 'Native suite failed or incomplete' }
    } finally { $process.Dispose() }
} finally {
    $resolved = (Resolve-Path -LiteralPath $dir).Path
    if ($resolved -eq $dir -and (Split-Path $resolved -Parent) -eq $parent -and
        (Split-Path $resolved -Leaf) -match '^zan-phase-check-[a-f0-9]{32}$' -and
        !((Get-Item -LiteralPath $resolved).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
