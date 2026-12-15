import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { ipcMain } from "electron"

const execFileAsync = promisify(execFile)

// GSMTC exposes the same sessions that Windows shows for media keys, including browser playback.
const mediaScript = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime]
$propertiesType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties,Windows.Media.Control,ContentType=WindowsRuntime]
$streamType = [Windows.Storage.Streams.IRandomAccessStreamWithContentType,Windows.Storage.Streams,ContentType=WindowsRuntime]
$rasType = [Windows.Storage.Streams.IRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime]
$asStreamMethod = [System.IO.WindowsRuntimeStreamExtensions].GetMethod('AsStreamForRead', [type[]]@($rasType))
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition -and
  $_.GetGenericArguments().Count -eq 1 -and $_.GetParameters().Count -eq 1 -and $_.ReturnType.IsGenericType
} | Select-Object -First 1
try {
  $manager = $asTask.MakeGenericMethod($managerType).Invoke($null, @($managerType::RequestAsync())).GetAwaiter().GetResult()
  $items = @($manager.GetSessions() | ForEach-Object {
    $session = $_
    $playback = $session.GetPlaybackInfo()
    if ($playback.PlaybackStatus.ToString() -ne 'Playing') { return }
    $properties = $asTask.MakeGenericMethod($propertiesType).Invoke($null, @($session.TryGetMediaPropertiesAsync())).GetAwaiter().GetResult()
    $app = [string]$session.SourceAppUserModelId
    $title = [string]$properties.Title
    if ([string]::IsNullOrWhiteSpace($title)) { return }
    $source = if ($app -match 'spotify') { 'Spotify' }
      elseif (($app + ' ' + $title + ' ' + $properties.AlbumTitle) -match 'soundcloud') { 'SoundCloud' }
      elseif (($app + ' ' + $title) -match 'youtube') { 'YouTube' }
      elseif ($app -match 'chrome|msedge|firefox|brave|opera') { 'Navegador' }
      else { 'Mídia do PC' }
    $priority = switch ($source) { 'Spotify' { 4 } 'SoundCloud' { 3 } 'YouTube' { 2 } default { 1 } }
    [PSCustomObject]@{ source = $source; title = $title; artist = [string]$properties.Artist; priority = $priority; thumbRef = $properties.Thumbnail }
  } | Sort-Object priority -Descending)
  if ($items.Count -eq 0) { '{}' }
  else {
    $top = $items[0]
    $thumb = ''
    try {
      if ($top.thumbRef -and $asStreamMethod) {
        $stream = $asTask.MakeGenericMethod($streamType).Invoke($null, @($top.thumbRef.OpenReadAsync())).GetAwaiter().GetResult()
        $netStream = $asStreamMethod.Invoke($null, @($stream))
        $ms = New-Object System.IO.MemoryStream
        $netStream.CopyTo($ms)
        $bytes = $ms.ToArray()
        $ms.Dispose()
        $netStream.Dispose()
        if ($bytes.Length -gt 8 -and $bytes.Length -le 655360) {
          $ct = if ($bytes[0] -eq 0x89 -and $bytes[1] -eq 0x50) { 'image/png' }
            elseif ($bytes[0] -eq 0x52 -and $bytes[1] -eq 0x49) { 'image/webp' }
            else { 'image/jpeg' }
          $thumb = 'data:' + $ct + ';base64,' + [Convert]::ToBase64String($bytes)
        }
      }
    } catch { $thumb = '' }
    [PSCustomObject]@{ source = $top.source; title = $top.title; artist = $top.artist; thumbnail = $thumb } | ConvertTo-Json -Compress
  }
} catch { '{}' }
`

export interface NowPlayingInfo {
  source: string
  title: string
  artist: string
  thumbnail?: string
}

let cachedMedia: { at: number; value: NowPlayingInfo | null } = { at: 0, value: null }

export async function getNowPlaying(): Promise<NowPlayingInfo | null> {
  if (process.platform !== "win32") return null
  if (Date.now() - cachedMedia.at < 2200) return cachedMedia.value
  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(mediaScript, "utf16le").toString("base64")],
      { windowsHide: true, timeout: 8_000, maxBuffer: 1024 * 1024 },
    )
    const media = JSON.parse(stdout.trim()) as { source?: string; title?: string; artist?: string; thumbnail?: string }
    const value = !media.title || !media.source
      ? null
      : { source: media.source, title: media.title, artist: media.artist ?? "", thumbnail: media.thumbnail || undefined }
    cachedMedia = { at: Date.now(), value }
    return value
  } catch {
    cachedMedia = { at: Date.now(), value: null }
    return null
  }
}

export async function sendMediaControl(action: "prev" | "toggle" | "next"): Promise<boolean> {
  if (process.platform !== "win32") return false
  const vk = action === "prev" ? "0xB1" : action === "next" ? "0xB0" : "0xB3"
  const ps = `
Add-Type -TypeDefinition 'using System.Runtime.InteropServices; public class KMedia { [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, System.UIntPtr dwExtraInfo); }'
[KMedia]::keybd_event(${vk}, 0, 0, [System.UIntPtr]::Zero)
[KMedia]::keybd_event(${vk}, 0, 2, [System.UIntPtr]::Zero)
`
  try {
    await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(ps, "utf16le").toString("base64")],
      { windowsHide: true, timeout: 4_000 },
    )
    cachedMedia.at = 0
    return true
  } catch {
    return false
  }
}

export function registerMediaBridgeHandlers(): void {
  ipcMain.handle("kore:now-playing", () => getNowPlaying())
}
