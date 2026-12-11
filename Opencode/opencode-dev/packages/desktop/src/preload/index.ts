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
  nowPlaying: () =>
    ipcRenderer.invoke("kore:now-playing") as Promise<{ source: string; title: string; artist: string } | null>,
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
  discordConnect: (opts?: { presence?: boolean; details?: string; state?: string }) =>
    ipcRenderer.invoke("kore:discord-connect", opts) as Promise<Record<string, unknown>>,
  discordStatus: () => ipcRenderer.invoke("kore:discord-status") as Promise<Record<string, unknown>>,
  discordPresence: (opts: { enabled: boolean; details?: string; state?: string }) =>
    ipcRenderer.invoke("kore:discord-presence", opts) as Promise<Record<string, unknown>>,
  discordDisconnect: () => ipcRenderer.invoke("kore:discord-disconnect") as Promise<Record<string, unknown>>,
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
