import { createSignal } from "solid-js"
import { DEFAULT_ASCII_SCENE, isKoreAsciiSceneId, type KoreAsciiSceneId } from "./ascii-themes"
import { DEFAULT_KORE_CUSTOM_THEME, type KoreCustomTheme } from "./custom-theme"
import type { KorePetId } from "./mascots"

export const KORE_DAEMON_BASE = "http://127.0.0.1:41990"
const VISUAL_STORAGE_KEY = "kore-native-visual-v1"

export type KoreAsciiScene = "none" | KoreAsciiSceneId
export type KoreAsciiGlyphs = "ascii" | "braille" | "blocks" | "katakana"
export type KoreAsciiScale = "fine" | "normal" | "chunky"
export type KoreWallpaperFit = "cover" | "contain" | "tile" | "stretch"
export type KoreMascotPosition = "bottom-right" | "bottom-left" | "top-right" | "top-left"
export type KoreMascotId = "none" | KorePetId

export interface KoreVisualConfig {
  wordmark: boolean
  asciiScene: KoreAsciiScene
  asciiOpacity: number
  asciiSpeed: number
  /** Glyph ramp the character-field renderer samples. */
  asciiGlyphs: KoreAsciiGlyphs
  /** Cell size: fine 11px, normal 14px, chunky 18px. */
  asciiScale: KoreAsciiScale
  /** 20..100 — density/brightness of the character field. */
  asciiIntensity: number
  asciiPaused: boolean
  mascot: KoreMascotId
  mascotSecondary: KoreMascotId
  mascotScale: number
  mascotPosition: KoreMascotPosition
  mascotGlow: boolean
  wallpaperDataUrl: string
  wallpaperOpacity: number
  wallpaperBlur: number
  wallpaperDim: number
  wallpaperFit: KoreWallpaperFit
  customTheme: KoreCustomTheme
  visualSchemaVersion?: number
}

export const DEFAULT_KORE_VISUAL: KoreVisualConfig = {
  wordmark: true,
  asciiScene: DEFAULT_ASCII_SCENE,
  /** The scene is the window floor now, so it reads at near-full strength and the palette drives UI contrast. */
  asciiOpacity: 0.92,
  asciiSpeed: 1,
  asciiGlyphs: "ascii",
  asciiScale: "normal",
  asciiIntensity: 88,
  asciiPaused: false,
  mascot: "kore",
  mascotSecondary: "none",
  mascotScale: 1,
  mascotPosition: "bottom-right",
  mascotGlow: true,
  wallpaperDataUrl: "",
  wallpaperOpacity: 0.3,
  wallpaperBlur: 4,
  wallpaperDim: 0.45,
  wallpaperFit: "cover",
  customTheme: { ...DEFAULT_KORE_CUSTOM_THEME },
}

/** Scenes from the first native build that the ported 53-scene catalog spells differently. */
const LEGACY_SCENES: Record<string, KoreAsciiScene> = {
  matrix: "code",
  stars: "starry",
  nebula: "galaxy",
  rain: "rain",
  galaxy: "galaxy",
}

function migrateScene(value: unknown): KoreAsciiScene {
  if (value === "none") return "none"
  if (isKoreAsciiSceneId(value)) return value
  if (typeof value === "string" && LEGACY_SCENES[value]) return LEGACY_SCENES[value]
  return DEFAULT_ASCII_SCENE
}

/** 0.24 and 0.45 were earlier defaults that only produced a dim sheet over an opaque shell. */
const LEGACY_ASCII_OPACITY = 0.45

function migrateOpacity(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_KORE_VISUAL.asciiOpacity
  if (value <= LEGACY_ASCII_OPACITY + 0.01) return DEFAULT_KORE_VISUAL.asciiOpacity
  return Math.min(0.9, Math.max(0.05, value))
}

function migrateMascot(value: unknown): KoreMascotId {
  if (typeof value !== "string") return "none"
  if (value === "gengar" || value === "haunter" || value === "mewtwo") return "none"
  return value as KoreMascotId
}

export interface SidebarBadge {
  id: string
  name: string
  earned: boolean
  metric: string
  level?: number
}

