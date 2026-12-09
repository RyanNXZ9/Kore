"""Local Spotify, Spicetify, and SoundCloud controls through Windows media sessions and per-app audio."""
from __future__ import annotations

import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import threading
import time

from opennexus_spotify_audio import media_audio, process_names_for_app
from ouc_common import DEST_DIR, append_log

_LOCK = threading.Lock()
_cached: dict[str, dict] = {}
_checked: dict[str, float] = {}
_VALID_SOURCES = ('auto', 'spotify', 'soundcloud')


def _has_spicetify() -> bool:
    appdata = Path(os.environ.get('APPDATA', Path.home() / 'AppData' / 'Roaming'))
    local = Path(os.environ.get('LOCALAPPDATA', Path.home() / 'AppData' / 'Local'))
    if (appdata / 'spicetify' / 'config-xpui.ini').is_file():
        return True
    if (local / 'spicetify' / 'spicetify.exe').is_file():
        return True
    return bool(shutil.which('spicetify'))


def _clean_source(value: object) -> str:
    val = str(value or 'auto').strip().lower()
    return val if val in _VALID_SOURCES else 'auto'


def _open_player(source: str) -> None:
    if source == 'soundcloud':
        local = Path(os.environ.get('LOCALAPPDATA', Path.home() / 'AppData' / 'Local'))
        for candidate in (
            local / 'Programs' / 'soundcloud' / 'SoundCloud.exe',
            local / 'Programs' / 'SoundCloud' / 'SoundCloud.exe',
            local / 'SoundCloud' / 'SoundCloud.exe',
        ):
            if candidate.is_file():
                os.startfile(str(candidate))
                return
        os.startfile('https://soundcloud.com')
        return
    os.startfile('spotify:')

