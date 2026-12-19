#requires -Version 7.3
# No UI, SDK copy, socket or project. Supply an existing external evidence directory.
param([Parameter(Mandatory)][string]$EvidenceRoot)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if (!$IsWindows) { throw 'Windows only' }

# Import only the launch configuration helpers. Do not run the upgrade harness.
$upgrade = "$PSScriptRoot/editor.upgrade.ps1"
$errors = $null
$ast = [Management.Automation.Language.Parser]::ParseFile($upgrade,[ref]$null,[ref]$errors)
if ($errors) { throw $errors[0] }
foreach ($name in 'Assert-PlainPath','Get-LocalDirectory','Get-FileDigest','Get-TextDigest',
    'Assert-OfflineWebViewPolicy','New-UpgradeProcess') {
    $node = $ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq $name},$false)
    . ([scriptblock]::Create($node.Extent.Text))
}
$repo = Get-LocalDirectory "$PSScriptRoot/.."
$sdk = Get-LocalDirectory "$repo/bin/sdk"
$parent = Get-LocalDirectory $EvidenceRoot
if (($parent.TrimEnd('\') + '\').StartsWith("$repo\",[StringComparison]::OrdinalIgnoreCase)) { throw 'Use an external directory' }
$out = (New-Item -ItemType Directory -Path (Join-Path $parent ('webview-offline-' + [guid]::NewGuid().ToString('N')))).FullName
Write-Output "Evidence $out"
foreach ($leaf in 'Project','user','roaming','tmp','cache','local\ZanGui\WebView2\default') {
    $null = [IO.Directory]::CreateDirectory("$out\$leaf")
}
$catalog = "$out\packages.json"
$exe = "$out\Probe.exe"
[IO.File]::WriteAllText($catalog, '{"schema":1,"packages":[]}')
$compiler = "$sdk\toolchain\zanc.exe"
$src = "$repo\src\WebSecurity.zan"
$digest = Get-FileDigest $src
[IO.File]::Copy($src,"$out\WebSecurity.zan")
[IO.File]::WriteAllText("$out\Probe.zan", @'
using System;
using Zan.Gui.WebView;

class Probe {
    public static void Main(string[] args) {
        WebSecurity.SanitizeEnvironment(args[0] == "dev");
        Console.WriteLine("args=" + Environment.GetEnvironmentVariable("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"));
        Console.WriteLine("channel=" + Environment.GetEnvironmentVariable("WEBVIEW2_RELEASE_CHANNEL_PREFERENCE"));
        Console.WriteLine("browser=" + Environment.GetEnvironmentVariable("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER"));
        Console.WriteLine("data=" + Environment.GetEnvironmentVariable("WEBVIEW2_USER_DATA_FOLDER"));
        Console.WriteLine("profile=" + WebView2.ProfileDir(""));
    }
}
'@)

function Invoke-ProbeProcess([Diagnostics.ProcessStartInfo]$Info,[string]$Label) {
    if ($Info.FileName -cnotin $compiler,$exe) { throw 'Unexpected executable' }
    $p = [Diagnostics.Process]::Start($Info)
    try {
        $stdout = $p.StandardOutput.ReadToEndAsync()
        $stderr = $p.StandardError.ReadToEndAsync()
        if (!$p.WaitForExit(180000)) { $p.Kill($true); throw "Timeout $Label" }
        [IO.File]::WriteAllText("$out\$Label.out",$stdout.Result)
        [IO.File]::WriteAllText("$out\$Label.err",$stderr.Result)
        if ($p.ExitCode -ne 0 -or $stderr.Result) { throw "Failed $Label exit=$($p.ExitCode) $($stderr.Result)" }
        $stdout.Result
    } finally { $p.Dispose() }
}

# Inspect legacy defaults without starting a process. Both paths keep the
# isolated profile and local package list, even with inherited browser flags.
$legacy = New-UpgradeProcess $exe $out
if ($legacy.Environment.ContainsKey('ZAN_DEV_WEBVIEW_POLICY') -or
    $legacy.Environment.ContainsKey('WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS') -or
    $legacy.Environment['ZAN_PACKAGE_CENTER_FILE'] -cne $catalog -or
    $legacy.Environment['LOCALAPPDATA'] -cne "$out\local") { throw 'Unexpected legacy process configuration' }
$info = New-UpgradeProcess $compiler $out -OfflineWebViewPolicy
$info.Environment['ZAN_HOME'] = $sdk
$info.Environment['ZAN_BUILD_CACHE'] = '0'
$info.WorkingDirectory = $out
foreach ($arg in 'Probe.zan','WebSecurity.zan','--auto-stdlib','--pkg-dir',"$sdk\packages",'--no-pkg-gen','-o',$exe) {
    $info.ArgumentList.Add($arg)
}
$null = Invoke-ProbeProcess $info 'compile'
if ((Get-FileDigest $src) -cne $digest -or (Get-FileDigest "$out\WebSecurity.zan") -cne $digest) { throw 'Source changed' }
$image = [Text.Encoding]::Latin1.GetString([IO.File]::ReadAllBytes($exe))
Assert-OfflineWebViewPolicy $image
$rejected = $false
try { Assert-OfflineWebViewPolicy ($image.Replace('offline-v1','unsupported')) }
catch { $rejected = $_.Exception.Message.StartsWith('Both development builds') }
if (!$rejected) { throw 'Unsupported baseline was admitted' }
Write-Output "PASS compiled WebSecurity=$digest SDK=$([IO.File]::ReadAllText("$sdk/VERSION").Trim()) and rejected missing policy"

$policy = '--disable-background-networking --disable-component-update --disable-sync ' +
    '--disable-domain-reliability --dns-prefetch-disable --no-pings --no-first-run --disable-quic ' +
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp ' +
    '--host-resolver-rules="MAP * ~NOTFOUND, EXCLUDE 127.0.0.1" ' +
    '--proxy-server=http://127.0.0.1:1 --proxy-bypass-list=<-loopback>;127.0.0.1'
$locked = '--disable-devtools --disable-features=DevTools'
foreach ($case in @(
    @{label='fixture'; mode='dev'; value='offline-v1'; expected=$policy},
    @{label='injected'; mode='dev'; value='offline-v1'; expected=$policy},
    @{label='default'; mode='dev'; value=$null; expected=''},
    @{label='case'; mode='dev'; value='OFFLINE-V1'; expected=''},
    @{label='suffix'; mode='dev'; value='offline-v1 --no-proxy-server'; expected=''},
    @{label='whitespace'; mode='dev'; value=' offline-v1'; expected=''},
    @{label='non-dev'; mode='non-dev'; value='offline-v1'; expected=$locked}
)) {
    $info = New-UpgradeProcess $exe $out -OfflineWebViewPolicy
    $envs = $info.Environment
    if ($envs['ZAN_DEV_WEBVIEW_POLICY'] -cne 'offline-v1' -or $envs['ZAN_PACKAGE_CENTER_FILE'] -cne $catalog -or
        $envs['LOCALAPPDATA'] -cne "$out\local" -or $envs['USERPROFILE'] -cne "$out\user" -or
        @($envs.Keys | Where-Object { $_ -match '^(WEBVIEW2_|LLM_|OPENAI_|ANTHROPIC_|.*_PROXY$)' }).Count) {
        throw 'Unsafe child environment'
    }
    if ($case.label -ne 'fixture') {
        $envs['WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS'] = '--no-proxy-server --remote-debugging-port=1111'
        $envs['WEBVIEW2_RELEASE_CHANNEL_PREFERENCE'] = '1'
        $envs['WEBVIEW2_BROWSER_EXECUTABLE_FOLDER'] = "$out\injected"
        $envs['WEBVIEW2_USER_DATA_FOLDER'] = "$out\wrong-profile"
        if ($null -eq $case.value) { $null = $envs.Remove('ZAN_DEV_WEBVIEW_POLICY') }
        else { $envs['ZAN_DEV_WEBVIEW_POLICY'] = $case.value }
    }
    $info.ArgumentList.Add($case.mode)
    $text = Invoke-ProbeProcess $info $case.label
    $expected = "args=$($case.expected)`nchannel=`nbrowser=`ndata=`nprofile=$out\local\ZanGui\WebView2\default"
    if ($text.TrimEnd().Replace("`r`n","`n") -cne $expected) { throw "Unexpected $($case.label) result $text" }
    Write-Output "PASS $($case.label) fixed arguments, cleared overrides, SDK profile"
}
[IO.File]::WriteAllText($catalog, '{}')
$rejected = $false
try { $null = New-UpgradeProcess $exe $out -OfflineWebViewPolicy } catch { $rejected = $_.Exception.Message -ceq 'Expected empty offline catalog' }
if (!$rejected) { throw 'Changed catalog was admitted' }
Write-Output 'PASS rejected changed catalog. Browser behavior and network isolation not tested.'