export interface KoreBridge {
  privateQuery?:(text:string)=>Promise<{answer:string;tokens:number;model:string}>
  siteProfileStatus?: () => Promise<{
    authenticated: boolean
    data: {
      profile: { name: string; username: string; avatar: string }
      badges?: { catalog: SidebarBadge[] }
      badgeShowcase?: string[]
    } | null
  }>
  siteProfileLogin?: () => Promise<Record<string, unknown>>
  dotWorker?: (input:Record<string,unknown>) => Promise<any>
  dotCloud?: (action: "status" | "enable" | "import" | "sync" | "pause" | "save" | "remove", input?: {account:string; id?:string; text?:string}) => Promise<{enabled:boolean; name?:string; synced?:string; total?:number; error?:string; canImport?:boolean; account?:string; memories?:{id:string;text:string}[]; saved?:boolean}>
  dotProfile?: (profile?: { name: string; avatar: number }) => Promise<{ name: string; avatar: number }>
  dotDirectory?: () => Promise<string>
  aiProvider?: (input: { name: string; url: string; model: string; local: boolean }) => Promise<string>
  sky?: (action:"login"|"register"|"disconnect"|"status") => Promise<{connected:boolean; temporary?:boolean; error?:string}>
  aiOffers?: () => Promise<Array<{ slug: string; name: string; category: string; kind: string; benefit: string; models: string[] }>>
  aiModels?: (url: string) => Promise<string[]>
  openGraph?: (directory?: string) => Promise<string>
  closeGraph?: (url: string) => Promise<void>
  openHub?: () => Promise<void>
  nowPlaying?: () => Promise<{ source: string; title: string; artist: string } | null>
  getToken: () => Promise<string>
  ensureDaemon: () => Promise<{ ok: boolean; started: boolean; token?: string; error?: string }>
  request?: (input: { path: string; method?: string; body?: string }) => Promise<{
    ok: boolean
    status: number
    text: string
  }>
  skillsList?: () => Promise<{
    ok: boolean
    targetDir: string
    skills: Array<{
      id: string
      name: string
      description: string
      repo: string
      category: string
      installed: boolean
      installedPath: string
      bundled: boolean
    }>
    error?: string
  }>
  skillsInstall?: (name: string) => Promise<{ ok: boolean; path?: string; error?: string }>
  skillsUninstall?: (name: string) => Promise<{ ok: boolean; error?: string }>
  islandStatus?: () => Promise<{
    enabled: boolean
    visible: boolean
    autoCapture: boolean
    activeTask: { id: string; title: string; progress: number } | null
  }>
  islandToggle?: (enabled?: boolean) => Promise<{ ok: boolean; enabled: boolean }>
  islandCapture?: () => Promise<{
    ok: boolean
    dataUrl?: string
    width?: number
    height?: number
    timestamp: string
    error?: string
  }>
  islandAsk?: (input: { prompt: string; imageDataUrl?: string }) => Promise<{
    ok: boolean
    answer?: string
    model?: string
    error?: string
  }>
  onIslandToChat?: (cb: (payload: { prompt: string; imageDataUrl?: string }) => void) => () => void
  onIslandRunQuery?: (cb: (payload: { requestId: string; prompt: string; imageDataUrl?: string }) => void) => () => void
  islandQueryResult?: (payload: {
    requestId: string
    ok: boolean
    answer?: string
    model?: string
    error?: string
  }) => Promise<void>
  reviewJob?: (id: string, approve: boolean) => Promise<void>
  dashboardTask?: (input: { id?: string; text?: string }) => Promise<Array<{ id: string; text: string; done: boolean }>>
  dashboardData?: () => Promise<Record<string, unknown>>
  dashboardLayout?: (patch: Record<string, unknown>) => Promise<Record<string, unknown>>
  memoryTimeline?: () => Promise<Array<Record<string, unknown>>>
  connectorsGet?: () => Promise<Record<string, unknown>>
  connectorsSave?: (patch: Record<string, unknown>) => Promise<Record<string, unknown>>
  connectorsAgendaAdd?: (input: { title: string; date: string }) => Promise<Record<string, unknown>>
  connectorsGithub?: (input: Record<string, unknown>) => Promise<Record<string, unknown>>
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
  connectAccount?: (
    provider: "google" | "calendar" | "outlook" | "github" | "youtube" | "shopify" | "whatsapp",
    shop?: { domain: string; clientId: string; secret: string },
  ) => Promise<{
    ok: boolean
    connected: boolean
    error?: string
    provider: string
  }>
  syncAccounts?: () => Promise<{
    ok: boolean
    emailsSynced: number
    rulesTriggered: number
    eventsSynced: number
    needsLogin?: boolean
    error?: string
  }>
  automationScheduleSave?: (input: Record<string, unknown>) => Promise<Record<string, unknown>>
  automationScheduleDelete?: (id: string) => Promise<boolean>
  automationAppTriggerSave?: (input: Record<string, unknown>) => Promise<Record<string, unknown>>
  automationAppTriggerDelete?: (id: string) => Promise<boolean>
  exportMindMapToNetwork?: (
    mindmap: { root: string; branches: Array<{ title: string; children?: string[] }> },
    directory?: string,
  ) => Promise<{ ok: boolean; addedNotes: number; addedEdges: number; project: string }>
  globalSemanticSearch?: (
    query: string,
    limit?: number,
  ) => Promise<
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
  localModelsState?: () => Promise<Record<string, unknown>>
  localModelsQuants?: (repo: string) => Promise<{
    ok: boolean
    repo: string
    quants: Array<{ id: string; files: Array<{ path: string; size: number }>; totalBytes: number; totalGB: number }>
    error?: string
  }>
  localModelsInstall?: (input: { repo: string; quantId: string }) => Promise<{ ok: boolean; error?: string }>
  localModelsCancel?: () => Promise<{ ok: boolean }>
  localModelsStart?: (id: string) => Promise<{ ok: boolean; url?: string; model?: string; error?: string }>
  localModelsStop?: () => Promise<{ ok: boolean }>
  localModelsRemove?: (id: string) => Promise<{ ok: boolean }>
  automationState?: () => Promise<Record<string, unknown>>
  automationRuleSave?: (input: Record<string, unknown>) => Promise<Record<string, unknown>>
  automationRuleDelete?: (id: string) => Promise<boolean>
  automationEmailSimulate?: (input: { from: string; subject: string; body: string }) => Promise<Record<string, unknown>>
  automationMacroSave?: (input: Record<string, unknown>) => Promise<Record<string, unknown>>
  automationMacroDelete?: (id: string) => Promise<boolean>
  automationMacroRun?: (id: string) => Promise<Record<string, unknown>>
  automationFolderPick?: () => Promise<{ ok: boolean; path: string }>
  automationFolderAdd?: (input: { path: string; mode: string }) => Promise<Record<string, unknown>>
  automationFolderRemove?: (id: string) => Promise<boolean>
  automationTaskEnqueue?: (input: { title: string; detail?: string }) => Promise<Record<string, unknown>>
  automationApprovalCreate?: (input: Record<string, unknown>) => Promise<Record<string, unknown>>
  automationApprovalDecide?: (input: {
    planId: string
    stepId: string
    decision: "approved" | "rejected"
    note?: string
  }) => Promise<Record<string, unknown>>
}

