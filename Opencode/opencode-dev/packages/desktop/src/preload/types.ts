import type { StorageSnapshot, WindowSnapshot } from "../shared/ipc-transport"
import type { WindowBootstrap } from "../shared/window-bootstrap"

export interface KoreNativeBridge {
  nowPlaying?(): Promise<{ source: string; title: string; artist: string } | null>
  getToken(): Promise<string>
  ensureDaemon(): Promise<{ ok: boolean; started: boolean; token?: string; error?: string }>
  request(input: { path: string; method?: string; body?: string }): Promise<{ ok: boolean; status: number; text: string }>
  discordConnect(opts?: { presence?: boolean; details?: string; state?: string }): Promise<Record<string, unknown>>
  discordStatus(): Promise<Record<string, unknown>>
  discordPresence(opts: { enabled: boolean; details?: string; state?: string }): Promise<Record<string, unknown>>
  discordDisconnect(): Promise<Record<string, unknown>>
  skillsList(): Promise<Record<string, unknown>>
  skillsInstall(name: string): Promise<Record<string, unknown>>
  skillsUninstall(name: string): Promise<Record<string, unknown>>
  siteProfileStatus(): Promise<Record<string, unknown>>
  siteProfileLogin(): Promise<Record<string, unknown>>
  siteProfileLink(input: string): Promise<Record<string, unknown>>
  siteProfileLogout(): Promise<Record<string, unknown>>
  siteProfileOpen(profileId?: string): Promise<{ ok: boolean; url: string }>
}

export type ElectronNative = {
  windowID: string
  bootstrap: WindowBootstrap
  storageSnapshot: Promise<StorageSnapshot>
  plugins: Promise<WindowSnapshot["plugins"]>
  getPathForFile(file: File): string
  kore?: KoreNativeBridge
}
