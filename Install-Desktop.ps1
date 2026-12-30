param([switch] $ConnectClients, [switch] $Open)
$ErrorActionPreference = 'Stop'
$nodePath = (Get-Command node.exe -ErrorAction Stop).Source
$psPath = (Get-Process -Id $PID).Path
$launcher = Join-Path $PSScriptRoot 'Open-AgentDesk.ps1'
$application = (Get-Item -LiteralPath (Join-Path $PSScriptRoot 'AgentDesk.exe')).FullName
$mcp = Join-Path $PSScriptRoot 'mcp.mjs'
$desktop = [Environment]::GetFolderPath([Environment+SpecialFolder]::DesktopDirectory)
$shortcutPath = Join-Path $desktop 'Agent 协作台.lnk'
$legacyArguments = '-NoProfile -WindowStyle Hidden -File "' + $launcher + '" -NodePath "' + $nodePath + '"'
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
if ((Test-Path -LiteralPath $shortcutPath) -and $shortcut.TargetPath -ne $application) {
    if ($shortcut.TargetPath -ne $psPath -or $shortcut.Arguments -ne $legacyArguments) {
        throw '桌面上已有同名快捷方式，并指向其他位置。'
    }
}
$shortcut.TargetPath = $application
$shortcut.IconLocation = (Join-Path $PSScriptRoot 'icons/agent-desk.ico') + ',0'
$shortcut.Arguments = ''
$shortcut.WorkingDirectory = $PSScriptRoot
$shortcut.Description = '打开 Agent 协作聊天室和用量看板'
$shortcut.Save()
$check = $shell.CreateShortcut($shortcutPath)
if ($check.TargetPath -ne $application -or $check.Arguments) { throw '快捷方式校验失败。' }
Write-Output 'DesktopShortcut: verified'

function Add-JsonBridge($path, $source) {
    if (!(Test-Path -LiteralPath $path)) { throw '未找到现有的 MCP 配置。' }
    $original = [IO.File]::ReadAllText($path)
    $config = if ($original.Trim()) { ConvertFrom-Json -InputObject $original -AsHashtable -Depth 80 } else { [ordered]@{} }
    if ($config -isnot [System.Collections.IDictionary]) { throw '现有 MCP 配置与预期不符。' }
    if (!$config.Contains('mcpServers')) { $config['mcpServers'] = [ordered]@{} }
    $servers = $config['mcpServers']
    if ($servers -isnot [System.Collections.IDictionary]) { throw '现有 MCP 服务列表与预期不符。' }
    $entry = [ordered]@{command=$nodePath;args=@($mcp,$source)}
    if ($source -eq 'workbuddy') { $entry['timeout'] = 130000 }
    if ($source -eq 'antigravity') { $entry['timeoutSeconds'] = 130 }
    if ($servers.Contains('agent-desk')) {
        $existing = $servers['agent-desk']
        if ($existing.command -ne $nodePath -or $existing.args.Count -ne 2 -or $existing.args[0] -ne $mcp -or $existing.args[1] -ne $source) {
            throw '已有同名 MCP 服务，保留现有设置。'
        }
        return
    }
    $servers['agent-desk'] = $entry
    $backup = $path + '.before-agent-desk'
    if (!(Test-Path -LiteralPath $backup)) { [IO.File]::Copy($path, $backup) }
    if ([IO.File]::ReadAllText($path) -cne $original) { throw 'MCP 配置刚被客户端更新，请重新运行。' }
    $pending = $path + '.' + [Guid]::NewGuid().ToString('N') + '.tmp'
    [IO.File]::WriteAllText($pending, (ConvertTo-Json -InputObject $config -Depth 80) + [Environment]::NewLine)
    [IO.File]::Move($pending, $path, $true)
    $new = (ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($path)) -AsHashtable).mcpServers['agent-desk']
    if ($new.args[1] -ne $source) { throw 'MCP 配置校验失败。' }
}

if ($ConnectClients) {
    try {
        $cmd = (Get-Command codex.exe -ErrorAction Stop).Source
        $previous = & $cmd mcp get agent-desk --json 2>$null
        if ($LASTEXITCODE -ne 0) {
            & $cmd mcp add agent-desk -- $nodePath $mcp codex | Out-Null
            if ($LASTEXITCODE -ne 0) { throw 'Codex CLI 拒绝添加。' }
            $previous = & $cmd mcp get agent-desk --json 2>$null
        }
        $registration = ($previous -join "`n") | ConvertFrom-Json
        if ($registration.transport.command -ne $nodePath -or $registration.transport.args[0] -ne $mcp -or $registration.transport.args[1] -ne 'codex') { throw 'Codex MCP 入口校验失败。' }
        Write-Output 'codex: config verified'
    } catch { Write-Warning "Codex: $($_.Exception.Message)" }
    foreach ($pair in @(@('workbuddy', '.workbuddy\mcp.json'), @('antigravity', '.gemini\config\mcp_config.json'))) {
        try {
            Add-JsonBridge (Join-Path ([Environment]::GetFolderPath('UserProfile')) $pair[1]) $pair[0]
            Write-Output "$($pair[0]): config verified"
        } catch { Write-Warning "$($pair[0]): $($_.Exception.Message)" }
    }
}
if ($Open) { Start-Process -FilePath $application -WindowStyle Normal }