declare global {
  interface Window {
    koreNative?: KoreBridge
    electron?: { kore?: KoreBridge }
    __KORE_TOKEN__?: string
  }
}

export function getKoreBridge(): KoreBridge | undefined {
  if (typeof window === "undefined") return undefined
  return window.koreNative ?? window.electron?.kore
}

function getBridge(): KoreBridge | undefined {
  return getKoreBridge()
}

function loadVisualConfig(): KoreVisualConfig {
  try {
    const raw = localStorage.getItem(VISUAL_STORAGE_KEY)
    if (!raw) {
      return {
        ...DEFAULT_KORE_VISUAL,
        customTheme: { ...DEFAULT_KORE_CUSTOM_THEME },
      }
    }
    const parsed = JSON.parse(raw) as Partial<KoreVisualConfig> & { asciiScene?: unknown; mascot?: unknown }
    const isV2 = parsed.visualSchemaVersion === 2
    const migratePair = parsed.mascot === "cat" && parsed.mascotSecondary === "dragon" && !localStorage.getItem("kore.pet.default.v3")
    const rawPrimary = migratePair ? "kore" : migrateMascot(parsed.mascot ?? "kore")
    const rawSecondary = migratePair ? "none" : migrateMascot(parsed.mascotSecondary ?? "none")
    const mascot = !isV2 && rawPrimary === "none" && rawSecondary === "none" ? DEFAULT_KORE_VISUAL.mascot : rawPrimary
    const mascotSecondary =
      !isV2 && rawPrimary === "none" && rawSecondary === "none" ? DEFAULT_KORE_VISUAL.mascotSecondary : rawSecondary
    const asciiIntensity =
      !isV2 && (parsed.asciiIntensity == null || parsed.asciiIntensity === 62)
        ? DEFAULT_KORE_VISUAL.asciiIntensity
        : typeof parsed.asciiIntensity === "number"
          ? parsed.asciiIntensity
          : DEFAULT_KORE_VISUAL.asciiIntensity
    const asciiOpacity = !isV2 ? DEFAULT_KORE_VISUAL.asciiOpacity : migrateOpacity(parsed.asciiOpacity)
    const merged: KoreVisualConfig = {
      ...DEFAULT_KORE_VISUAL,
      ...parsed,
      asciiScene: migrateScene(parsed.asciiScene),
      asciiOpacity,
      asciiIntensity,
      mascot,
      mascotSecondary,
      customTheme: { ...DEFAULT_KORE_CUSTOM_THEME, ...(parsed.customTheme ?? {}) },
      visualSchemaVersion: 2,
    }
    if (!isV2 || migratePair) {
      try {
        localStorage.setItem(VISUAL_STORAGE_KEY, JSON.stringify(merged))
        localStorage.setItem("kore.pet.default.v3", "1")
      } catch {
        // Ignore storage errors
      }
    }
    return merged
  } catch {
    return { ...DEFAULT_KORE_VISUAL, customTheme: { ...DEFAULT_KORE_CUSTOM_THEME } }
  }
}

