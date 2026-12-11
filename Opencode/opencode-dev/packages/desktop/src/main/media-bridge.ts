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
    [PSCustomObject]@{ source = $source; title = $title; artist = [string]$properties.Artist; priority = $priority }
  } | Sort-Object priority -Descending)
  if ($items.Count -eq 0) { '{}' }
  else { $items[0] | Select-Object source,title,artist | ConvertTo-Json -Compress }
} catch { '{}' }
`

export function registerMediaBridgeHandlers(): void {
  ipcMain.handle("kore:now-playing", async () => {
    if (process.platform !== "win32") return null
    try {
      const { stdout } = await execFileAsync(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(mediaScript, "utf16le").toString("base64")],
        { windowsHide: true, timeout: 8_000, maxBuffer: 32_768 },
      )
      const media = JSON.parse(stdout.trim()) as { source?: string; title?: string; artist?: string }
      if (!media.title || !media.source) return null
      return { source: media.source, title: media.title, artist: media.artist ?? "" }
    } catch {
      return null
    }
  })
}
