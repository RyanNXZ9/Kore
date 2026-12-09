import type { StorageSnapshot, WindowSnapshot } from "../shared/ipc-transport"
import type { WindowBootstrap } from "../shared/window-bootstrap"

export interface KoreRelayStartOptions {
  port?: number
  maxAttempts?: number
  rotateTimeoutMs?: number
  handoff?: "none" | "antigravity"
  windowTitle?: string
  dryRun?: boolean
}

export interface KoreRelayLifecycleResult {
  ok: boolean
  pid?: number
  port?: number
  alreadyRunning?: boolean
  error?: string
  detail?: string
}

export interface KoreNativeBridge {
  getToken(): Promise<string>
  ensureDaemon(): Promise<{ ok: boolean; started: boolean; token?: string; error?: string }>
  request(input: { path: string; method?: string; body?: string }): Promise<{ ok: boolean; status: number; text: string }>
  relayToken(): Promise<string>
  relayStart(opts?: KoreRelayStartOptions): Promise<KoreRelayLifecycleResult>
  relayStop(port?: number): Promise<{ ok: boolean }>
  relayRestart(opts?: KoreRelayStartOptions): Promise<KoreRelayLifecycleResult>
  relayStatus(port?: number): Promise<Record<string, unknown>>
  relayLimit(input: { port?: number; id?: string; reason: string; prompt?: string }): Promise<{
    ok: boolean
    status: number
    text: string
  }>
  relayTestHandoff(input?: {
    port?: number
    reason?: string
    prompt?: string
    windowTitle?: string
    handoff?: string
  }): Promise<{
    ok: boolean
    text: string
    windowTitle: string
    handoff: string
    offlinePreview?: boolean
  }>
  discordConnect(opts?: { presence?: boolean; details?: string; state?: string }): Promise<Record<string, unknown>>
  discordStatus(): Promise<Record<string, unknown>>
  discordPresence(opts: { enabled: boolean; details?: string; state?: string }): Promise<Record<string, unknown>>
  discordDisconnect(): Promise<Record<string, unknown>>
  jbStatus(): Promise<Record<string, unknown>>
  jbSet(input: { enabled: boolean; text?: string }): Promise<Record<string, unknown>>
  jbReset(): Promise<Record<string, unknown>>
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
