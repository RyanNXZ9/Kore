import { contextBridge, ipcRenderer, webUtils } from "electron"
import {
  DragCancelEvent,
  IpcTransportPort,
  WindowSnapshotChannel,
  storageSnapshotNames,
  type WindowSnapshot,
} from "../shared/ipc-transport"
import { windowBootstrapFromArguments } from "../shared/window-bootstrap"

ipcRenderer.on(IpcTransportPort, (event) => {
  const port = event.ports[0]

  if (port) window.postMessage(IpcTransportPort, "*", [port])
})

ipcRenderer.on(DragCancelEvent, () => window.dispatchEvent(new Event(DragCancelEvent)))

const bootstrap = windowBootstrapFromArguments(process.argv)

// Asked before the page runs, so the stores the shell reads are hydrated on the first render.
const snapshot: Promise<WindowSnapshot> = ipcRenderer
  .invoke(WindowSnapshotChannel, storageSnapshotNames(bootstrap.id))
  .catch(() => ({ storage: {} }))

const koreBridge = {
  getToken: () => ipcRenderer.invoke("kore:get-token") as Promise<string>,
  ensureDaemon: () =>
    ipcRenderer.invoke("kore:ensure-daemon") as Promise<{
      ok: boolean
      started: boolean
      token?: string
      error?: string
    }>,
  request: (input: { path: string; method?: string; body?: string }) =>
    ipcRenderer.invoke("kore:fetch", input) as Promise<{ ok: boolean; status: number; text: string }>,
  relayToken: () => ipcRenderer.invoke("kore:relay-token") as Promise<string>,
  relayStart: (opts?: {
    port?: number
    maxAttempts?: number
    rotateTimeoutMs?: number
    handoff?: "none" | "antigravity"
    windowTitle?: string
    dryRun?: boolean
  }) =>
    ipcRenderer.invoke("kore:relay-start", opts) as Promise<{
      ok: boolean
      pid?: number
      port?: number
      alreadyRunning?: boolean
      error?: string
      detail?: string
    }>,
  relayStop: (port?: number) => ipcRenderer.invoke("kore:relay-stop", port) as Promise<{ ok: boolean }>,
  relayRestart: (opts?: {
    port?: number
    maxAttempts?: number
    rotateTimeoutMs?: number
    handoff?: "none" | "antigravity"
    windowTitle?: string
    dryRun?: boolean
  }) =>
    ipcRenderer.invoke("kore:relay-restart", opts) as Promise<{
      ok: boolean
      pid?: number
      port?: number
      error?: string
      detail?: string
    }>,
  relayStatus: (port?: number) =>
    ipcRenderer.invoke("kore:relay-status", port) as Promise<Record<string, unknown>>,
  relayLimit: (input: { port?: number; id?: string; reason: string; prompt?: string }) =>
    ipcRenderer.invoke("kore:relay-limit", input) as Promise<{ ok: boolean; status: number; text: string }>,
  relayTestHandoff: (input?: {
    port?: number
    reason?: string
    prompt?: string
    windowTitle?: string
    handoff?: string
  }) =>
    ipcRenderer.invoke("kore:relay-test-handoff", input) as Promise<{
      ok: boolean
      text: string
      windowTitle: string
      handoff: string
      offlinePreview?: boolean
    }>,
  discordConnect: (opts?: { presence?: boolean; details?: string; state?: string }) =>
    ipcRenderer.invoke("kore:discord-connect", opts) as Promise<Record<string, unknown>>,
  discordStatus: () => ipcRenderer.invoke("kore:discord-status") as Promise<Record<string, unknown>>,
  discordPresence: (opts: { enabled: boolean; details?: string; state?: string }) =>
    ipcRenderer.invoke("kore:discord-presence", opts) as Promise<Record<string, unknown>>,
  discordDisconnect: () => ipcRenderer.invoke("kore:discord-disconnect") as Promise<Record<string, unknown>>,
  jbStatus: () => ipcRenderer.invoke("kore:jb-status") as Promise<Record<string, unknown>>,
  jbSet: (input: { enabled: boolean; text?: string }) =>
    ipcRenderer.invoke("kore:jb-set", input) as Promise<Record<string, unknown>>,
  jbReset: () => ipcRenderer.invoke("kore:jb-reset") as Promise<Record<string, unknown>>,
  skillsList: () => ipcRenderer.invoke("kore:skills-list") as Promise<Record<string, unknown>>,
  skillsInstall: (name: string) => ipcRenderer.invoke("kore:skills-install", name) as Promise<Record<string, unknown>>,
  skillsUninstall: (name: string) =>
    ipcRenderer.invoke("kore:skills-uninstall", name) as Promise<Record<string, unknown>>,
  siteProfileStatus: () => ipcRenderer.invoke("kore:site-profile-status") as Promise<Record<string, unknown>>,
  siteProfileLogin: () => ipcRenderer.invoke("kore:site-profile-login") as Promise<Record<string, unknown>>,
  siteProfileLink: (input: string) =>
    ipcRenderer.invoke("kore:site-profile-link", input) as Promise<Record<string, unknown>>,
  siteProfileLogout: () => ipcRenderer.invoke("kore:site-profile-logout") as Promise<Record<string, unknown>>,
  siteProfileOpen: (profileId?: string) =>
    ipcRenderer.invoke("kore:site-profile-open", profileId) as Promise<{ ok: boolean; url: string }>,
}

contextBridge.exposeInMainWorld("electron", {
  windowID: bootstrap.id,
  bootstrap,
  storageSnapshot: snapshot.then((snapshot) => snapshot.storage),
  plugins: snapshot.then((snapshot) => snapshot.plugins),
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
  kore: koreBridge,
})

contextBridge.exposeInMainWorld("koreNative", koreBridge)