_MEDIA_SCRIPT = r'''
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType=WindowsRuntime]
  $propertiesType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType=WindowsRuntime]
  $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
  } | Select-Object -First 1
  function Await-Media($operation, [Type]$resultType) {
    $task = $asTask.MakeGenericMethod($resultType).Invoke($null, @($operation))
    if (-not $task.Wait(4500)) { throw 'O Spotify demorou para responder.' }
    return $task.Result
  }
  function Close-MediaObject($value) {
    if ($null -eq $value) { return }
    try {
      if ($value -is [System.IDisposable]) { ([System.IDisposable]$value).Dispose() }
      elseif ([System.Runtime.InteropServices.Marshal]::IsComObject($value)) {
        [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($value)
      }
    } catch {} # Album art cleanup must not invalidate the playback state.
  }
  $manager = Await-Media ($managerType::RequestAsync()) $managerType
  $wantedSource = '__SOURCE__'
  $scWindow = $false
  try {
    $scWindow = [bool](Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -match '(?i)soundcloud' } | Select-Object -First 1)
  } catch {}
  $allSessions = @($manager.GetSessions())
  $candidates = @()
  foreach ($s in $allSessions) {
    $aumid = [string]$s.SourceAppUserModelId
    $kind = ''
    $priority = 99
    if ($aumid -match '(?i)(spotify|spicetify)') {
      $kind = 'spotify'
      $priority = 1
    } elseif ($aumid -match '(?i)(soundcloud|auryo|soundnode)') {
      $kind = 'soundcloud'
      $priority = 1
    } elseif ($aumid -match '(?i)(chrome|msedge|brave|firefox|opera|vivaldi|arc|zen|chromium)') {
      if ($wantedSource -eq 'soundcloud' -or $scWindow) {
        $kind = 'soundcloud'
        $priority = 2
      }
    }
    if (-not $kind) { continue }
    if ($wantedSource -ne 'auto' -and $kind -ne $wantedSource) { continue }
    $isPlaying = ($s.GetPlaybackInfo().PlaybackStatus.ToString() -eq 'Playing')
    $candidates += [pscustomobject]@{
      Session = $s
      Kind = $kind
      AppId = $aumid
      PlayingRank = $(if ($isPlaying) { 0 } else { 1 })
      Priority = $priority
    }
  }
  $picked = $candidates | Sort-Object PlayingRank, Priority | Select-Object -First 1
  if (-not $picked) {
    $emptyTitle = if ($wantedSource -eq 'soundcloud') { 'Abra o SoundCloud' } else { 'Abra o Spotify ou SoundCloud' }
    $emptyArtist = if ($wantedSource -eq 'soundcloud') { 'Inicie uma faixa no SoundCloud (app ou navegador) para controlar por aqui.' } else { 'Inicie uma música no Spotify, Spicetify ou SoundCloud.' }
    @{ok=$true;available=$false;playing=$false;source=$(if($wantedSource -eq 'auto'){'spotify'}else{$wantedSource});app_id='';title=$emptyTitle;artist=$emptyArtist;cover='';position=0;duration=0;can_seek=$false;can_next=$false;can_previous=$false;can_toggle=$false} | ConvertTo-Json -Compress
    exit 0
  }
  $session = $picked.Session
  $activeSource = $picked.Kind
  $activeAppId = $picked.AppId
  $action = '__ACTION__'
  if ($action -ne 'status') {
    $operation = switch ($action) {
      'play_pause' { $session.TryTogglePlayPauseAsync() }
      'next' { $session.TrySkipNextAsync() }
      'previous' { $session.TrySkipPreviousAsync() }
      'seek' {
        $timeline = $session.GetTimelineProperties()
        if (-not $session.GetPlaybackInfo().Controls.IsPlaybackPositionEnabled -or $timeline.EndTime.Ticks -le 0) {
          throw 'Esta música não permite escolher o trecho no player do Windows.'
        }
        $first = [Math]::Max($timeline.StartTime.Ticks,$timeline.MinSeekTime.Ticks)
        $last = $timeline.EndTime.Ticks
        if ($timeline.MaxSeekTime.Ticks -gt $first) { $last = [Math]::Min($last,$timeline.MaxSeekTime.Ticks) }
        $target = [long][Math]::Max($first,[Math]::Min($last,[long]__POSITION_TICKS__))
        $session.TryChangePlaybackPositionAsync($target)
      }
    }
    if (-not (Await-Media $operation ([bool]))) { throw 'O Spotify não aceitou este comando agora.' }
  }
  $properties = Await-Media ($session.TryGetMediaPropertiesAsync()) $propertiesType
  $playback = $session.GetPlaybackInfo()
  $timeline = $session.GetTimelineProperties()
  $position = [Math]::Max(0,$timeline.Position.TotalSeconds)
  if ($playback.PlaybackStatus.ToString() -eq 'Playing') { $position += [Math]::Max(0,([DateTimeOffset]::Now - $timeline.LastUpdatedTime).TotalSeconds) }
  if ($timeline.EndTime.TotalSeconds -gt 0) { $position = [Math]::Min($position,$timeline.EndTime.TotalSeconds) }
  $cover = ''
  if ($properties.Thumbnail) {
    $stream=$null;$reader=$null
    try {
      $streamType = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType=WindowsRuntime]
      $stream = Await-Media ($properties.Thumbnail.OpenReadAsync()) $streamType
      # PowerShell exposes the raw WinRT stream as __ComObject. Adapt it before reading inherited members.
      $adapter = [System.IO.WindowsRuntimeStreamExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsStream' -and $_.GetParameters().Count -eq 1 -and
        $_.GetParameters()[0].ParameterType.FullName -eq 'Windows.Storage.Streams.IRandomAccessStream'
      } | Select-Object -First 1
      $reader = $adapter.Invoke($null, @($stream))
      if ($reader.Length -gt 0 -and $reader.Length -le 262144) {
        $bytes = New-Object byte[] ([int]$reader.Length)
        $offset = 0
        while ($offset -lt $bytes.Length) {
          $read = $reader.Read($bytes, $offset, $bytes.Length - $offset)
          if ($read -le 0) { break }
          $offset += $read
        }
        $mime = ''
        if ($bytes.Length -ge 3 -and $bytes[0] -eq 255 -and $bytes[1] -eq 216 -and $bytes[2] -eq 255) { $mime = 'image/jpeg' }
        elseif ($bytes.Length -ge 8 -and [BitConverter]::ToString($bytes,0,8) -eq '89-50-4E-47-0D-0A-1A-0A') { $mime = 'image/png' }
        elseif ($bytes.Length -ge 12 -and [Text.Encoding]::ASCII.GetString($bytes,0,4) -eq 'RIFF' -and [Text.Encoding]::ASCII.GetString($bytes,8,4) -eq 'WEBP') { $mime = 'image/webp' }
        if ($mime -and $offset -eq $bytes.Length) { $cover = 'data:' + $mime + ';base64,' + [Convert]::ToBase64String($bytes) }
      }
    } catch {} finally { Close-MediaObject $reader; Close-MediaObject $stream }
  }
  $controls=$playback.Controls
  @{ok=$true;available=$true;playing=($playback.PlaybackStatus.ToString() -eq 'Playing');source=$activeSource;app_id=$activeAppId;title=[string]$properties.Title;
    artist=[string]$properties.Artist;album=[string]$properties.AlbumTitle;cover=$cover;
    position=$position;duration=[Math]::Max(0,$timeline.EndTime.TotalSeconds);
    can_seek=([bool]$controls.IsPlaybackPositionEnabled -and $timeline.EndTime.Ticks -gt 0);
    can_next=[bool]$controls.IsNextEnabled;can_previous=[bool]$controls.IsPreviousEnabled;
    can_toggle=([bool]$controls.IsPlayPauseToggleEnabled -or [bool]$controls.IsPlayEnabled -or [bool]$controls.IsPauseEnabled)} | ConvertTo-Json -Compress
} catch { @{ok=$false;error='Não foi possível acessar o player de mídia no Windows.';diagnostic=($_.Exception.Message + ' [line ' + $_.InvocationInfo.ScriptLineNumber + ']')} | ConvertTo-Json -Compress }
'''


