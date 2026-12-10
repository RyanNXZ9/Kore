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
export type KoreRelayHandoff = "none" | "antigravity"

export interface KoreRelayConfig {
  enabled: boolean
  port: number
  maxAttempts: number
  rotateTimeoutMs: number
  handoff: KoreRelayHandoff
  windowTitle: string
  dryRun: boolean
}

export const DEFAULT_KORE_RELAY: KoreRelayConfig = {
  enabled: false,
  port: 47821,
  maxAttempts: 6,
  rotateTimeoutMs: 90_000,
  handoff: "antigravity",
  windowTitle: "antigravity",
  dryRun: false,
}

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
  autoDismissFreeLimit: boolean
  autoRotateOnLimit: boolean
  customTheme: KoreCustomTheme
  relay: KoreRelayConfig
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
  mascot: "cat",
  mascotSecondary: "dragon",
  mascotScale: 1,
  mascotPosition: "bottom-right",
  mascotGlow: true,
  wallpaperDataUrl: "",
  wallpaperOpacity: 0.3,
  wallpaperBlur: 4,
  wallpaperDim: 0.45,
  wallpaperFit: "cover",
  autoDismissFreeLimit: true,
  autoRotateOnLimit: true,
  customTheme: { ...DEFAULT_KORE_CUSTOM_THEME },
  relay: { ...DEFAULT_KORE_RELAY },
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

export interface KoreBridge {
  getToken: () => Promise<string>
  ensureDaemon: () => Promise<{ ok: boolean; started: boolean; token?: string; error?: string }>
  request?: (input: { path: string; method?: string; body?: string }) => Promise<{
    ok: boolean
    status: number
    text: string
  }>
  relayToken?: () => Promise<string>
  relayStart?: (opts?: Partial<KoreRelayConfig>) => Promise<{
    ok: boolean
    pid?: number
    port?: number
    alreadyRunning?: boolean
    error?: string
    detail?: string
  }>
  relayStop?: (port?: number) => Promise<{ ok: boolean }>
  relayRestart?: (opts?: Partial<KoreRelayConfig>) => Promise<{
    ok: boolean
    pid?: number
    port?: number
    error?: string
    detail?: string
  }>
  relayStatus?: (port?: number) => Promise<Record<string, unknown>>
  relayLimit?: (input: { port?: number; id?: string; reason: string; prompt?: string }) => Promise<{
    ok: boolean
    status: number
    text: string
  }>
  relayTestHandoff?: (input?: {
    port?: number
    reason?: string
    prompt?: string
    windowTitle?: string
    handoff?: string
  }) => Promise<{
    ok: boolean
    text: string
    windowTitle: string
    handoff: string
    offlinePreview?: boolean
  }>
  jbStatus?: () => Promise<{ enabled: boolean; text: string; path: string; hasDefault: boolean }>
  jbSet?: (input: { enabled: boolean; text?: string }) => Promise<{ enabled: boolean; text: string; path: string; hasDefault: boolean }>
  jbReset?: () => Promise<{ enabled: boolean; text: string; path: string; hasDefault: boolean }>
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

function migrateRelay(raw: unknown): KoreRelayConfig {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_KORE_RELAY }
  const r = raw as Partial<KoreRelayConfig>
  return {
    enabled: typeof r.enabled === "boolean" ? r.enabled : false,
    port: typeof r.port === "number" && r.port >= 1024 && r.port <= 65535 ? Math.floor(r.port) : DEFAULT_KORE_RELAY.port,
    maxAttempts:
      typeof r.maxAttempts === "number" && r.maxAttempts >= 1 && r.maxAttempts <= 20
        ? Math.floor(r.maxAttempts)
        : DEFAULT_KORE_RELAY.maxAttempts,
    rotateTimeoutMs:
      typeof r.rotateTimeoutMs === "number" && r.rotateTimeoutMs >= 5000 && r.rotateTimeoutMs <= 300_000
        ? Math.floor(r.rotateTimeoutMs)
        : DEFAULT_KORE_RELAY.rotateTimeoutMs,
    handoff: r.handoff === "none" ? "none" : "antigravity",
    windowTitle: typeof r.windowTitle === "string" && r.windowTitle.trim() ? r.windowTitle : DEFAULT_KORE_RELAY.windowTitle,
    dryRun: typeof r.dryRun === "boolean" ? r.dryRun : false,
  }
}