const [visualConfig, setVisualConfigSignal] = createSignal<KoreVisualConfig>(loadVisualConfig())

export function useKoreVisual() {
  return visualConfig
}

export function updateKoreVisual(patch: Partial<KoreVisualConfig>): KoreVisualConfig {
  const next = { ...visualConfig(), ...patch }
  setVisualConfigSignal(next)
  try {
    localStorage.setItem(VISUAL_STORAGE_KEY, JSON.stringify(next))
    localStorage.setItem("kore.pet.default.v3", "1")
  } catch {
    // Ignore storage quota errors
  }
  return next
}

export function updateKoreCustomTheme(patch: Partial<KoreCustomTheme>): KoreVisualConfig {
  return updateKoreVisual({ customTheme: { ...visualConfig().customTheme, ...patch } })
}

let cachedToken = ""

export async function getKoreToken(forceRefresh = false): Promise<string> {
  if (cachedToken && !forceRefresh) return cachedToken
  const bridge = getBridge()
  if (bridge?.getToken) {
    try {
      const tok = await bridge.getToken()
      if (tok) {
        cachedToken = tok
        return tok
      }
    } catch {
      // Fallback below
    }
  }
  if (typeof window !== "undefined" && window.__KORE_TOKEN__) {
    cachedToken = window.__KORE_TOKEN__
    return cachedToken
  }
  return cachedToken
}

export async function ensureKoreDaemon(): Promise<{ ok: boolean; started: boolean; error?: string }> {
  const bridge = getBridge()
  if (bridge?.ensureDaemon) {
    const res = await bridge.ensureDaemon()
    if (res.token) cachedToken = res.token
    return res
  }
  // Direct HTTP probe when running in browser dev preview without Electron preload
  try {
    const res = await fetch(`${KORE_DAEMON_BASE}/api/status`)
    if (res.ok) return { ok: true, started: false }
  } catch {
    // Not reachable
  }
  return {
    ok: false,
    started: false,
    error: "Serviço local Kore (127.0.0.1:41990) não respondeu. Abra o app pelo Kore Dev.exe.",
  }
}

export async function koreApi<T = Record<string, unknown>>(
  path: string,
  options?: { method?: "GET" | "POST"; body?: unknown },
): Promise<T> {
  const method = options?.method ?? "GET"
  const bodyStr = options?.body !== undefined ? JSON.stringify(options.body) : undefined

  // Prefer Electron main-process IPC proxy (zero CORS, auto-starts daemon, always fresh token)
  const bridge = getBridge()
  if (bridge?.request) {
    const res = await bridge.request({ path, method, body: bodyStr })
    let data: Record<string, unknown> = {}
    try {
      data = res.text ? (JSON.parse(res.text) as Record<string, unknown>) : {}
    } catch {
      data = { ok: res.ok, raw: res.text }
    }
    if (!res.ok) {
      const msg =
        (typeof data.error === "string" && data.error.trim()) ||
        (typeof data.message === "string" && data.message.trim()) ||
        `HTTP ${res.status}`
      throw new Error(msg)
    }
    return data as T
  }

  // Fallback direct HTTP fetch (with 403 token retry)
  const doFetch = async (forceTok = false) => {
    const headers: Record<string, string> = {}
    const tok = await getKoreToken(forceTok)
    if (tok) headers["X-Kore-Token"] = tok
    if (bodyStr !== undefined) headers["Content-Type"] = "application/json"
    return fetch(`${KORE_DAEMON_BASE}${path}`, { method, headers, body: bodyStr })
  }

  let res = await doFetch(false)
  if (res.status === 403) {
    res = await doFetch(true)
  }
  const text = await res.text()
  let data: Record<string, unknown> = {}
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {}
  } catch {
    data = { ok: res.ok, raw: text }
  }
  if (!res.ok) {
    const msg =
      (typeof data.error === "string" && data.error.trim()) ||
      (typeof data.message === "string" && data.message.trim()) ||
      `HTTP ${res.status}`
    throw new Error(msg)
  }
  return data as T
}

