# Dot-source only. The calling harness owns the sandbox and holds the handles
# across every restart. Browser arguments are not an OS outbound firewall.
function Assert-OfflineWebViewPolicy([string]$Image) {
    foreach ($marker in 'ZAN_DEV_WEBVIEW_POLICY','offline-v1','--disable-background-networking',
        '--host-resolver-rules="MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"',
        '--proxy-server=http://127.0.0.1:1 --proxy-bypass-list=<-loopback>;127.0.0.1') {
        if (!$Image.Contains($marker,[StringComparison]::Ordinal)) {
            throw 'Development executable does not support offline-v1. Use a policy-enabled build.'
        }
    }
}

function Assert-OfflineLocalPath([string]$Path) {
    $full = [IO.Path]::GetFullPath($Path,$PWD.Path)
    if ($full -notmatch '^[A-Z]:\\' -or [IO.DriveInfo]::new($full.Substring(0,3)).DriveType -ne 'Fixed') {
        throw 'Offline fixture requires a local fixed drive'
    }
    for ($item = [IO.DirectoryInfo]::new($full); $item; $item = $item.Parent) {
        if ([IO.File]::GetAttributes($item.FullName) -band [IO.FileAttributes]::ReparsePoint) {
            throw 'Offline fixture refuses linked paths'
        }
    }
}

function New-OfflineWebViewProxyGuard {
    # Reserve the reject endpoint without listening. Never reuse a local service.
    $socket = [Net.Sockets.Socket]::new('InterNetwork','Stream','Tcp')
    try {
        $socket.ExclusiveAddressUse = $true
        $socket.Bind([Net.IPEndPoint]::new([Net.IPAddress]::Loopback,1))
        return $socket
    } catch {
        $socket.Dispose()
        throw
    }
}

function Open-OfflineWebViewCatalog([string]$Folder) {
    Assert-OfflineLocalPath $Folder
    $file = [IO.FileInfo]::new([IO.Path]::GetFullPath("$Folder/packages.json"))
    $text = '{"schema":1,"packages":[]}'
    $writer = $file.Open([IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
    try { $writer.Write([Text.Encoding]::UTF8.GetBytes($text)) } finally { $writer.Dispose() }
    $file.IsReadOnly = $true
    $reader = $file.OpenRead()
    try {
        $file.Refresh()
        if (!$file.IsReadOnly -or $reader.Length -ne $text.Length -or [IO.File]::ReadAllText($file.FullName) -cne $text) {
            throw 'Expected read-only empty package catalog'
        }
        return $reader
    } catch {
        $reader.Dispose()
        throw
    }
}

function Set-OfflineWebViewEnvironment([hashtable]$EnvMap, [IO.FileStream]$Catalog) {
    # Start-Process overlays the parent environment. Remove all inherited
    # settings except Windows essentials and explicit fixture paths.
    $system = 'SystemRoot','WINDIR','SystemDrive','ComSpec','OS','NUMBER_OF_PROCESSORS','PATHEXT',
        'PROCESSOR_ARCHITECTURE','ProgramFiles','ProgramFiles(x86)','ProgramW6432','ProgramData','ALLUSERSPROFILE'
    foreach ($name in [Environment]::GetEnvironmentVariables().Keys) {
        if ($name -notin $system -and !$EnvMap.ContainsKey($name)) { $EnvMap[$name] = $null }
    }
    $EnvMap.PATH = "$env:SystemRoot\System32"
    $EnvMap.ZAN_PACKAGE_CENTER_FILE = $Catalog.Name
    $EnvMap.ZAN_DEV_WEBVIEW_POLICY = 'offline-v1'
    $EnvMap.NO_PROXY = '127.0.0.1'
    $EnvMap.LLM_BASE_URL = 'http://127.0.0.1:1/v1'
    # SDK 0.2.22 uses LOCALAPPDATA after WebSecurity clears the WebView override.
    $null = [IO.Directory]::CreateDirectory("$($EnvMap.LOCALAPPDATA)/ZanGui/WebView2/default")
}
