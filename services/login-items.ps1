# MacGlass: Windows startup items ("Open at Login" in the Dock menu).
# -mode list : print every startup entry as JSON  [{ exe, on, kind, key, name }]
# -mode set  : -exe <full exe path> -on 1|0 -name <display name>, then print the list again
# Sources: HKCU/HKLM Run keys and the user/common Startup folders.
# Enabled/disabled state lives in Explorer\StartupApproved (the same place Task Manager writes),
# so turning an entry off is reversible. Only user-owned things are changed without admin rights.
param([string]$mode = 'list', [string]$exe = '', [string]$on = '0', [string]$name = '')
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$ws = New-Object -ComObject WScript.Shell
$enabledBytes = [byte[]](2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)
$disabledBytes = [byte[]](3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)
$cuA = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved'
$lmA = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved'
$sources = @(
  @{ kind = 'run'; key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'; ak = "$cuA\Run" },
  @{ kind = 'run'; key = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Run'; ak = "$lmA\Run" },
  @{ kind = 'run'; key = 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Run'; ak = "$lmA\Run32" },
  @{ kind = 'lnk'; key = [Environment]::GetFolderPath('Startup'); ak = "$cuA\StartupFolder" },
  @{ kind = 'lnk'; key = [Environment]::GetFolderPath('CommonStartup'); ak = "$lmA\StartupFolder" }
)

function ExeOf([string]$cmd) {
  $c = [Environment]::ExpandEnvironmentVariables($cmd.Trim())
  if ($c.StartsWith('"')) { $i = $c.IndexOf('"', 1); if ($i -gt 1) { return $c.Substring(1, $i - 1) } }
  $m = [regex]::Match($c, '^(.+?\.exe)', 'IgnoreCase')
  if ($m.Success) { return $m.Groups[1].Value }
  return $c
}
function IsOn([string]$ak, [string]$n) {
  $v = (Get-ItemProperty -LiteralPath $ak -Name $n).$n
  if ($v -is [byte[]] -and $v.Length -gt 0) { return (($v[0] -band 1) -eq 0) }
  return $true
}
function Scan() {
  $out = @()
  foreach ($s in $sources) {
    if ($s.kind -eq 'run') {
      $p = Get-ItemProperty -LiteralPath $s.key
      if (-not $p) { continue }
      foreach ($pr in $p.PSObject.Properties) {
        if ($pr.Name -in @('PSPath', 'PSParentPath', 'PSChildName', 'PSDrive', 'PSProvider')) { continue }
        $out += [pscustomobject]@{ exe = (ExeOf ([string]$pr.Value)); on = (IsOn $s.ak $pr.Name); kind = 'run'; key = $s.key; ak = $s.ak; name = $pr.Name; path = '' }
      }
    } else {
      if (-not $s.key) { continue }
      Get-ChildItem -LiteralPath $s.key -File | Where-Object { $_.Name -ne 'desktop.ini' } | ForEach-Object {
        $t = $_.FullName
        if ($_.Extension -eq '.lnk') { $t = $ws.CreateShortcut($_.FullName).TargetPath }
        $out += [pscustomobject]@{ exe = $t; on = (IsOn $s.ak $_.Name); kind = 'lnk'; key = $s.key; ak = $s.ak; name = $_.Name; path = $_.FullName }
      }
    }
  }
  return $out
}
function SetApproved([string]$ak, [string]$n, [byte[]]$val) {
  if (-not (Test-Path -LiteralPath $ak)) { New-Item -Path $ak | Out-Null }
  Set-ItemProperty -LiteralPath $ak -Name $n -Value $val -Type Binary
}

if ($mode -eq 'set' -and $exe) {
  $exeL = $exe.ToLower()
  $mine = @(Scan | Where-Object { $_.exe -and $_.exe.ToLower() -eq $exeL })
  if ($on -eq '1') {
    $done = $false
    foreach ($f in $mine) {
      if ($f.on) { $done = $true; continue }
      SetApproved $f.ak $f.name $enabledBytes
      $done = $true
    }
    if (-not $done) {
      $dir = [Environment]::GetFolderPath('Startup')
      $lnk = Join-Path $dir ($name + '.lnk')
      $sc = $ws.CreateShortcut($lnk)
      $sc.TargetPath = $exe
      $sc.WorkingDirectory = Split-Path -Parent $exe
      $sc.Save()
    }
  } else {
    foreach ($f in $mine) {
      if (-not $f.on) { continue }
      if ($f.kind -eq 'lnk' -and $f.ak -like 'HKCU*') { Remove-Item -LiteralPath $f.path -Force }
      else { SetApproved $f.ak $f.name $disabledBytes }
    }
  }
}
$all = @(Scan | ForEach-Object { [pscustomobject]@{ exe = $_.exe; on = $_.on; kind = $_.kind; scope = $(if ($_.ak -like 'HKCU*') { 'user' } else { 'machine' }); name = $_.name } })
ConvertTo-Json -InputObject $all -Compress