export function emitKoreToast(message: string, durationMs = 5000): void {
  if (typeof window === "undefined") return
  window.dispatchEvent(new CustomEvent("kore:toast", { detail: { message, durationMs } }))
}

export interface KoreStatusResponse {
  ok: boolean
  version: string
  settings?: {
    start_with_windows?: boolean
    kore_wordmark?: boolean
    registry_url?: string
  }
}

export interface KoreUsageTotals {
  input: number
  output: number
  reasoning: number
  cache_read: number
  cache_write: number
  total: number
  messages: number
  sessions: number
  books: number
  cache_hit_pct: number
  avg_tps: number
  avg_ttft_ms: number
  today_tokens: number
  week_tokens: number
}

export interface KoreUsageStreak {
  current: number
  best: number
  active_days: number
}

export interface KoreUsageHeatCell {
  date: string
  tokens: number
  messages: number
  level: number
}

export interface KoreUsageModel {
  id: string
  provider: string
  input: number
  output: number
  reasoning: number
  cache_read: number
  total: number
  messages: number
  pct: number
  avg_tps: number
  cache_hit_pct: number
}

/** `/usage/stats` payload. Older daemons answered with the flat fields only; both are accepted. */
export interface KoreUsageStats {
  ok?: boolean
  available?: boolean
  note?: string
  totals?: Partial<KoreUsageTotals>
  streak?: Partial<KoreUsageStreak>
  heatmap?: KoreUsageHeatCell[]
  models?: KoreUsageModel[]
  // Legacy flat shape
  total_tokens?: number
  input_tokens?: number
  output_tokens?: number
  streak_days?: number
  sessions?: number
}

export interface KoreUsageView {
  available: boolean
  note: string
  totals: KoreUsageTotals
  streak: KoreUsageStreak
  heatmap: KoreUsageHeatCell[]
  models: KoreUsageModel[]
}

const EMPTY_USAGE: KoreUsageTotals = {
  input: 0,
  output: 0,
  reasoning: 0,
  cache_read: 0,
  cache_write: 0,
  total: 0,
  messages: 0,
  sessions: 0,
  books: 0,
  cache_hit_pct: 0,
  avg_tps: 0,
  avg_ttft_ms: 0,
  today_tokens: 0,
  week_tokens: 0,
}

/** Flattens either payload shape into one view the panel can render without null checks. */
export function readKoreUsage(stats: KoreUsageStats | null | undefined): KoreUsageView {
  const totals: KoreUsageTotals = {
    ...EMPTY_USAGE,
    ...(stats?.totals ?? {}),
    total: stats?.totals?.total ?? stats?.total_tokens ?? 0,
    input: stats?.totals?.input ?? stats?.input_tokens ?? 0,
    output: stats?.totals?.output ?? stats?.output_tokens ?? 0,
    sessions: stats?.totals?.sessions ?? stats?.sessions ?? 0,
  }
  return {
    available: stats?.available ?? Boolean(stats?.ok ?? true),
    note: stats?.note ?? "",
    totals,
    streak: {
      current: stats?.streak?.current ?? stats?.streak_days ?? 0,
      best: stats?.streak?.best ?? 0,
      active_days: stats?.streak?.active_days ?? 0,
    },
    heatmap: stats?.heatmap ?? [],
    models: stats?.models ?? [],
  }
}

export function formatKoreTokens(value: number): string {
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)}B`
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`
  return String(Math.round(value))
}

export interface KorePluginItem {
  id: string
  name: string
  version: string
  author?: string
  description?: string
  category?: string
  repo?: string
  branch?: string
  installed?: boolean
  enabled?: boolean
  permissions?: string[]
}

export interface KorePluginCatalog {
  ok: boolean
  online?: boolean
  plugins: KorePluginItem[]
}
