param([string] $NodePath, [string] $WorkBuddyPath, [switch] $NoBrowser)
$ErrorActionPreference = 'Stop'
$state = Join-Path $PSScriptRoot '.local'
$address = Join-Path $state 'address'

function Get-DeskAddress {
    if (!(Test-Path -LiteralPath $address)) { return }
    $url = (Get-Content -LiteralPath $address -Raw).Trim()
    if ($url -cnotmatch '^http://127\.0\.0\.1:47339/[a-f0-9]{48}/$') { return }
    try {
        $response = Invoke-WebRequest -Uri ($url + 'api/state') -Headers @{ 'X-Agent-Desk' = 'local' } -TimeoutSec 2 -UseBasicParsing
        if ($response.StatusCode -eq 200) { return $url }
    } catch { return }
}

$url = Get-DeskAddress
if (!$url) {
    if (!$NodePath) { $NodePath = (Get-Command node.exe -ErrorAction Stop).Source }
    if (!$env:AGENT_DESK_CODEX) { $env:AGENT_DESK_CODEX = (Get-Command codex.exe -ErrorAction SilentlyContinue).Source }
    $localTools = Join-Path $PSScriptRoot 'tools'
    if (!$env:AGENT_DESK_AGY -and (Test-Path -LiteralPath (Join-Path $localTools 'agy.exe'))) {
        $env:AGENT_DESK_AGY = Join-Path $localTools 'agy.exe'
    }
    if ($WorkBuddyPath) { $env:AGENT_DESK_WORKBUDDY = $WorkBuddyPath }
    New-Item -ItemType Directory -Force -Path $state | Out-Null
    $entry = Join-Path $PSScriptRoot 'server.mjs'
    $log = Join-Path $state 'startup-errors.log'
    $child = Start-Process -FilePath $NodePath -ArgumentList ('"' + $entry + '"') -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -RedirectStandardError $log -PassThru
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        $url = Get-DeskAddress
        if ($url) { break }
        if ($child.HasExited) { throw ('协作台无法启动。请查看 ' + $log) }
        Start-Sleep -Milliseconds 200
    }
    if (!$url) { throw ('协作台启动超时。请查看 ' + $log) }
}
if (!$NoBrowser) { Start-Process $url -WindowStyle Normal }
