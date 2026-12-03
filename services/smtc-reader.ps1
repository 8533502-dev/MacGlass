$ErrorActionPreference = "SilentlyContinue"
Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType=WindowsRuntime]
$null = [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType=WindowsRuntime]
$null = [Windows.Storage.Streams.IInputStream, Windows.Storage.Streams, ContentType=WindowsRuntime]
$script:asStreamForRead = [System.IO.WindowsRuntimeStreamExtensions].GetMethod('AsStreamForRead', [type[]]@([Windows.Storage.Streams.IInputStream]))

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await-WinRT($winRtTask, $resultType) {
  $asTask = $asTaskGeneric.MakeGenericMethod($resultType)
  $netTask = $asTask.Invoke($null, @($winRtTask))
  $netTask.Wait(1500) | Out-Null
  return $netTask.Result
}

function Read-Once {
try {
  if (-not $script:mgr) {
    $script:mgr = Await-WinRT ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
  }
  if (-not $script:mgr) { return '{"hasSession":false}' }
  $session = $script:mgr.GetCurrentSession()
  if (-not $session) { return '{"hasSession":false}' }

  $pb = $session.GetPlaybackInfo()
  $isPlaying = ($pb.PlaybackStatus.ToString() -eq 'Playing')
  $props = Await-WinRT ($session.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])

  $title = if ($props -and $props.Title) { [string]$props.Title } else { "" }
  $artist = if ($props -and $props.Artist) { [string]$props.Artist } else { "" }
  $appId = if ($session.SourceAppUserModelId) { [string]$session.SourceAppUserModelId } else { "" }
  $thumbPath = ""

  if ($props -and $props.Thumbnail -and $title) {
    try {
      $thumbDir = Join-Path $env:TEMP "mac-glass-thumbs"
      New-Item -ItemType Directory -Force -Path $thumbDir | Out-Null
      $hash = [Math]::Abs(($title + "|" + $artist).GetHashCode())
      $outFile = Join-Path $thumbDir "smtc-$hash.png"
      if (-not (Test-Path $outFile)) {
        $stream = Await-WinRT ($props.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
        if ($stream) {
          # PowerShell 5 reads .Size of this COM object as empty (QQ Music): convert to a .NET stream via reflection instead
          $ns = $script:asStreamForRead.Invoke($null, @($stream))
          $ms = New-Object System.IO.MemoryStream
          $ns.CopyTo($ms)
          $ns.Dispose()
          if ($ms.Length -gt 0 -and $ms.Length -lt 5000000) { [System.IO.File]::WriteAllBytes($outFile, $ms.ToArray()) }
        }
      }
      if (Test-Path $outFile) { $thumbPath = $outFile }
    } catch {}
  }

  # timeline (island scrubber); many players report 0, then the island hides the scrubber
  $pos = 0.0
  $dur = 0.0
  try {
    $tl = $session.GetTimelineProperties()
    if ($tl) {
      $dur = ($tl.EndTime - $tl.StartTime).TotalSeconds
      $pos = ($tl.Position - $tl.StartTime).TotalSeconds
      if ($isPlaying -and $tl.LastUpdatedTime.Year -gt 2000) {
        $lag = ([DateTimeOffset]::Now - $tl.LastUpdatedTime).TotalSeconds
        if ($lag -gt 0 -and $lag -lt 86400) { $pos += $lag }
      }
      if ($dur -lt 0) { $dur = 0.0 }
      if ($pos -lt 0) { $pos = 0.0 }
      if ($dur -gt 0 -and $pos -gt $dur) { $pos = $dur }
    }
  } catch {}

  $out = @{
    hasSession    = $true
    isPlaying     = $isPlaying
    title         = $title
    artist        = $artist
    appId         = $appId
    thumbnailPath = $thumbPath
    position      = [Math]::Round($pos, 1)
    duration      = [Math]::Round($dur, 1)
  }
  return ($out | ConvertTo-Json -Compress)
} catch {
  return '{"hasSession":false}'
}
}

# 输出一律 UTF-8（以前走控制台代码页 GBK，歌名在灵动岛里变成乱码）
$utf8 = New-Object System.Text.UTF8Encoding $false
$stdout = New-Object System.IO.StreamWriter ([Console]::OpenStandardOutput(), $utf8)
$stdout.AutoFlush = $true
if ($args -contains '-Loop') {
  # 常驻：主程序每次要数据就写一行，这里回一行 JSON。启动 PowerShell + 加载 WinRT 只做一次
  # （以前每 4 秒新开一个 PowerShell，每次要 1 秒多 CPU，是电脑时不时卡一下的原因之一）
  $stdin = New-Object System.IO.StreamReader ([Console]::OpenStandardInput(), $utf8)
  while ($true) {
    $line = $stdin.ReadLine()
    if ($null -eq $line) { break }
    $stdout.WriteLine((Read-Once))
  }
} else {
  $stdout.WriteLine((Read-Once))
}
