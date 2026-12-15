import { randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { graphRoot } from "./kore-store.js"

function personalRoot(baseDir?: string): string {
  return join(baseDir ?? graphRoot(), "dot-personal")
}

async function atomicWriteJson(file: string, data: unknown): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.${randomUUID().slice(0, 8)}.tmp`
  try {
    await writeFile(tmp, JSON.stringify(data, null, 2) + "\n", "utf8")
    await rename(tmp, file)
  } finally {
    await rm(tmp, { force: true }).catch(() => {})
  }
}

async function readJsonSafe<T>(file: string, fallback: T): Promise<T> {
  try {
    if (!existsSync(file)) return fallback
    return JSON.parse(await readFile(file, "utf8")) as T
  } catch {
    return fallback
  }
}

// ---------------------------------------------------------------------------
// 1. Personalidade Adaptativa
// ---------------------------------------------------------------------------

export type TonePreference = "casual" | "equilibrado" | "direto"
export type DepthPreference = "curto" | "medio" | "detalhado"
export type ExplanationStyle = "exemplos" | "passo-a-passo" | "direto-ao-ponto"

export interface DotPersonalityProfile {
  autoLearn: boolean
  tone: TonePreference
  depth: DepthPreference
  explanation: ExplanationStyle
  prefersLists: boolean
  customNotes: string
  samplesAnalyzed: number
  learnedTraits: string[]
  updatedAt: string
}

export const DEFAULT_PERSONALITY: DotPersonalityProfile = {
  autoLearn: true,
  tone: "equilibrado",
  depth: "medio",
  explanation: "direto-ao-ponto",
  prefersLists: true,
  customNotes: "",
  samplesAnalyzed: 0,
  learnedTraits: [],
  updatedAt: new Date(0).toISOString(),
}

export async function loadPersonality(baseDir?: string): Promise<DotPersonalityProfile> {
  const file = join(personalRoot(baseDir), "personality.json")
  const raw = await readJsonSafe<Partial<DotPersonalityProfile>>(file, {})
  return {
    ...DEFAULT_PERSONALITY,
    ...raw,
    learnedTraits: Array.isArray(raw.learnedTraits) ? raw.learnedTraits.slice(0, 12) : [],
  }
}

export async function savePersonality(
  patch: Partial<DotPersonalityProfile>,
  baseDir?: string,
): Promise<DotPersonalityProfile> {
  const current = await loadPersonality(baseDir)
  const next: DotPersonalityProfile = {
    ...current,
    ...patch,
    updatedAt: new Date().toISOString(),
  }
  await atomicWriteJson(join(personalRoot(baseDir), "personality.json"), next)
  return next
}

export function learnFromUserMessage(
  current: DotPersonalityProfile,
  message: string,
): DotPersonalityProfile {
  if (!current.autoLearn) return current
  const text = message.trim()
  if (text.length < 6) return current
  const low = text.toLowerCase()

  let { tone, depth, explanation, prefersLists } = current
  const traits = new Set(current.learnedTraits)

  // Explicit user feedback on response length/depth
  if (/\b(resum[ao]|curto|direto|sem enrola|objetiv[oa]|em uma frase|rapido|rápido|tl;?dr)\b/.test(low)) {
    depth = "curto"
    explanation = "direto-ao-ponto"
    traits.add("Prefere respostas curtas e diretas")
  } else if (/\b(detalh\w+|explic[ae] bem|aprofund\w+|completo|por que|como funciona por baixo)\b/.test(low)) {
    depth = "detalhado"
    traits.add("Gosta de explicações completas quando pede detalhes")
  }

  // Explanation style cues
  if (/\b(passo a passo|etapa por etapa|me guia|tutorial)\b/.test(low)) {
    explanation = "passo-a-passo"
    traits.add("Aprende melhor com guia passo a passo")
  } else if (/\b(exemplo|na pratica|na prática|analogia|mostra um caso)\b/.test(low)) {
    explanation = "exemplos"
    traits.add("Prefere exemplos práticos")
  }

  // Formatting cues
  if (/\b(lista|topicos|tópicos|bullet|itens)\b/.test(low)) {
    prefersLists = true
    traits.add("Prefere organização em tópicos")
  } else if (/\b(sem lista|texto corrido|prosa)\b/.test(low)) {
    prefersLists = false
    traits.add("Prefere texto corrido sem listas")
  }

  // Tone cues (informal slang vs formal)
  if (/\b(mano|cara|sla|bgl|vc|tbm|pq|blz|valeu|show|massa)\b/.test(low)) {
    tone = "casual"
    traits.add("Conversa em tom informal e próximo")
  } else if (/\b(prezado|cordialmente|solicito|conforme|portanto)\b/.test(low)) {
    tone = "direto"
  }

  return {
    ...current,
    tone,
    depth,
    explanation,
    prefersLists,
    samplesAnalyzed: current.samplesAnalyzed + 1,
    learnedTraits: [...traits].slice(-10),
    updatedAt: new Date().toISOString(),
  }
}

export function formatPersonalityPrompt(p: DotPersonalityProfile): string {
  const toneDesc =
    p.tone === "casual"
      ? "informal, leve e próximo"
      : p.tone === "direto"
        ? "direto, sóbrio e objetivo"
        : "natural, claro e amigável"
  const depthDesc =
    p.depth === "curto"
      ? "respostas curtas e enxutas"
      : p.depth === "detalhado"
        ? "explicações completas e bem contextualizadas"
        : "tamanho equilibrado, sem enrolação"
  const expDesc =
    p.explanation === "exemplos"
      ? "use exemplos práticos do dia a dia"
      : p.explanation === "passo-a-passo"
        ? "explique em etapas numeradas fáceis de seguir"
        : "vá direto ao ponto principal primeiro"

  const lines = [
    "<dot_personality>",
    `Tom preferido: ${toneDesc}.`,
    `Tamanho: ${depthDesc}.`,
    `Jeito de explicar: ${expDesc} (${p.prefersLists ? "pode usar tópicos curtos" : "prefira frases corridas sem listas longas"}).`,
  ]
  if (p.learnedTraits.length > 0) {
    lines.push(`Hábitos observados: ${p.learnedTraits.join("; ")}.`)
  }
  if (p.customNotes.trim()) {
    lines.push(`Preferência extra do usuário: ${p.customNotes.trim()}`)
  }
  lines.push("</dot_personality>")
  return lines.join("\n")
}

// ---------------------------------------------------------------------------
// 2. Memória Visual (Opt-in · "mediante ativação")
// ---------------------------------------------------------------------------

export interface VisualMemoryConfig {
  enabled: boolean
  intervalSec: number
  maxEntries: number
}

export interface VisualMemoryEntry {
  id: string
  capturedAt: string
  appName: string
  windowTitle: string
  summary: string
  tags: string[]
  thumbnailDataUrl?: string
}

export interface VisualMemoryState {
  config: VisualMemoryConfig
  entries: VisualMemoryEntry[]
}

const SENSITIVE_WINDOW_RE =
  /\b(1password|bitwarden|keepass|lastpass|authenticator|senha|password|login|banco|nubank|itau|itaú|bradesco|santander|inter|pix|incognito|inprivate|anonima|anônima|private browsing|metamask|ledger)\b/i

export function isSensitiveWindow(appName: string, windowTitle: string): boolean {
  return SENSITIVE_WINDOW_RE.test(`${appName} ${windowTitle}`)
}

export async function loadVisualMemory(baseDir?: string): Promise<VisualMemoryState> {
  const file = join(personalRoot(baseDir), "visual-memory.json")
  const fallback: VisualMemoryState = {
    config: { enabled: false, intervalSec: 45, maxEntries: 60 },
    entries: [],
  }
  const raw = await readJsonSafe<Partial<VisualMemoryState>>(file, fallback)
  return {
    config: {
      enabled: Boolean(raw.config?.enabled), // Always false until explicitly activated
      intervalSec: Math.max(15, Math.min(600, Number(raw.config?.intervalSec) || 45)),
      maxEntries: Math.max(10, Math.min(200, Number(raw.config?.maxEntries) || 60)),
    },
    entries: Array.isArray(raw.entries) ? raw.entries : [],
  }
}

export async function saveVisualMemoryConfig(
  patch: Partial<VisualMemoryConfig>,
  baseDir?: string,
): Promise<VisualMemoryState> {
  const state = await loadVisualMemory(baseDir)
  state.config = { ...state.config, ...patch }
  await atomicWriteJson(join(personalRoot(baseDir), "visual-memory.json"), state)
  return state
}

export async function recordVisualMemory(
  entry: Omit<VisualMemoryEntry, "id" | "capturedAt">,
  baseDir?: string,
  force = false,
): Promise<{ saved: boolean; reason?: string; state: VisualMemoryState }> {
  const state = await loadVisualMemory(baseDir)
  if (!state.config.enabled && !force) {
    return { saved: false, reason: "disabled", state }
  }
  if (isSensitiveWindow(entry.appName, entry.windowTitle)) {
    return { saved: false, reason: "sensitive_window", state }
  }
  const item: VisualMemoryEntry = {
    id: `vmem-${Date.now().toString(36)}-${randomUUID().slice(0, 5)}`,
    capturedAt: new Date().toISOString(),
    appName: entry.appName.trim() || "Tela",
    windowTitle: entry.windowTitle.trim() || "Área de trabalho",
    summary: entry.summary.trim(),
    tags: entry.tags.map((t) => t.trim().toLowerCase()).filter(Boolean).slice(0, 12),
    thumbnailDataUrl: entry.thumbnailDataUrl,
  }
  state.entries = [item, ...state.entries].slice(0, state.config.maxEntries)
  await atomicWriteJson(join(personalRoot(baseDir), "visual-memory.json"), state)
  return { saved: true, state }
}

export async function deleteVisualMemory(id?: string, baseDir?: string): Promise<VisualMemoryState> {
  const state = await loadVisualMemory(baseDir)
  state.entries = id ? state.entries.filter((e) => e.id !== id) : []
  await atomicWriteJson(join(personalRoot(baseDir), "visual-memory.json"), state)
  return state
}

export function searchVisualMemory(entries: VisualMemoryEntry[], query: string, limit = 8): VisualMemoryEntry[] {
  const q = query.trim().toLowerCase()
  if (!q) return entries.slice(0, limit)
  const terms = q.split(/\s+/).filter((t) => t.length >= 2)
  return entries
    .map((entry) => {
      const hay = `${entry.appName} ${entry.windowTitle} ${entry.summary} ${entry.tags.join(" ")}`.toLowerCase()
      let score = hay.includes(q) ? 5 : 0
      for (const term of terms) {
        if (hay.includes(term)) score += 2
      }
      return { entry, score }
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.entry)
}

// ---------------------------------------------------------------------------
// 3. Rotinas Inteligentes (Habit Learning + Automation Suggestions)
// ---------------------------------------------------------------------------

export interface HabitObservation {
  key: string
  kind: "app" | "topic"
  target: string
  hourBucket: number
  count: number
  lastSeenAt: string
}

export interface RoutineSuggestion {
  id: string
  title: string
  reason: string
  kind: "schedule" | "app_trigger"
  payload: {
    name: string
    time?: string
    processName?: string
    action: string
  }
  accepted?: boolean
  dismissed?: boolean
}

export interface RoutinesState {
  enabled: boolean
  observations: HabitObservation[]
  suggestions: RoutineSuggestion[]
}

export async function loadRoutines(baseDir?: string): Promise<RoutinesState> {
  const file = join(personalRoot(baseDir), "routines.json")
  const raw = await readJsonSafe<Partial<RoutinesState>>(file, {})
  return {
    enabled: raw.enabled !== false,
    observations: Array.isArray(raw.observations) ? raw.observations : [],
    suggestions: Array.isArray(raw.suggestions) ? raw.suggestions : [],
  }
}

export async function saveRoutines(state: RoutinesState, baseDir?: string): Promise<RoutinesState> {
  await atomicWriteJson(join(personalRoot(baseDir), "routines.json"), state)
  return state
}

export function observeActivity(
  state: RoutinesState,
  input: { kind: "app" | "topic"; target: string; date?: Date },
): RoutinesState {
  if (!state.enabled) return state
  const cleanTarget = input.target.trim()
  if (!cleanTarget || /^(explorer|searchhost|shellexperiencehost|idle|dwm)$/i.test(cleanTarget)) {
    return state
  }
  const now = input.date ?? new Date()
  const hourBucket = now.getHours()
  const key = `${input.kind}:${cleanTarget.toLowerCase()}@${hourBucket}`
  const observations = [...state.observations]
  const existing = observations.find((o) => o.key === key)
  if (existing) {
    existing.count += 1
    existing.lastSeenAt = now.toISOString()
  } else {
    observations.push({
      key,
      kind: input.kind,
      target: cleanTarget,
      hourBucket,
      count: 1,
      lastSeenAt: now.toISOString(),
    })
  }

  const suggestions = [...state.suggestions]
  const obs = observations.find((o) => o.key === key)!
  // Suggest automation once a habit repeats >= 3 times around the same hour
  if (obs.count >= 3 && !suggestions.some((s) => s.id === `sug-${key}`)) {
    const hh = String(hourBucket).padStart(2, "0") + ":00"
    if (obs.kind === "app") {
      const isEditor = /^(code|cursor|devenv|idea64|pycharm64|webstorm64|zed)$/i.test(cleanTarget)
      suggestions.unshift({
        id: `sug-${key}`,
        title: isEditor
          ? `Modo foco ao abrir ${cleanTarget} (${hh})`
          : `Assistente pronto ao abrir ${cleanTarget}`,
        reason: `Você costuma usar ${cleanTarget} por volta das ${hh} (${obs.count}x registrado).`,
        kind: "app_trigger",
        payload: {
          name: `Rotina · ${cleanTarget}`,
          processName: cleanTarget,
          action: isEditor ? "pomodoro" : "notify_focus",
        },
      })
    } else {
      suggestions.unshift({
        id: `sug-${key}`,
        title: `Resumo diário de "${cleanTarget}" às ${hh}`,
        reason: `Você consulta "${cleanTarget}" com frequência perto das ${hh}.`,
        kind: "schedule",
        payload: {
          name: `Rotina · ${cleanTarget}`,
          time: hh,
          action: "sync_embed",
        },
      })
    }
  }

  return {
    ...state,
    observations: observations.slice(-120),
    suggestions: suggestions.slice(0, 20),
  }
}

// ---------------------------------------------------------------------------
// 4. Briefing Matinal
// ---------------------------------------------------------------------------

export interface MorningBriefingConfig {
  autoOnStartup: boolean
  lastShownDate: string
  includeNews: boolean
  includeEmails: boolean
}

export interface MorningBriefingData {
  dateLabel: string
  greeting: string
  assistantName: string
  weatherText: string
  agendaItems: Array<{ title: string; date: string }>
  unreadEmails: Array<{ from: string; subject: string }>
  pendingTasks: Array<{ text: string }>
  headlines: Array<{ title: string; link?: string }>
  summaryText: string
}

export async function loadBriefingConfig(baseDir?: string): Promise<MorningBriefingConfig> {
  const file = join(personalRoot(baseDir), "briefing.json")
  const raw = await readJsonSafe<Partial<MorningBriefingConfig>>(file, {})
  return {
    autoOnStartup: raw.autoOnStartup !== false,
    lastShownDate: typeof raw.lastShownDate === "string" ? raw.lastShownDate : "",
    includeNews: raw.includeNews !== false,
    includeEmails: raw.includeEmails !== false,
  }
}

export async function saveBriefingConfig(
  patch: Partial<MorningBriefingConfig>,
  baseDir?: string,
): Promise<MorningBriefingConfig> {
  const cur = await loadBriefingConfig(baseDir)
  const next = { ...cur, ...patch }
  await atomicWriteJson(join(personalRoot(baseDir), "briefing.json"), next)
  return next
}

export function composeMorningBriefing(input: {
  assistantName: string
  now?: Date
  weather?: { city?: string; tempC?: number; feelsLikeC?: number }
  agenda?: Array<{ title: string; date: string }>
  emails?: Array<{ from: string; subject: string }>
  tasks?: Array<{ text: string; done?: boolean }>
  news?: Array<{ title: string; link?: string }>
}): MorningBriefingData {
  const now = input.now ?? new Date()
  const hour = now.getHours()
  const greeting = hour < 12 ? "Bom dia" : hour < 18 ? "Boa tarde" : "Boa noite"
  const dateLabel = now.toLocaleDateString("pt-BR", {
    weekday: "long",
    day: "numeric",
    month: "long",
  })

  const weatherText =
    input.weather?.tempC !== undefined
      ? `${Math.round(input.weather.tempC)}°C em ${input.weather.city || "sua cidade"}`
      : "Clima não configurado"

  const agendaItems = (input.agenda ?? []).slice(0, 5)
  const unreadEmails = (input.emails ?? []).slice(0, 4)
  const pendingTasks = (input.tasks ?? []).filter((t) => !t.done).slice(0, 6)
  const headlines = (input.news ?? []).slice(0, 4)

  const spokenParts = [`${greeting}! Aqui é ${input.assistantName} com o seu resumo de hoje, ${dateLabel}.`]
  if (input.weather?.tempC !== undefined) {
    spokenParts.push(`Agora faz ${weatherText}.`)
  }
  if (agendaItems.length > 0) {
    spokenParts.push(
      `Você tem ${agendaItems.length} compromisso${agendaItems.length > 1 ? "s" : ""}: ${agendaItems.map((a) => a.title).join(", ")}.`,
    )
  } else {
    spokenParts.push("Sua agenda está livre por enquanto.")
  }
  if (pendingTasks.length > 0) {
    spokenParts.push(
      `Há ${pendingTasks.length} pendência${pendingTasks.length > 1 ? "s" : ""} aberta${pendingTasks.length > 1 ? "s" : ""}: ${pendingTasks
        .slice(0, 3)
        .map((t) => t.text)
        .join(", ")}.`,
    )
  }
  if (unreadEmails.length > 0) {
    spokenParts.push(`Chegaram ${unreadEmails.length} mensagens recentes, incluindo "${unreadEmails[0]!.subject}".`)
  }
  if (headlines.length > 0) {
    spokenParts.push(`Nas notícias: ${headlines[0]!.title}.`)
  }

  return {
    dateLabel,
    greeting,
    assistantName: input.assistantName,
    weatherText,
    agendaItems,
    unreadEmails,
    pendingTasks,
    headlines,
    summaryText: spokenParts.join(" "),
  }
}
