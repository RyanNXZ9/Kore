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

ipcRenderer.on("kore:spotlight",()=>window.dispatchEvent(new Event("kore:spotlight-key")))
ipcRenderer.on("kore:workflow-back", () => window.dispatchEvent(new Event("kore:workflow-back")))
ipcRenderer.on(DragCancelEvent, () => window.dispatchEvent(new Event(DragCancelEvent)))

const bootstrap = windowBootstrapFromArguments(process.argv)

// Asked before the page runs, so the stores the shell reads are hydrated on the first render.
const snapshot: Promise<WindowSnapshot> = ipcRenderer
  .invoke(WindowSnapshotChannel, storageSnapshotNames(bootstrap.id))
  .catch(() => ({ storage: {} }))

const koreBridge = {
  dotWorker: (input:Record<string,unknown>) => ipcRenderer.invoke("kore:dot-worker",input),
  dotCloud: (action: "status" | "enable" | "import" | "sync" | "pause" | "save" | "remove", input?: {account:string; id?:string; text?:string}) => ipcRenderer.invoke("kore:dot-cloud",action,input),
  dotProfile: (profile?: {name:string;avatar:number}) => ipcRenderer.invoke("kore:dot-profile",profile),
  dotDirectory: () => ipcRenderer.invoke("kore:dot-directory"),
  aiProvider: (input: {name:string;url:string;model:string;local:boolean}) => ipcRenderer.invoke("kore:ai-provider",input),
  sky: (action:"login"|"register"|"disconnect"|"status") => ipcRenderer.invoke("kore:sky",action),
  aiOffers: () => ipcRenderer.invoke("kore:ai-offers"),
  aiModels: (url:string) => ipcRenderer.invoke("kore:ai-models",url),
  openGraph: (directory?: string) => ipcRenderer.invoke("kore:open-graph", directory) as Promise<string>,
  closeGraph: (url:string) => ipcRenderer.invoke("kore:close-graph",url) as Promise<void>,
  openHub: () => ipcRenderer.invoke("kore:open-hub") as Promise<void>,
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
  privateQuery: (text:string) => ipcRenderer.invoke("kore:private-query", text),
  siteProfileStatus: () => ipcRenderer.invoke("kore:site-profile-status") as Promise<Record<string, unknown>>,
  siteProfileLogin: (force?:boolean) => ipcRenderer.invoke("kore:site-profile-login",force) as Promise<Record<string, unknown>>,
  siteProfileLink: (input: string) =>
    ipcRenderer.invoke("kore:site-profile-link", input) as Promise<Record<string, unknown>>,
  siteProfileLogout: () => ipcRenderer.invoke("kore:site-profile-logout") as Promise<Record<string, unknown>>,
  siteProfileOpen: (profileId?: string) =>
    ipcRenderer.invoke("kore:site-profile-open", profileId) as Promise<{ ok: boolean; url: string }>,
  islandStatus: () =>
    ipcRenderer.invoke("kore:island-status") as Promise<{
      enabled: boolean
      visible: boolean
      autoCapture: boolean
      activeTask: { id: string; title: string; progress: number } | null
    }>,
  islandToggle: (enabled?: boolean) =>
    ipcRenderer.invoke("kore:island-toggle", enabled) as Promise<{ ok: boolean; enabled: boolean }>,
  islandCapture: () =>
    ipcRenderer.invoke("kore:island-capture") as Promise<{
      ok: boolean
      dataUrl?: string
      width?: number
      height?: number
      timestamp: string
      error?: string
    }>,
  islandAsk: (input: { prompt: string; imageDataUrl?: string }) =>
    ipcRenderer.invoke("kore:island-ask", input) as Promise<{
      ok: boolean
      answer?: string
      model?: string
      error?: string
    }>,
  onIslandToChat: (cb: (payload: { prompt: string; imageDataUrl?: string }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: { prompt: string; imageDataUrl?: string }) =>
      cb(payload)
    ipcRenderer.on("kore:island-to-chat", listener)
    return () => ipcRenderer.removeListener("kore:island-to-chat", listener)
  },
  onIslandRunQuery: (cb: (payload: { requestId: string; prompt: string; imageDataUrl?: string }) => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: { requestId: string; prompt: string; imageDataUrl?: string },
    ) => cb(payload)
    ipcRenderer.on("kore:island-run-query", listener)
    return () => ipcRenderer.removeListener("kore:island-run-query", listener)
  },
  islandQueryResult: (payload: { requestId: string; ok: boolean; answer?: string; model?: string; error?: string }) =>
    ipcRenderer.invoke("kore:island-query-result", payload) as Promise<void>,
  reviewJob:(id:string,approve:boolean)=>ipcRenderer.invoke("kore:automation-review",id,approve),
  dashboardTask: (input:{id?:string;text?:string})=>ipcRenderer.invoke("kore:dashboard-task",input),
  dashboardData: () => ipcRenderer.invoke("kore:dashboard-data") as Promise<Record<string, unknown>>,
  dashboardLayout: (patch: Record<string, unknown>) =>
    ipcRenderer.invoke("kore:dashboard-layout", patch) as Promise<Record<string, unknown>>,
  memoryTimeline: () => ipcRenderer.invoke("kore:memory-timeline") as Promise<Array<Record<string, unknown>>>,
  connectorsGet: () => ipcRenderer.invoke("kore:connectors-get") as Promise<Record<string, unknown>>,
  connectorsSave: (patch: Record<string, unknown>) =>
    ipcRenderer.invoke("kore:connectors-save", patch) as Promise<Record<string, unknown>>,
  connectorsAgendaAdd: (input: { title: string; date: string }) =>
    ipcRenderer.invoke("kore:connectors-agenda-add", input) as Promise<Record<string, unknown>>,
  connectorsGithub: (input: Record<string, unknown>) =>
    ipcRenderer.invoke("kore:connectors-github", input) as Promise<Record<string, unknown>>,
  workflowTheme: (colors: string[]) => ipcRenderer.send("kore:workflow-theme", colors),
  workflowBounds: (bounds: {x:number;y:number;width:number;height:number}) => ipcRenderer.send("kore:workflow-bounds", bounds),
  studio:(request:Record<string,unknown>)=>ipcRenderer.invoke("kore:studio",request),
  onStudio:(cb:(request:any)=>void)=>{
    const listener=(_:unknown,request:any)=>cb(request)
    ipcRenderer.on("kore:studio-event",listener)
    return ()=>ipcRenderer.removeListener("kore:studio-event",listener)
  },
  exchange:(action:string,body?:string)=>ipcRenderer.invoke("kore:exchange",action,body),
  importFlow:(definition:string)=>ipcRenderer.invoke("kore:import-flow",definition),
  clipboardSample:(image:boolean)=>ipcRenderer.invoke("kore:clipboard-sample",image),
  workflowOpen:()=>ipcRenderer.invoke("kore:workflow-open"),
  workflowClose:()=>ipcRenderer.invoke("kore:workflow-close"),
  dev:(request:Record<string,unknown>)=>ipcRenderer.invoke("kore:dev",request),
  dotPersonal:(request:Record<string,unknown>)=>ipcRenderer.invoke("kore:dot-personal",request),
  create:(request:Record<string,unknown>)=>ipcRenderer.invoke("kore:create",request),
  onDevEvent:(cb:(event:any)=>void)=>{
    const listener=(_:unknown,event:any)=>cb(event)
    ipcRenderer.on("kore:dev-event",listener)
    return ()=>ipcRenderer.removeListener("kore:dev-event",listener)
  },
  whatsappStatus: () => ipcRenderer.invoke("kore:whatsapp-status"),
  accountList:()=>ipcRenderer.invoke("kore:account-list"),
  accountRemove:(provider:string)=>ipcRenderer.invoke("kore:account-remove",provider),
  connectAccount: (provider: "google" | "calendar" | "outlook" | "github" | "youtube" | "shopify" | "whatsapp",shop?:{domain:string;clientId:string;secret:string}) =>
    ipcRenderer.invoke("kore:account-connect", provider,shop) as Promise<{
      ok: boolean
      connected: boolean;error?:string
      provider: string
    }>,
  syncAccounts: () =>
    ipcRenderer.invoke("kore:account-sync") as Promise<{
      ok: boolean
      emailsSynced: number
      rulesTriggered: number
      eventsSynced: number
      needsLogin?: boolean
      error?: string
    }>,
  automationScheduleSave: (input: Record<string, unknown>) =>
    ipcRenderer.invoke("kore:automation-schedule-save", input) as Promise<Record<string, unknown>>,
  automationScheduleDelete: (id: string) =>
    ipcRenderer.invoke("kore:automation-schedule-delete", id) as Promise<boolean>,
  automationAppTriggerSave: (input: Record<string, unknown>) =>
    ipcRenderer.invoke("kore:automation-app-trigger-save", input) as Promise<Record<string, unknown>>,
  automationAppTriggerDelete: (id: string) =>
    ipcRenderer.invoke("kore:automation-app-trigger-delete", id) as Promise<boolean>,
  exportMindMapToNetwork: (
    mindmap: { root: string; branches: Array<{ title: string; children?: string[] }> },
    directory?: string,
  ) =>
    ipcRenderer.invoke("kore:mindmap-export-network", mindmap, directory) as Promise<{
      ok: boolean
      addedNotes: number
      addedEdges: number
      project: string
    }>,
  globalSemanticSearch: (query: string, limit?: number) =>
    ipcRenderer.invoke("kore:global-search", query, limit) as Promise<
      Array<{ source: "dot" | "network"; project: string; kind: string; title: string; detail: string; date: string; score: number }>
    >,
  localModelsState: () => ipcRenderer.invoke("kore:local-models-state") as Promise<Record<string, unknown>>,
  localModelsQuants: (repo: string) =>
    ipcRenderer.invoke("kore:local-models-quants", repo) as Promise<{
      ok: boolean
      repo: string
      quants: Array<{ id: string; files: Array<{ path: string; size: number }>; totalBytes: number; totalGB: number }>
      error?: string
    }>,
  localModelsInstall: (input: { repo: string; quantId: string }) =>
    ipcRenderer.invoke("kore:local-models-install", input) as Promise<{ ok: boolean; error?: string }>,
  localModelsCancel: () => ipcRenderer.invoke("kore:local-models-cancel") as Promise<{ ok: boolean }>,
  localModelsStart: (id: string) =>
    ipcRenderer.invoke("kore:local-models-start", id) as Promise<{ ok: boolean; url?: string; model?: string; error?: string }>,
  localModelsStop: () => ipcRenderer.invoke("kore:local-models-stop") as Promise<{ ok: boolean }>,
  localModelsRemove: (id: string) => ipcRenderer.invoke("kore:local-models-remove", id) as Promise<{ ok: boolean }>,
  automationState: () => ipcRenderer.invoke("kore:automation-state") as Promise<Record<string, unknown>>,
  automationRuleSave: (input: Record<string, unknown>) =>
    ipcRenderer.invoke("kore:automation-rule-save", input) as Promise<Record<string, unknown>>,
  automationRuleDelete: (id: string) => ipcRenderer.invoke("kore:automation-rule-delete", id) as Promise<boolean>,
  automationEmailSimulate: (input: { from: string; subject: string; body: string }) =>
    ipcRenderer.invoke("kore:automation-email-simulate", input) as Promise<Record<string, unknown>>,
  automationMacroSave: (input: Record<string, unknown>) =>
    ipcRenderer.invoke("kore:automation-macro-save", input) as Promise<Record<string, unknown>>,
  automationMacroDelete: (id: string) => ipcRenderer.invoke("kore:automation-macro-delete", id) as Promise<boolean>,
  automationMacroRun: (id: string) =>
    ipcRenderer.invoke("kore:automation-macro-run", id) as Promise<Record<string, unknown>>,
  automationFolderPick: () =>
    ipcRenderer.invoke("kore:automation-folder-pick") as Promise<{ ok: boolean; path: string }>,
  automationFolderAdd: (input: { path: string; mode: string }) =>
    ipcRenderer.invoke("kore:automation-folder-add", input) as Promise<Record<string, unknown>>,
  automationFolderRemove: (id: string) => ipcRenderer.invoke("kore:automation-folder-remove", id) as Promise<boolean>,
  automationTaskEnqueue: (input: { title: string; detail?: string }) =>
    ipcRenderer.invoke("kore:automation-task-enqueue", input) as Promise<Record<string, unknown>>,
  automationApprovalCreate: (input: Record<string, unknown>) =>
    ipcRenderer.invoke("kore:automation-approval-create", input) as Promise<Record<string, unknown>>,
  automationApprovalDecide: (input: { planId: string; stepId: string; decision: "approved" | "rejected"; note?: string }) =>
    ipcRenderer.invoke("kore:automation-approval-decide", input) as Promise<Record<string, unknown>>,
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
