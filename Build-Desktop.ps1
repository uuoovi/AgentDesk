param([string] $WebViewPackage, [string] $NodePath, [ValidateSet('AgentDesk.exe','AgentDesk.next.exe')] [string] $OutputFile = 'AgentDesk.exe')
$ErrorActionPreference = 'Stop'
if (!$WebViewPackage) { $WebViewPackage = Join-Path $PSScriptRoot 'tools/microsoft.web.webview2.1.0.3912.50.nupkg' }
if (!$NodePath) { $NodePath = (Get-Command node.exe -ErrorAction Stop).Source }
$runtime = Join-Path $PSScriptRoot 'runtime'
New-Item -ItemType Directory -Force -Path $runtime | Out-Null
$nodeDestination = Join-Path $runtime 'node.exe'
if (![IO.File]::Exists($nodeDestination) -or (Get-FileHash -LiteralPath $NodePath).Hash -ne (Get-FileHash -LiteralPath $nodeDestination).Hash) {
    Copy-Item -LiteralPath $NodePath -Destination $nodeDestination -Force
}

$sdk = [IO.Compression.ZipFile]::OpenRead((Get-Item -LiteralPath $WebViewPackage).FullName)
try {
    $files = [ordered]@{
        'lib/net462/Microsoft.Web.WebView2.Core.dll' = 'Microsoft.Web.WebView2.Core.dll'
        'lib/net462/Microsoft.Web.WebView2.WinForms.dll' = 'Microsoft.Web.WebView2.WinForms.dll'
        'runtimes/win-x64/native/WebView2Loader.dll' = 'WebView2Loader.dll'
    }
    foreach ($path in $files.Keys) {
        $entry = $sdk.GetEntry($path)
        if (!$entry) { throw "Missing WebView2 SDK component $path" }
        $target = Join-Path $PSScriptRoot $files[$path]
        $stream = $entry.Open()
        try { $expected = (Get-FileHash -InputStream $stream).Hash }
        finally { $stream.Dispose() }
        if (!(Test-Path -LiteralPath $target) -or (Get-FileHash -LiteralPath $target).Hash -ne $expected) {
            [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $target, $true)
        }
    }
    $license = $sdk.Entries | Where-Object FullName -Match '\ALICENSE(\.txt|\.md)?\z' | Select-Object -First 1
    if ($license) { [IO.Compression.ZipFileExtensions]::ExtractToFile($license, (Join-Path $runtime 'WebView2-LICENSE.txt'), $true) }
} finally { $sdk.Dispose() }

$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$workerName=if($OutputFile -eq 'AgentDesk.next.exe'){'AgentRun.next.exe'}else{'AgentRun.exe'}
$worker=Join-Path $PSScriptRoot $workerName
& $compiler /nologo /platform:x64 /target:exe /optimize+ "/out:$worker" (Join-Path $PSScriptRoot 'AgentRun.cs')
if ($LASTEXITCODE -ne 0) { throw 'Client lifetime helper build failed.' }
$outPath = Join-Path $PSScriptRoot $OutputFile
$core = Join-Path $PSScriptRoot 'Microsoft.Web.WebView2.Core.dll'
$winForms = Join-Path $PSScriptRoot 'Microsoft.Web.WebView2.WinForms.dll'
& $compiler /nologo /platform:x64 /target:winexe /optimize+ "/out:$outPath" "/win32icon:$(Join-Path $PSScriptRoot 'icons/agent-desk.ico')" "/win32manifest:$(Join-Path $PSScriptRoot 'Desktop.manifest')" /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Net.Http.dll "/reference:$core" "/reference:$winForms" (Join-Path $PSScriptRoot 'Desktop.cs')
if ($LASTEXITCODE -ne 0) { throw 'Desktop EXE build failed.' }
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'Desktop.config') -Destination ($outPath + '.config') -Force
$codex = Get-Command codex.exe -ErrorAction SilentlyContinue
if ($codex) {
    $state = Join-Path $PSScriptRoot '.local'
    New-Item -ItemType Directory -Force -Path $state | Out-Null
    [IO.File]::WriteAllText((Join-Path $state 'codex-path.txt'), $codex.Source)
}
Get-Item -LiteralPath $outPath | Select-Object FullName,Length
