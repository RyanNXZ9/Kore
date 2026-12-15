import { randomUUID } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { basename, dirname, extname, join } from "node:path"
import { agenda } from "./dots.js"
import { ingestLocalEmail, type KoreEmailMessage } from "./kore-connectors.js"
import { graphRoot } from "./kore-store.js"

export type KoreRuleTrigger = "email_received" | "folder_file" | "schedule" | "manual"
export type KoreRuleAction = "summarize_and_notify" | "rename_file" | "classify_file" | "dot_task" | "run_macro"

export interface KoreAutomationRule {
  id: string
  name: string
  enabled: boolean
  trigger: KoreRuleTrigger
  condition: {
    field: "from" | "subject" | "body" | "filename" | "any"
    contains: string
  }
  action: KoreRuleAction
  actionParams?: Record<string, string>
  createdAt: string
  lastRunAt?: string
  runCount: number
}

export interface KoreMacroStep {
  id: string
  type: "prompt" | "tool" | "connector" | "file_op" | "notify"
  label: string
  payload: string
}

export interface KoreMacro {
  id: string
  name: string
  description: string
  steps: KoreMacroStep[]
  createdAt: string
  lastRunAt?: string
  runCount: number
}

export type WatchedFolderMode = "summarize" | "rename" | "classify" | "invoice"

export interface KoreSchedule {
  id: string
  name: string
  enabled: boolean
  frequency: "daily" | "weekly" | "interval"
  /** Formato HH:MM (ex: "08:00") */
  time: string
  /** 0 = Domingo .. 6 = Sábado (usado em weekly) */
  weekday?: number
  intervalMinutes?: number
  targetType: "macro" | "sync_embed" | "dot_reminder"
  targetId?: string
  payload?: string
  createdAt: string
  lastRunKey?: string
  lastRunAt?: string
  runCount: number
}

export interface KoreAppTrigger {
  id: string
  name: string
  enabled: boolean
  /** Nome do processo/janela (ex: "Code", "chrome", "Spotify") */
  processName: string
  action: "pomodoro" | "pause_notifications" | "run_macro" | "notify"
  payload?: string
  createdAt: string
  lastTriggeredAt?: string
  runCount: number
}

export interface KoreWatchedFolder {
  id: string
  path: string
  enabled: boolean
  mode: WatchedFolderMode
  createdAt: string
  processedCount: number
  lastEvent?: string
}

export type KoreTaskStatus = "queued" | "running" | "waiting_approval" | "done" | "failed" | "cancelled"

export interface KoreBackgroundTask {
  id: string
  title: string
  source: string
  status: KoreTaskStatus
  progress: number
  detail: string
  createdAt: string
  updatedAt: string
  finishedAt?: string
  result?: string
  error?: string
}

export interface KoreApprovalStep {
  id: string
  title: string
  action: string
  detail: string
  status: "pending" | "approved" | "rejected" | "executed"
  decidedAt?: string
  output?: string
}

export interface KoreApprovalHistoryEntry {
  at: string
  stepId: string
  stepTitle: string
  decision: "approved" | "rejected" | "executed"
  note: string
}

export interface KoreApprovalPlan {
  id: string
  title: string
  description: string
  status: "pending" | "in_progress" | "completed" | "rejected"
  createdAt: string
  updatedAt: string
  steps: KoreApprovalStep[]
  history: KoreApprovalHistoryEntry[]
}

export interface KoreAutomationState {
  rules: KoreAutomationRule[]
  macros: KoreMacro[]
  watchedFolders: KoreWatchedFolder[]
  schedules: KoreSchedule[]
  appTriggers: KoreAppTrigger[]
  queue: KoreBackgroundTask[]
  approvals: KoreApprovalPlan[]
  executionLog: Array<{ id: string; at: string; kind: string; summary: string }>
}

