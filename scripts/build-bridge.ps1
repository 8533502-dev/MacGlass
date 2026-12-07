$ErrorActionPreference = "Stop"
$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $csc)) {
    throw "csc.exe not found at $csc"
}
$root = Split-Path -Parent $PSScriptRoot
# 主文件 + 各功能拆出去的 win32-bridge-*.cs（同一个 partial class Program）
$src = Get-ChildItem (Join-Path $root "services") -Filter "win32-bridge*.cs" | ForEach-Object { $_.FullName }
$out = Join-Path $root "services\win32-bridge.exe"

$wpfDir = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\WPF"
$rsp = Join-Path $env:TEMP "macglass-bridge-build.rsp"
@(
    "/nologo",
    "/optimize",
    "/target:exe",
    "/out:`"$out`"",
    "/r:Microsoft.CSharp.dll",
    "/r:System.Drawing.dll",
    "/r:System.Management.dll",
    "/r:System.Windows.Forms.dll",
    "/r:System.Web.Extensions.dll",
    "/r:`"$wpfDir\UIAutomationClient.dll`"",
    "/r:`"$wpfDir\UIAutomationTypes.dll`"",
    "/r:`"$wpfDir\WindowsBase.dll`""
) + ($src | ForEach-Object { "`"$_`"" }) | Set-Content -Path $rsp -Encoding UTF8
& $csc "@$rsp"
$ec = $LASTEXITCODE
Remove-Item $rsp -Force -ErrorAction SilentlyContinue

if ($ec -ne 0) {
    throw "csc.exe failed with exit code $ec"
}
# record the C# source fingerprint (publish refuses to ship an exe built from older sources)
& node (Join-Path $PSScriptRoot 'bridge-src-hash.js') --write
Write-Host "Built $out successfully."