def _media(action='status', position=None, source='auto') -> dict:
    system = Path(os.environ.get('SystemRoot', r'C:\Windows'))
    shell = system / 'System32/WindowsPowerShell/v1.0/powershell.exe'
    src = _clean_source(source)
    cmd = (
        _MEDIA_SCRIPT
        .replace('__ACTION__', action)
        .replace('__SOURCE__', src)
        .replace('__POSITION_TICKS__', str(round(position * 10000000)) if position is not None else '0')
    )
    result = subprocess.run([str(shell), '-NoLogo', '-NoProfile', '-NonInteractive', '-Command', cmd], capture_output=True,
                            text=True, encoding='utf-8-sig', errors='replace', timeout=12,
                            creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
    if result.returncode or len(result.stdout) > 524288:
        raise ValueError('O player de mídia não respondeu. Abra o Spotify ou SoundCloud e tente novamente.')
    data = json.loads(result.stdout)
    if not isinstance(data, dict) or not isinstance(data.get('ok'), bool):
        raise ValueError('O Windows retornou um estado de mídia inválido.')
    diagnostic = data.pop('diagnostic', None)
    if diagnostic:
        append_log(DEST_DIR / 'logs' / 'spotify.log', str(diagnostic)[:2000])
    return data


def dispatch(action='state', payload=None) -> dict:
    payload = payload if isinstance(payload, dict) else {}
    if action not in ('state', 'play_pause', 'next', 'previous', 'seek', 'volume', 'mute', 'open'):
        return {'ok': False, 'error': 'Comando do player inválido.'}
    if os.name != 'nt':
        return {'ok': False, 'error': 'Os controles locais de mídia precisam do Windows.'}
    requested_source = _clean_source(payload.get('source'))
    try:
        with _LOCK:
            if action == 'state' and requested_source in _cached and not payload.get('refresh') and time.monotonic() - _checked.get(requested_source, 0.0) < 2:
                return dict(_cached[requested_source])
            prev = _cached.get(requested_source) or {}
            prev_app_id = str(prev.get('app_id') or '')
            prev_source = str(prev.get('source') or ('soundcloud' if requested_source == 'soundcloud' else 'spotify'))
            audio = None
            if action == 'seek':
                value = payload.get('position')
                if isinstance(value, bool) or not isinstance(value, (int, float)) or not 0 <= value <= 604800 or not math.isfinite(value):
                    raise ValueError('Escolha um tempo válido para a faixa.')
            elif action == 'volume':
                value = payload.get('value')
                if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or not 0 <= value <= 100:
                    raise ValueError('Escolha um volume entre 0 e 100.')
                app_names = process_names_for_app(prev_app_id, prev_source)
                audio = media_audio(volume=float(value), app_names=app_names)
                if not audio['can_volume']:
                    raise ValueError('Inicie uma faixa no player deste computador para ajustar o volume.')
            elif action == 'mute':
                if not isinstance(payload.get('value'), bool):
                    raise ValueError('Estado de volume inválido.')
                app_names = process_names_for_app(prev_app_id, prev_source)
                audio = media_audio(muted=payload['value'], app_names=app_names)
                if not audio['can_volume']:
                    raise ValueError('O player ainda não abriu uma saída de áudio neste computador.')
            elif action == 'open':
                _open_player('soundcloud' if requested_source == 'soundcloud' or (requested_source == 'auto' and prev_source == 'soundcloud') else 'spotify')
            data = (_media('seek', position=float(value), source=requested_source) if action == 'seek' else
                    _media(action if action in ('play_pause', 'next', 'previous') else 'status', source=requested_source))
            if not data.get('ok'):
                return data
            if action in ('play_pause', 'next', 'previous', 'seek') and not data.get('available'):
                raise ValueError('Abra o Spotify/Spicetify ou SoundCloud e inicie uma faixa primeiro.')
            active_source = str(data.get('source') or ('soundcloud' if requested_source == 'soundcloud' else 'spotify'))
            active_app_id = str(data.get('app_id') or '')
            data['requested_source'] = requested_source
            data['spicetify'] = _has_spicetify() if active_source == 'spotify' else False
            try:
                if audio is not None and action in ('volume', 'mute'):
                    data.update(audio)
                else:
                    data.update(media_audio(app_names=process_names_for_app(active_app_id, active_source)))
            except OSError:
                data.update(can_volume=False, volume=0, muted=False)
            _cached[requested_source] = dict(data)
            _checked[requested_source] = time.monotonic()
            return data
    except (OSError, ValueError, subprocess.TimeoutExpired) as exc:
        _cached.pop(requested_source, None)
        return {'ok': False, 'error': str(exc) if isinstance(exc, ValueError) else 'Não foi possível controlar o player. Verifique se ele está aberto.'}
