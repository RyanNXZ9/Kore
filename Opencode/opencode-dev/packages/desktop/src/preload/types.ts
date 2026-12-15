import type { StorageSnapshot, WindowSnapshot } from "../shared/ipc-transport"
import type { WindowBootstrap } from "../shared/window-bootstrap"

export interface KoreNativeBridge {
  dotWorker?: (input:Record<string,unknown>) => Promise<any>
  dotCloud?: (action: "status" | "enable" | "import" | "sync" | "pause" | "save" | "remove", input?: {account:string; id?:string; text?:string}) => Promise<{enabled:boolean; name?:string; synced?:string; total?:number; error?:string; canImport?:boolean; account?:string; memories?:{id:string;text:string}[]; saved?:boolean}>
  dotProfile?: (profile?: { name: string; avatar: number }) => Promise<{ name: string; avatar: number }>
  dotDirectory?: () => Promise<string>
  aiProvider?: (input: { name: string; url: string; model: string; local: boolean }) => Promise<string>
  sky?: (action:"login"|"register"|"disconnect"|"status") => Promise<{connected:boolean; temporary?:boolean; error?:string}>
  aiOffers?: () => Promise<Array<{ slug: string; name: string; category: string; kind: string; benefit: string; models: string[] }>>
  aiModels?: (url: string) => Promise<string[]>
  openGraph(directory?: string): Promise<string>
  closeGraph(url: string): Promise<void>
  openHub?(): Promise<void>
  nowPlaying?(): Promise<{ source: string; title: string; artist: string } | null>
  getToken(): Promise<string>
  ensureDaemon(): Promise<{ ok: boolean; started: boolean; token?: string; error?: string }>
  request(input: {
    path: string
    method?: string
    body?: string
  }): Promise<{ ok: boolean; status: number; text: string }>
  discordConnect(opts?: { presence?: boolean; details?: string; state?: string }): Promise<Record<string, unknown>>
  discordStatus(): Promise<Record<string, unknown>>
  discordPresence(opts: { enabled: boolean; details?: string; state?: string }): Promise<Record<string, unknown>>
  discordDisconnect(): Promise<Record<string, unknown>>
  skillsList(): Promise<Record<string, unknown>>
  skillsInstall(name: string): Promise<Record<string, unknown>>
  skillsUninstall(name: string): Promise<Record<string, unknown>>
  privateQuery(text:string):Promise<{answer:string;tokens:number;model:string}>
  siteProfileStatus(): Promise<Record<string, unknown>>
  siteProfileLogin(): Promise<Record<string, unknown>>
  siteProfileLink(input: string): Promise<Record<string, unknown>>
  siteProfileLogout(): Promise<Record<string, unknown>>
  siteProfileOpen(profileId?: string): Promise<{ ok: boolean; url: string }>
  islandStatus?(): Promise<{
    enabled: boolean
    visible: boolean
    autoCapture: boolean
    activeTask: { id: string; title: string; progress: number } | null
  }>
  islandToggle?(enabled?: boolean): Promise<{ ok: boolean; enabled: boolean }>
  islandCapture?(): Promise<{
    ok: boolean
    dataUrl?: string
    width?: number
    height?: number
    timestamp: string
    error?: string
  }>
  islandAsk?(input: { prompt: string; imageDataUrl?: string }): Promise<{
    ok: boolean
    answer?: string
    model?: string
    error?: string
  }>
  onIslandToChat?(cb: (payload: { prompt: string; imageDataUrl?: string }) => void): () => void
  onIslandRunQuery?(cb: (payload: { requestId: string; prompt: string; imageDataUrl?: string }) => void): () => void
  islandQueryResult?(payload: {
    requestId: string
    ok: boolean
    answer?: string
    model?: string
    error?: string
  }): Promise<void>
  reviewJob?: (id: string, approve: boolean) => Promise<void>
  dashboardTask?: (input: { id?: string; text?: string }) => Promise<Array<{ id: string; text: string; done: boolean }>>
  dashboardData?(): Promise<Record<string, unknown>>
  dashboardLayout?(patch: Record<string, unknown>): Promise<Record<string, unknown>>
  memoryTimeline?(): Promise<Array<Record<string, unknown>>>
  connectorsGet?(): Promise<Record<string, unknown>>
  connectorsSave?(patch: Record<string, unknown>): Promise<Record<string, unknown>>
  connectorsAgendaAdd?(input: { title: string; date: string }): Promise<Record<string, unknown>>
  connectorsGithub?(input: Record<string, unknown>): Promise<Record<string, unknown>>
  workflowTheme?: (colors: string[]) => void
  workflowBounds?:(bounds:{x:number;y:number;width:number;height:number})=>void
  studio?: (request:Record<string,unknown>)=>Promise<any>
  onStudio?: (cb:(request:any)=>void)=>()=>void
  dev?: (request:Record<string,unknown>)=>Promise<any>
  onDevEvent?: (cb:(event:any)=>void)=>()=>void
  dotPersonal?: (request:Record<string,unknown>)=>Promise<any>
  create?: (request:Record<string,unknown>)=>Promise<any>
  exchange?:(action:string,body?:string)=>Promise<{name:string;items:string[]}|undefined>
  importFlow?:(definition:string)=>Promise<{id:string}>
  clipboardSample?:(image:boolean)=>Promise<{text:string;image?:string}|undefined>
  workflowOpen?:()=>Promise<{title?:string;error?:string}>
  workflowClose?:()=>Promise<void>
  whatsappStatus?: () => Promise<{ qr: string; online: boolean; pairing: boolean }>
  accountList?: () => Promise<Array<{ provider: string; updated: string; count: number; error?: string }>>
  accountRemove?: (provider: string) => Promise<void>
  connectAccount?(
    provider: "google" | "calendar" | "outlook" | "github" | "youtube" | "shopify" | "whatsapp",
    shop?: { domain: string; clientId: string; secret: string },
  ): Promise<{
    ok: boolean
    connected: boolean
    error?: string
    provider: string
  }>
  syncAccounts?(): Promise<{
    ok: boolean
    emailsSynced: number
    rulesTriggered: number
    eventsSynced: number
    needsLogin?: boolean
    error?: string
  }>
  automationScheduleSave?(input: Record<string, unknown>): Promise<Record<string, unknown>>
  automationScheduleDelete?(id: string): Promise<boolean>
  automationAppTriggerSave?(input: Record<string, unknown>): Promise<Record<string, unknown>>
  automationAppTriggerDelete?(id: string): Promise<boolean>
  exportMindMapToNetwork?(
    mindmap: { root: string; branches: Array<{ title: string; children?: string[] }> },
    directory?: string,
  ): Promise<{ ok: boolean; addedNotes: number; addedEdges: number; project: string }>
  globalSemanticSearch?(
    query: string,
    limit?: number,
  ): Promise<
    Array<{
      source: "dot" | "network"
      project: string
      kind: string
      title: string
      detail: string
      date: string
      score: number
    }>
  >
  localModelsState?(): Promise<Record<string, unknown>>
  localModelsQuants?(repo: string): Promise<{
    ok: boolean
    repo: string
    quants: Array<{ id: string; files: Array<{ path: string; size: number }>; totalBytes: number; totalGB: number }>
    error?: string
  }>
  localModelsInstall?(input: { repo: string; quantId: string }): Promise<{ ok: boolean; error?: string }>
  localModelsCancel?(): Promise<{ ok: boolean }>
  localModelsStart?(id: string): Promise<{ ok: boolean; url?: string; model?: string; error?: string }>
  localModelsStop?(): Promise<{ ok: boolean }>
  localModelsRemove?(id: string): Promise<{ ok: boolean }>
  automationState?(): Promise<Record<string, unknown>>
  automationRuleSave?(input: Record<string, unknown>): Promise<Record<string, unknown>>
  automationRuleDelete?(id: string): Promise<boolean>
  automationEmailSimulate?(input: { from: string; subject: string; body: string }): Promise<Record<string, unknown>>
  automationMacroSave?(input: Record<string, unknown>): Promise<Record<string, unknown>>
  automationMacroDelete?(id: string): Promise<boolean>
  automationMacroRun?(id: string): Promise<Record<string, unknown>>
  automationFolderPick?(): Promise<{ ok: boolean; path: string }>
  automationFolderAdd?(input: { path: string; mode: string }): Promise<Record<string, unknown>>
  automationFolderRemove?(id: string): Promise<boolean>
  automationTaskEnqueue?(input: { title: string; detail?: string }): Promise<Record<string, unknown>>
  automationApprovalCreate?(input: Record<string, unknown>): Promise<Record<string, unknown>>
  automationApprovalDecide?(input: {
    planId: string
    stepId: string
    decision: "approved" | "rejected"
    note?: string
  }): Promise<Record<string, unknown>>
}

export type ElectronNative = {
  windowID: string
  bootstrap: WindowBootstrap
  storageSnapshot: Promise<StorageSnapshot>
  plugins: Promise<WindowSnapshot["plugins"]>
  getPathForFile(file: File): string
  kore?: KoreNativeBridge
}