function defaultState(): KoreAutomationState {
  const now = new Date().toISOString()
  return {
    rules: [
      {
        id: "rule-bank-email",
        name: "E-mail do banco → resumir e avisar",
        enabled: true,
        trigger: "email_received",
        condition: { field: "any", contains: "banco" },
        action: "summarize_and_notify",
        createdAt: now,
        runCount: 0,
      },
    ],
    macros: [],
    watchedFolders: [],
    schedules: [],
    appTriggers: [],
    queue: [],
    approvals: [],
    executionLog: [],
  }
}

function stateFile(dir = graphRoot()): string {
  return join(dir, "automation.json")
}

function atomicWrite(file: string, content: string): void {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${randomUUID()}`
  try {
    writeFileSync(tmp, content, { flag: "wx", mode: 0o600 })
    renameSync(tmp, file)
  } finally {
    rmSync(tmp, { force: true })
  }
}

export function loadAutomationState(dir = graphRoot()): KoreAutomationState {
  const file = stateFile(dir)
  if (!existsSync(file)) return defaultState()
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<KoreAutomationState>
    const base = defaultState()
    return {
      rules: Array.isArray(parsed.rules) ? parsed.rules : base.rules,
      macros: Array.isArray(parsed.macros) ? parsed.macros : [],
      watchedFolders: Array.isArray(parsed.watchedFolders) ? parsed.watchedFolders : [],
      schedules: Array.isArray(parsed.schedules) ? parsed.schedules : [],
      appTriggers: Array.isArray(parsed.appTriggers) ? parsed.appTriggers : [],
      queue: Array.isArray(parsed.queue) ? parsed.queue : [],
      approvals: Array.isArray(parsed.approvals) ? parsed.approvals : [],
      executionLog: Array.isArray(parsed.executionLog) ? parsed.executionLog : [],
    }
  } catch {
    return defaultState()
  }
}

export function saveAutomationState(state: KoreAutomationState, dir = graphRoot()): KoreAutomationState {
  const trimmed: KoreAutomationState = {
    ...state,
    queue: state.queue.slice(0, 100),
    executionLog: state.executionLog.slice(0, 150),
  }
  atomicWrite(stateFile(dir), JSON.stringify(trimmed, null, 2) + "\n")
  return trimmed
}

function appendLog(state: KoreAutomationState, kind: string, summary: string): void {
  state.executionLog.unshift({
    id: randomUUID(),
    at: new Date().toISOString(),
    kind,
    summary,
  })
}

export function upsertRule(
  input: Omit<KoreAutomationRule, "id" | "createdAt" | "runCount"> & { id?: string },
  dir = graphRoot(),
): KoreAutomationRule {
  const state = loadAutomationState(dir)
  const existing = input.id ? state.rules.find((r) => r.id === input.id) : undefined
  const rule: KoreAutomationRule = existing
    ? { ...existing, ...input, id: existing.id }
    : {
        id: "rule-" + randomUUID().slice(0, 8),
        name: input.name.trim(),
        enabled: input.enabled,
        trigger: input.trigger,
        condition: input.condition,
        action: input.action,
        actionParams: input.actionParams,
        createdAt: new Date().toISOString(),
        runCount: 0,
      }
  if (!existing) state.rules.unshift(rule)
  else {
    const idx = state.rules.findIndex((r) => r.id === existing.id)
    state.rules[idx] = rule
  }
  appendLog(state, "rule", `Regra salva: ${rule.name}`)
  saveAutomationState(state, dir)
  return rule
}

export function deleteRule(id: string, dir = graphRoot()): boolean {
  const state = loadAutomationState(dir)
  const before = state.rules.length
  state.rules = state.rules.filter((r) => r.id !== id)
  if (state.rules.length === before) return false
  saveAutomationState(state, dir)
  return true
}

export async function evaluateEmailRules(
  email: KoreEmailMessage,
  dir = graphRoot(),
): Promise<Array<{ ruleId: string; ruleName: string; summary: string }>> {
  const state = loadAutomationState(dir)
  const hits: Array<{ ruleId: string; ruleName: string; summary: string }> = []
  for (const rule of state.rules) {
    if (!rule.enabled || rule.trigger !== "email_received") continue
    const needle = rule.condition.contains.trim().toLowerCase()
    const hay =
      rule.condition.field === "from"
        ? email.from
        : rule.condition.field === "subject"
          ? email.subject
          : rule.condition.field === "body"
            ? email.body
            : `${email.from} ${email.subject} ${email.body}`
    if (needle && !hay.toLowerCase().includes(needle)) continue

    rule.runCount += 1
    rule.lastRunAt = new Date().toISOString()
    const summary = `Resumo [${email.from}] "${email.subject}": ${email.body.slice(0, 180)}`
    if (rule.action === "dot_task") {
      await agenda({ action: "add", kind: "task", text: `E-mail: ${email.subject} (${email.from})` }, dir).catch(
        () => {},
      )
    }
    appendLog(state, "rule_run", `${rule.name} → ${summary}`)
    hits.push({ ruleId: rule.id, ruleName: rule.name, summary })
  }
  if (hits.length > 0) saveAutomationState(state, dir)
  return hits
}

export async function simulateIncomingEmail(
  input: { from: string; subject: string; body: string },
  dir = graphRoot(),
) {
  const msg = ingestLocalEmail(input, dir)
  const triggered = await evaluateEmailRules(msg, dir)
  return { email: msg, triggered }
}

export function saveMacro(
  input: { id?: string; name: string; description: string; steps: Array<Omit<KoreMacroStep, "id"> & { id?: string }> },
  dir = graphRoot(),
): KoreMacro {
  const state = loadAutomationState(dir)
  const steps: KoreMacroStep[] = input.steps.map((s) => ({
    id: s.id || randomUUID().slice(0, 8),
    type: s.type,
    label: s.label.trim(),
    payload: s.payload.trim(),
  }))
  const existing = input.id ? state.macros.find((m) => m.id === input.id) : undefined
  const macro: KoreMacro = existing
    ? { ...existing, name: input.name.trim(), description: input.description.trim(), steps }
    : {
        id: "macro-" + randomUUID().slice(0, 8),
        name: input.name.trim(),
        description: input.description.trim(),
        steps,
        createdAt: new Date().toISOString(),
        runCount: 0,
      }
  if (!existing) state.macros.unshift(macro)
  else {
    const idx = state.macros.findIndex((m) => m.id === existing.id)
    state.macros[idx] = macro
  }
  appendLog(state, "macro", `Roteiro salvo: ${macro.name} (${steps.length} passos)`)
  saveAutomationState(state, dir)
  return macro
}

export function deleteMacro(id: string, dir = graphRoot()): boolean {
  const state = loadAutomationState(dir)
  const before = state.macros.length
  state.macros = state.macros.filter((m) => m.id !== id)
  if (state.macros.length === before) return false
  saveAutomationState(state, dir)
  return true
}

export function addWatchedFolder(
  input: { path: string; mode: WatchedFolderMode; enabled?: boolean },
  dir = graphRoot(),
): KoreWatchedFolder {
  const state = loadAutomationState(dir)
  const norm = input.path.trim()
  const existing = state.watchedFolders.find((f) => f.path.toLowerCase() === norm.toLowerCase())
  if (existing) {
    existing.mode = input.mode
    existing.enabled = input.enabled !== false
    saveAutomationState(state, dir)
    return existing
  }
  const folder: KoreWatchedFolder = {
    id: "watch-" + randomUUID().slice(0, 8),
    path: norm,
    mode: input.mode,
    enabled: input.enabled !== false,
    createdAt: new Date().toISOString(),
    processedCount: 0,
  }
  state.watchedFolders.unshift(folder)
  appendLog(state, "watch", `Pasta observada adicionada: ${folder.path} (${folder.mode})`)
  saveAutomationState(state, dir)
  return folder
}

export function removeWatchedFolder(id: string, dir = graphRoot()): boolean {
  const state = loadAutomationState(dir)
  const before = state.watchedFolders.length
  state.watchedFolders = state.watchedFolders.filter((f) => f.id !== id)
  if (state.watchedFolders.length === before) return false
  saveAutomationState(state, dir)
  return true
}

function classifyExtension(ext: string): string {
  const e = ext.toLowerCase()
  if ([".pdf", ".doc", ".docx", ".txt", ".md", ".rtf"].includes(e)) return "Documentos"
  if ([".csv", ".tsv", ".xls", ".xlsx", ".ods"].includes(e)) return "Planilhas"
  if ([".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"].includes(e)) return "Imagens"
  if ([".ts", ".tsx", ".js", ".py", ".rs", ".cpp", ".c", ".h", ".json", ".yaml", ".yml"].includes(e)) return "Codigo"
  if ([".mp3", ".wav", ".mp4", ".mkv", ".mov"].includes(e)) return "Midia"
  return "Outros"
}

export function processWatchedFile(
  folder: KoreWatchedFolder,
  filePath: string,
  dir = graphRoot(),
): { ok: boolean; action: string; summary: string; targetPath?: string } {
  if (!existsSync(filePath)) return { ok: false, action: folder.mode, summary: "Arquivo não encontrado." }
  const st = statSync(filePath)
  if (!st.isFile()) return { ok: false, action: folder.mode, summary: "Ignorado (não é arquivo)." }

  const name = basename(filePath)
  if (name.endsWith(".resumo.md") || name.startsWith(".")) {
    return { ok: false, action: folder.mode, summary: "Ignorado (arquivo auxiliar)." }
  }
  const ext = extname(name)
  const baseNoExt = name.slice(0, name.length - ext.length)
  const category = classifyExtension(ext)
  const datePrefix = new Date().toISOString().slice(0, 10)

  let summary = ""
  let targetPath = filePath

  if (folder.mode === "summarize") {
    const textExts = [".txt", ".md", ".csv", ".json", ".ts", ".js", ".py", ".log", ".html", ".xml"]
    let excerpt = `Arquivo binário (${category}, ${Math.round(st.size / 1024)} KB).`
    if (textExts.includes(ext.toLowerCase())) {
      const content = readFileSync(filePath, "utf8").slice(0, 4000)
      const lines = content
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
      excerpt = `Linhas: ${lines.length} · Prévia:\n${lines.slice(0, 8).join("\n")}`
    }
    targetPath = `${filePath}.resumo.md`
    const md = `# Resumo automático · ${name}\n\n- Data: ${new Date().toLocaleString("pt-BR")}\n- Categoria: ${category}\n- Tamanho: ${st.size} bytes\n\n## Conteúdo\n\n${excerpt}\n`
    writeFileSync(targetPath, md, "utf8")
    summary = `Resumo gerado: ${basename(targetPath)}`
  } else if (folder.mode === "rename") {
    const clean = baseNoExt
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .replace(/[^a-zA-Z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .toLowerCase()
    const newName = `${datePrefix}_${category.toLowerCase()}_${clean || "arquivo"}${ext}`
    targetPath = join(dirname(filePath), newName)
    if (targetPath !== filePath && !existsSync(targetPath)) {
      renameSync(filePath, targetPath)
      summary = `Renomeado para ${newName}`
    } else {
      summary = `Mantido nome atual (${name})`
    }
  } else if (folder.mode === "classify") {
    const destDir = join(folder.path, category)
    mkdirSync(destDir, { recursive: true })
    targetPath = join(destDir, name)
    if (existsSync(targetPath)) {
      targetPath = join(destDir, `${baseNoExt}_${Date.now()}${ext}`)
    }
    renameSync(filePath, targetPath)
    summary = `Classificado em ${category}/${basename(targetPath)}`
  } else if (folder.mode === "invoice") {
    const rawBuf = readFileSync(filePath)
    const textSample = rawBuf.toString("latin1").slice(0, 64_000)
    const extracted = extractInvoiceInfo(textSample, name)
    const eventText = extracted.amount
      ? `Fatura ${baseNoExt} · ${extracted.amount}`
      : `Fatura ${baseNoExt}`
    const dueDate = extracted.dueDate || datePrefix
    void agenda({ action: "add", kind: "event", text: eventText, date: dueDate }, dir).catch(() => {})
    summary = `Fatura lida → Agenda do Dot: "${eventText}" em ${dueDate}`
  }

  const state = loadAutomationState(dir)
  const targetFolder = state.watchedFolders.find((f) => f.id === folder.id)
  if (targetFolder) {
    targetFolder.processedCount += 1
    targetFolder.lastEvent = `${new Date().toLocaleTimeString("pt-BR")} · ${summary}`
  }
  appendLog(state, "watched_folder", `[${basename(folder.path)}] ${summary}`)
  saveAutomationState(state, dir)
  return { ok: true, action: folder.mode, summary, targetPath }
}

export function enqueueTask(
  input: { title: string; source?: string; detail?: string },
  dir = graphRoot(),
): KoreBackgroundTask {
  const state = loadAutomationState(dir)
  const now = new Date().toISOString()
  const task: KoreBackgroundTask = {
    id: "task-" + randomUUID().slice(0, 8),
    title: input.title.trim(),
    source: input.source || "kore",
    status: "queued",
    progress: 0,
    detail: input.detail || "Na fila",
    createdAt: now,
    updatedAt: now,
  }
  state.queue.unshift(task)
  saveAutomationState(state, dir)
  return task
}

export function updateTask(
  id: string,
  patch: Partial<Pick<KoreBackgroundTask, "status" | "progress" | "detail" | "result" | "error">>,
  dir = graphRoot(),
): KoreBackgroundTask | null {
  const state = loadAutomationState(dir)
  const task = state.queue.find((t) => t.id === id)
  if (!task) return null
  Object.assign(task, patch)
  task.updatedAt = new Date().toISOString()
  if (patch.status === "done" || patch.status === "failed" || patch.status === "cancelled") {
    task.finishedAt = task.updatedAt
    if (patch.status === "done") task.progress = 100
  }
  saveAutomationState(state, dir)
  return task
}

export function createApprovalPlan(
  input: {
    title: string
    description: string
    steps: Array<{ title: string; action: string; detail: string }>
  },
  dir = graphRoot(),
): KoreApprovalPlan {
  const state = loadAutomationState(dir)
  const now = new Date().toISOString()
  const plan: KoreApprovalPlan = {
    id: "plan-" + randomUUID().slice(0, 8),
    title: input.title.trim(),
    description: input.description.trim(),
    status: "pending",
    createdAt: now,
    updatedAt: now,
    steps: input.steps.map((s) => ({
      id: "step-" + randomUUID().slice(0, 6),
      title: s.title.trim(),
      action: s.action.trim(),
      detail: s.detail.trim(),
      status: "pending",
    })),
    history: [],
  }
  state.approvals.unshift(plan)
  appendLog(state, "approval_plan", `Plano criado para aprovação: ${plan.title} (${plan.steps.length} etapas)`)
  saveAutomationState(state, dir)
  return plan
}

export function decideApprovalStep(
  input: { planId: string; stepId: string; decision: "approved" | "rejected"; note?: string },
  dir = graphRoot(),
): KoreApprovalPlan | null {
  const state = loadAutomationState(dir)
  const plan = state.approvals.find((p) => p.id === input.planId)
  if (!plan) return null
  const step = plan.steps.find((s) => s.id === input.stepId)
  if (!step) return null

  const now = new Date().toISOString()
  step.decidedAt = now
  if (input.decision === "approved") {
    step.status = "executed"
    step.output = input.note?.trim() || `Etapa "${step.title}" aprovada e executada.`
    plan.history.push({
      at: now,
      stepId: step.id,
      stepTitle: step.title,
      decision: "approved",
      note: step.output,
    })
  } else {
    step.status = "rejected"
    step.output = input.note?.trim() || `Etapa "${step.title}" recusada pelo usuário.`
    plan.history.push({
      at: now,
      stepId: step.id,
      stepTitle: step.title,
      decision: "rejected",
      note: step.output,
    })
  }

  const allDone = plan.steps.every((s) => s.status === "executed" || s.status === "rejected")
  const anyRejected = plan.steps.some((s) => s.status === "rejected")
  plan.status = allDone ? (anyRejected ? "rejected" : "completed") : "in_progress"
  plan.updatedAt = now
  appendLog(state, "approval_step", `[${plan.title}] ${step.title} → ${input.decision}`)
  saveAutomationState(state, dir)
  return plan
}


export function extractInvoiceInfo(
  text: string,
  filename = "",
): { amount?: string; dueDate?: string; isInvoice: boolean } {
  const hay = `${filename}\n${text}`
  const amountMatch = /R\$\s*([0-9]{1,3}(?:\.[0-9]{3})*,[0-9]{2}|[0-9]+,[0-9]{2})/i.exec(hay)
  const brDateMatch = /\b(\d{2})\/(\d{2})\/(20\d{2})\b/.exec(hay)
  const isoDateMatch = /\b(20\d{2})-(\d{2})-(\d{2})\b/.exec(hay)
  const dueDate = brDateMatch
    ? `${brDateMatch[3]}-${brDateMatch[2]}-${brDateMatch[1]}`
    : isoDateMatch
      ? `${isoDateMatch[1]}-${isoDateMatch[2]}-${isoDateMatch[3]}`
      : undefined
  const isInvoice = Boolean(
    amountMatch || /\b(fatura|boleto|vencimento|pagamento|invoice|nota fiscal)\b/i.test(hay),
  )
  return {
    amount: amountMatch ? `R$ ${amountMatch[1]}` : undefined,
    dueDate,
    isInvoice,
  }
}

export function upsertSchedule(
  input: Omit<KoreSchedule, "id" | "createdAt" | "runCount"> & { id?: string },
  dir = graphRoot(),
): KoreSchedule {
  const state = loadAutomationState(dir)
  const existing = input.id ? state.schedules.find((s) => s.id === input.id) : undefined
  const schedule: KoreSchedule = existing
    ? { ...existing, ...input, id: existing.id }
    : {
        id: "sched-" + randomUUID().slice(0, 8),
        name: input.name.trim(),
        enabled: input.enabled,
        frequency: input.frequency,
        time: input.time.trim() || "08:00",
        weekday: input.weekday,
        intervalMinutes: input.intervalMinutes,
        targetType: input.targetType,
        targetId: input.targetId,
        payload: input.payload,
        createdAt: new Date().toISOString(),
        runCount: 0,
      }
  if (!existing) state.schedules.unshift(schedule)
  else {
    const idx = state.schedules.findIndex((s) => s.id === existing.id)
    state.schedules[idx] = schedule
  }
  appendLog(state, "schedule", `Agendamento salvo: ${schedule.name} (${schedule.frequency} ${schedule.time})`)
  saveAutomationState(state, dir)
  return schedule
}

export function deleteSchedule(id: string, dir = graphRoot()): boolean {
  const state = loadAutomationState(dir)
  const before = state.schedules.length
  state.schedules = state.schedules.filter((s) => s.id !== id)
  if (state.schedules.length === before) return false
  saveAutomationState(state, dir)
  return true
}

export function getDueSchedules(now: Date, dir = graphRoot()): KoreSchedule[] {
  const state = loadAutomationState(dir)
  const hh = String(now.getHours()).padStart(2, "0")
  const mm = String(now.getMinutes()).padStart(2, "0")
  const curTime = `${hh}:${mm}`
  const dayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`
  const weekday = now.getDay()

  const due: KoreSchedule[] = []
  for (const s of state.schedules) {
    if (!s.enabled) continue
    if (s.frequency === "interval") {
      const mins = Math.max(1, s.intervalMinutes ?? 30)
      const last = s.lastRunAt ? Date.parse(s.lastRunAt) : 0
      if (!last || now.getTime() - last >= mins * 60_000) due.push(s)
      continue
    }
    if (s.time !== curTime) continue
    if (s.frequency === "weekly" && s.weekday !== undefined && s.weekday !== weekday) continue
    const runKey = `${dayKey} ${curTime}`
    if (s.lastRunKey === runKey) continue
    due.push(s)
  }
  return due
}

export function markScheduleRun(id: string, now: Date, dir = graphRoot()): void {
  const state = loadAutomationState(dir)
  const s = state.schedules.find((x) => x.id === id)
  if (!s) return
  const hh = String(now.getHours()).padStart(2, "0")
  const mm = String(now.getMinutes()).padStart(2, "0")
  const dayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`
  s.lastRunKey = `${dayKey} ${hh}:${mm}`
  s.lastRunAt = now.toISOString()
  s.runCount += 1
  appendLog(state, "schedule_run", `Agendamento executado: ${s.name}`)
  saveAutomationState(state, dir)
}

export function upsertAppTrigger(
  input: Omit<KoreAppTrigger, "id" | "createdAt" | "runCount"> & { id?: string },
  dir = graphRoot(),
): KoreAppTrigger {
  const state = loadAutomationState(dir)
  const existing = input.id ? state.appTriggers.find((t) => t.id === input.id) : undefined
  const trigger: KoreAppTrigger = existing
    ? { ...existing, ...input, id: existing.id }
    : {
        id: "app-" + randomUUID().slice(0, 8),
        name: input.name.trim(),
        enabled: input.enabled,
        processName: input.processName.trim(),
        action: input.action,
        payload: input.payload,
        createdAt: new Date().toISOString(),
        runCount: 0,
      }
  if (!existing) state.appTriggers.unshift(trigger)
  else {
    const idx = state.appTriggers.findIndex((t) => t.id === existing.id)
    state.appTriggers[idx] = trigger
  }
  appendLog(state, "app_trigger", `Trigger de app salvo: ${trigger.name} (${trigger.processName})`)
  saveAutomationState(state, dir)
  return trigger
}

export function deleteAppTrigger(id: string, dir = graphRoot()): boolean {
  const state = loadAutomationState(dir)
  const before = state.appTriggers.length
  state.appTriggers = state.appTriggers.filter((t) => t.id !== id)
  if (state.appTriggers.length === before) return false
  saveAutomationState(state, dir)
  return true
}

export function matchAppTriggers(processName: string, now: Date, dir = graphRoot()): KoreAppTrigger[] {
  const state = loadAutomationState(dir)
  const needle = processName.trim().toLowerCase()
  if (!needle) return []
  const hits: KoreAppTrigger[] = []
  for (const t of state.appTriggers) {
    if (!t.enabled) continue
    if (!needle.includes(t.processName.toLowerCase())) continue
    const last = t.lastTriggeredAt ? Date.parse(t.lastTriggeredAt) : 0
    if (last && now.getTime() - last < 5 * 60_000) continue
    t.lastTriggeredAt = now.toISOString()
    t.runCount += 1
    appendLog(state, "app_trigger_run", `Trigger ativado (${processName}): ${t.name}`)
    hits.push(t)
  }
  if (hits.length > 0) saveAutomationState(state, dir)
  return hits
}