function loadVisualConfig(): KoreVisualConfig {
  try {
    const raw = localStorage.getItem(VISUAL_STORAGE_KEY)
    if (!raw) {
      return {
        ...DEFAULT_KORE_VISUAL,
        customTheme: { ...DEFAULT_KORE_CUSTOM_THEME },
        relay: { ...DEFAULT_KORE_RELAY },
      }
    }
    const parsed = JSON.parse(raw) as Partial<KoreVisualConfig> & { asciiScene?: unknown; mascot?: unknown }
    const isV2 = parsed.visualSchemaVersion === 2
    const rawPrimary = migrateMascot(parsed.mascot)
    const rawSecondary = migrateMascot(parsed.mascotSecondary ?? "none")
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
      relay: migrateRelay(parsed.relay),
      customTheme: { ...DEFAULT_KORE_CUSTOM_THEME, ...(parsed.customTheme ?? {}) },
      visualSchemaVersion: 2,
    }
    if (!isV2) {
      try {
        localStorage.setItem(VISUAL_STORAGE_KEY, JSON.stringify(merged))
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

const seenAutoRotateWalls = new Map<string, number>()
let autoRotateInFlight = false
let lastAutoRotateAt = 0

export function emitKoreToast(message: string, durationMs = 5000): void {
  if (typeof window === "undefined") return
  window.dispatchEvent(new CustomEvent("kore:toast", { detail: { message, durationMs } }))
}

export function triggerKoreAutoRotate(
  reason = "limit",
  opts?: { sessionId?: string; wallAt?: number },
): void {
  if (!visualConfig().autoRotateOnLimit) return
  const now = Date.now()
  const sid = opts?.sessionId?.trim() || "global"
  // Suppress redundant DOM fallback triggers right after an explicit session.step.failed rotation
  if (sid === "global" && now - lastAutoRotateAt < 15_000) return
  const wallKey = opts?.wallAt ? `${sid}:${opts.wallAt}` : `${sid}:${Math.floor(now / 12_000)}`
  if (seenAutoRotateWalls.has(wallKey)) return
  if (autoRotateInFlight) return
  seenAutoRotateWalls.set(wallKey, now)
  if (seenAutoRotateWalls.size > 100) {
    const oldest = seenAutoRotateWalls.keys().next().value
    if (oldest) seenAutoRotateWalls.delete(oldest)
  }

  autoRotateInFlight = true
  lastAutoRotateAt = now
  emitKoreToast(`Kore: limite detectado (${reason}) — trocando IP…`, 9000)
  void koreApi<{ ok: boolean; ip?: string; verified_by?: string; message?: string; error?: string }>("/api/rotate", {
    method: "POST",
    body: { reason, session_id: sid === "global" ? "" : sid },
  })
    .then((res) => {
      if (res.ok) {
        const via = res.verified_by ? ` (${res.verified_by})` : ""
        emitKoreToast(
          res.ip ? `Kore: nova rota confirmada — ${res.ip}${via}` : res.message || "Kore: nova rota confirmada.",
          6500,
        )
      } else {
        const err = res.error || res.message || "rota esgotada"
        emitKoreToast(`Kore: rota esgotada — ${err}`, 8000)
      }
    })
    .catch((err) => {
      const msg = err instanceof Error ? err.message : String(err)
      emitKoreToast(`Kore: falha ao trocar IP — ${msg}`, 7000)
    })
    .finally(() => {
      autoRotateInFlight = false
    })
}

export interface KoreStatusResponse {
  ok: boolean
  version: string
  network: {
    ok: boolean
    mode: string
    warp_scope: string
    custom_proxy: string
    custom_type: string
    public_ip: string
    verified_ip?: string
    verified_by?: string
    rotating: boolean
    healing: boolean
    tor_downloading: boolean
    phase: string
    hops: number
    day_hops?: number
    failed_hops: number
    backoff_until?: number
    last_message: string
    last_error?: string
    last_wall_at?: number
    last_rotate_ok?: boolean | null
    pending_chats?: number
    proxy_running: boolean
    proxy_port: number
    proxy_owner?: { pid: number; name: string; exe?: string; cmdline: string } | null
    proxy_foreign_owner?: { pid: number; name: string; exe?: string; cmdline: string } | null
    keeper_running: boolean
    keeper_port_owner?: { pid: number; name: string; exe?: string; cmdline: string } | null
    guard_running: boolean
    warp_installed: boolean
    warp_connected: boolean
    tor_installed: boolean
    tor_running: boolean
    auto_resume: boolean
    chat_handoff: boolean
    auto_tor: boolean
  }
  gateway: {
    ok: boolean
    running: boolean
    host: string
    port: number
    base_url: string
    impersonate_available?: boolean
    requests: number
    failovers: number
    rotations: number
    errors: number
    models_count: number
    error?: string
  }
  settings: {
    auto_dismiss_modal: boolean
    start_with_windows: boolean
    kore_wordmark: boolean
    registry_url: string
    gateway_enabled: boolean
    gateway_tls_impersonate?: boolean
    gateway_context_sanitize?: boolean
    gateway_keyless_fallback?: boolean
    gateway_persona?: string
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
