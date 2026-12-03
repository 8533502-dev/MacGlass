# MacGlass notifications helper (called by services/notifications-service.js)
# Keep this file ASCII-only: Windows PowerShell 5.1 reads scripts without BOM as ANSI.
#   -Mode resolve : In = [{aumid, scheme}]  -> Out = [{aumid, regName, regIcon, startName, protoExe, protoDesc}]
#   -Mode apply   : In = [{aumid}]          -> Out = [{aumid, had, value, created}] written BEFORE any change, then ShowBanner=0 is set
#   -Mode restore : In = [{aumid, had, value, created}] -> Out = [{aumid, ok}]
param([string]$Mode, [string]$In, [string]$Out)
$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding $false
if ($Mode -eq 'restore-record') {
  # used by the uninstaller: In = path of notif-native-banners.json (MacGlass is not running any more)
  $req = New-Object System.Collections.ArrayList
  $pend = [IO.Path]::Combine([IO.Path]::GetDirectoryName($In), 'notif-native-banners.pending.json')
  $seen = @{}
  if (Test-Path -LiteralPath $In) {
    $rec = [IO.File]::ReadAllText($In, [Text.Encoding]::UTF8) | ConvertFrom-Json
    if ($rec.entries) {
      foreach ($p in $rec.entries.PSObject.Properties) {
        $e = $p.Value
        [void]$req.Add([pscustomobject]@{ aumid = $p.Name; had = [bool]$e.had; value = [int]$e.value; created = [string]$e.created })
        $seen[$p.Name] = $true
      }
    }
  }
  if (Test-Path -LiteralPath $pend) {
    foreach ($e in @([IO.File]::ReadAllText($pend, [Text.Encoding]::UTF8) | ConvertFrom-Json)) {
      if ($e.aumid -and -not $seen.ContainsKey([string]$e.aumid)) { [void]$req.Add($e) }
    }
  }
  $Mode = 'restore'
  $cleanup = @($In, $pend)
} else {
$req = [IO.File]::ReadAllText($In, [Text.Encoding]::UTF8) | ConvertFrom-Json
}
$res = New-Object System.Collections.ArrayList
$hk = [Microsoft.Win32.Registry]::CurrentUser
$base = 'Software\Microsoft\Windows\CurrentVersion\Notifications\Settings'

function Save-Out($list) {
  [IO.File]::WriteAllText($Out, (ConvertTo-Json -InputObject @($list) -Depth 4 -Compress), $utf8)
}

if ($Mode -eq 'resolve') {
  $start = @{}
  try { foreach ($a in (Get-StartApps)) { if ($a.AppID -and -not $start.ContainsKey($a.AppID)) { $start[$a.AppID] = [string]$a.Name } } } catch { }
  foreach ($it in $req) {
    $id = [string]$it.aumid
    $r = @{ aumid = $id; regName = ''; regIcon = ''; startName = ''; protoExe = ''; protoDesc = '' }
    foreach ($root in @([Microsoft.Win32.Registry]::CurrentUser, [Microsoft.Win32.Registry]::LocalMachine)) {
      try {
        $k = $root.OpenSubKey('Software\Classes\AppUserModelId\' + $id)
        if ($k -ne $null) {
          if (-not $r.regName) { $r.regName = [string]$k.GetValue('DisplayName', '') }
          if (-not $r.regIcon) { $r.regIcon = [string]$k.GetValue('IconUri', '') }
          $k.Close()
        }
      } catch { }
    }
    if ($start.ContainsKey($id)) { $r.startName = $start[$id] }
    $sch = [string]$it.scheme
    if ($sch -match '^[A-Za-z][A-Za-z0-9+.-]{1,40}$') {
      try {
        $k = [Microsoft.Win32.Registry]::ClassesRoot.OpenSubKey($sch + '\shell\open\command')
        if ($k -ne $null) {
          $c = [string]$k.GetValue('')
          $k.Close()
          $exe = ''
          if ($c -match '^\s*"([^"]+)"') { $exe = $matches[1] } elseif ($c -match '^\s*(\S+\.exe)') { $exe = $matches[1] }
          if ($exe -and (Test-Path -LiteralPath $exe)) {
            $r.protoExe = $exe
            $r.protoDesc = [string](Get-Item -LiteralPath $exe).VersionInfo.FileDescription
          }
        }
      } catch { }
    }
    [void]$res.Add($r)
  }
  Save-Out $res
  exit 0
}

if ($Mode -eq 'apply') {
  # 1) record what is there now (written to Out before anything changes, so a crash can still be undone)
  foreach ($it in $req) {
    $id = [string]$it.aumid
    if (-not $id) { continue }
    $path = $base + '\' + $id
    $created = ''
    $cur = $base
    foreach ($p in $id.Split('\')) {
      $cur = $cur + '\' + $p
      $k = $hk.OpenSubKey($cur)
      if ($k -eq $null) { $created = $cur; break }
      $k.Close()
    }
    $had = $false
    $val = 0
    $k = $hk.OpenSubKey($path)
    if ($k -ne $null) {
      $v = $k.GetValue('ShowBanner', $null)
      if ($v -ne $null) { $had = $true; $val = [int]$v }
      $k.Close()
    }
    [void]$res.Add(@{ aumid = $id; had = $had; value = $val; created = $created })
  }
  Save-Out $res
  # 2) hide the Windows popup for each app (the toast still goes to the notification database)
  foreach ($r in $res) {
    try {
      $w = $hk.CreateSubKey($base + '\' + $r.aumid)
      $w.SetValue('ShowBanner', 0, [Microsoft.Win32.RegistryValueKind]::DWord)
      $w.Close()
    } catch { }
  }
  exit 0
}

if ($Mode -eq 'restore') {
  foreach ($it in $req) {
    $id = [string]$it.aumid
    $r = @{ aumid = $id; ok = $false }
    try {
      $path = $base + '\' + $id
      $k = $hk.OpenSubKey($path, $true)
      if ($k -ne $null) {
        if ($it.had) { $k.SetValue('ShowBanner', [int]$it.value, [Microsoft.Win32.RegistryValueKind]::DWord) }
        else { $k.DeleteValue('ShowBanner', $false) }
        $k.Close()
        $created = [string]$it.created
        if (-not $it.had -and $created) {
          # the key did not exist before: remove the empty keys we created, leaf first
          $cur = $path
          while ($cur.Length -ge $created.Length) {
            $k = $hk.OpenSubKey($cur)
            if ($k -eq $null) { break }
            $empty = ($k.ValueCount -eq 0 -and $k.SubKeyCount -eq 0)
            $k.Close()
            if (-not $empty) { break }
            $hk.DeleteSubKey($cur, $false)
            if ($cur -eq $created) { break }
            $cur = $cur.Substring(0, $cur.LastIndexOf('\'))
          }
        }
      }
      $r.ok = $true
    } catch { $r.err = $_.Exception.Message }
    [void]$res.Add($r)
  }
  if ($Out) { Save-Out $res }
  if ($cleanup) { foreach ($f in $cleanup) { Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue } }
  exit 0
}
exit 1
