import { execFileSync } from "node:child_process"
import { createServer } from "node:http"
import { randomUUID } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { agenda } from "./dots.js"
import { graphRoot } from "./kore-store.js"

export interface KoreAgendaConfig {
  enabled: boolean
  icsUrl: string
  timezone: string
}

export interface KoreEmailConfig {
  enabled: boolean
  provider: "local" | "gmail" | "outlook" | "webhook"
  address: string
  accessToken: string
  webhookUrl: string
}

export interface KoreGithubConfig {
  enabled: boolean
  token: string
  defaultOwner: string
  useGhCli: boolean
}

export interface KoreMcpServerEntry {
  id: string
  name: string
  description: string
  builtin: boolean
  enabled: boolean
  transport: "native" | "stdio" | "http"
  command?: string
  args?: string[]
  url?: string
  category: "core" | "productivity" | "dev" | "custom"
}

export interface KoreConnectorsConfig {
  agenda: KoreAgendaConfig
  email: KoreEmailConfig
  github: KoreGithubConfig
  mcpServers: KoreMcpServerEntry[]
}

export interface KoreEmailMessage {
  id: string
  from: string
  subject: string
  snippet: string
  body: string
  date: string
  read: boolean
  labels: string[]
}

export interface KoreCalendarEvent {
  id: string
  title: string
  date: string
  endDate?: string
  location?: string
  source: "dot" | "ics" | "calendar"
}

const DEFAULT_MCP_SERVERS: KoreMcpServerEntry[] = [
  {
    id: "kore-agenda",
    name: "Agenda Kore",
    description: "Compromissos locais do Dot + feed iCal (.ics) integrados nativamente.",
    builtin: true,
    enabled: true,
    transport: "native",
    category: "productivity",
  },
  {
    id: "kore-email",
    name: "E-mail Kore",
    description: "Leitura, busca, resumo e gatilhos de e-mail integrados no Kore.",
    builtin: true,
    enabled: true,
    transport: "native",
    category: "productivity",
  },
  {
    id: "kore-github",
    name: "GitHub Kore",
    description: "Repositórios, issues, pull requests e notificações direto no Kore.",
    builtin: true,
    enabled: true,
    transport: "native",
    category: "dev",
  },
  {
    id: "kore-memory",
    name: "Memória & Rede Neural",
    description: "Acesso nativo à rede de notas e linha do tempo de memória do Dot.",
    builtin: true,
    enabled: true,
    transport: "native",
    category: "core",
  },
  {
    id: "kore-automation",
    name: "Automação & Fila",
    description: "Fluxos Se-Então, pastas observadas, roteiros gravados e fila em segundo plano.",
    builtin: true,
    enabled: true,
    transport: "native",
    category: "core",
  },
]

const DEFAULT_CONFIG: KoreConnectorsConfig = {
  agenda: {
    enabled: true,
    icsUrl: "",
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Sao_Paulo",
  },
  email: {
    enabled: true,
    provider: "local",
    address: "",
    accessToken: "",
    webhookUrl: "",
  },
  github: {
    enabled: true,
    token: "",
    defaultOwner: "",
    useGhCli: true,
  },
  mcpServers: DEFAULT_MCP_SERVERS,
}

function atomicWrite(file: string, content: string): void {
  const dir = join(file, "..")
  mkdirSync(dir, { recursive: true })
  const tmp = `${file}.${randomUUID()}`
  try {
    writeFileSync(tmp, content, { flag: "wx", mode: 0o600 })
    renameSync(tmp, file)
  } finally {
    rmSync(tmp, { force: true })
  }
}

function configPath(dir = graphRoot()): string {
  return join(dir, "connectors.json")
}

function inboxPath(dir = graphRoot()): string {
  return join(dir, "email-inbox.json")
}

export function loadConnectorsConfig(dir = graphRoot()): KoreConnectorsConfig {
  const file = configPath(dir)
  if (!existsSync(file)) {
    return {
      agenda: { ...DEFAULT_CONFIG.agenda },
      email: { ...DEFAULT_CONFIG.email },
      github: { ...DEFAULT_CONFIG.github },
      mcpServers: DEFAULT_MCP_SERVERS.map((s) => ({ ...s })),
    }
  }
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<KoreConnectorsConfig>
    const existing = Array.isArray(parsed.mcpServers) ? parsed.mcpServers : []
    const byId = new Map(existing.map((s) => [s.id, s]))
    const mergedMcp: KoreMcpServerEntry[] = DEFAULT_MCP_SERVERS.map((def) => ({
      ...def,
      ...(byId.get(def.id) ?? {}),
      builtin: true,
    }))
    for (const s of existing) {
      if (!mergedMcp.some((m) => m.id === s.id)) mergedMcp.push(s)
    }
    return {
      agenda: { ...DEFAULT_CONFIG.agenda, ...(parsed.agenda ?? {}) },
      email: { ...DEFAULT_CONFIG.email, ...(parsed.email ?? {}) },
      github: { ...DEFAULT_CONFIG.github, ...(parsed.github ?? {}) },
      mcpServers: mergedMcp,
    }
  } catch {
    return {
      agenda: { ...DEFAULT_CONFIG.agenda },
      email: { ...DEFAULT_CONFIG.email },
      github: { ...DEFAULT_CONFIG.github },
      mcpServers: DEFAULT_MCP_SERVERS.map((s) => ({ ...s })),
    }
  }
}

export function saveConnectorsConfig(patch: Partial<KoreConnectorsConfig>, dir = graphRoot()): KoreConnectorsConfig {
  const current = loadConnectorsConfig(dir)
  const next: KoreConnectorsConfig = {
    agenda: { ...current.agenda, ...(patch.agenda ?? {}) },
    email: { ...current.email, ...(patch.email ?? {}) },
    github: { ...current.github, ...(patch.github ?? {}) },
    mcpServers: patch.mcpServers ?? current.mcpServers,
  }
  atomicWrite(configPath(dir), JSON.stringify(next, null, 2) + "\n")
  if (patch.mcpServers?.some((s) => !s.builtin) && dir === graphRoot()) syncExternalMcpToOpenCode(next.mcpServers)
  return next
}

/** Sincroniza servidores MCP externos (stdio/http) com opencode.json sem expor os nativos como biblioteca separada. */
export function syncExternalMcpToOpenCode(servers: KoreMcpServerEntry[]): void {
  const cfgDir =
    process.env.OPENCODE_CONFIG_DIR || join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "opencode")
  const cfgFile = join(cfgDir, "opencode.json")
  try {
    mkdirSync(cfgDir, { recursive: true })
    const raw = existsSync(cfgFile) ? readFileSync(cfgFile, "utf8").trim() : ""
    const cfg = (raw ? JSON.parse(raw) : {}) as Record<string, unknown>
    const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v)
    if (!obj(cfg) || (cfg.mcp !== undefined && !obj(cfg.mcp))) throw Error()
    const mcp = cfg.mcp ?? {}
    if (mcp.servers !== undefined && !obj(mcp.servers)) throw Error()
    const entries = new Map(Object.entries(mcp.servers ?? {}))
    for (const srv of servers) {
      if (srv.builtin || srv.transport === "native") continue
      // Older Kore releases wrote these records one level above mcp.servers.
      const legacy = mcp[srv.id]
      if (obj(legacy) && (legacy.type === "local" || legacy.type === "remote")) {
        if (!entries.has(srv.id)) entries.set(srv.id, legacy)
        delete mcp[srv.id]
      }
      if (!srv.enabled) {
        entries.delete(srv.id)
        continue
      }
      const prev = entries.get(srv.id)
      const command = [srv.command, ...(srv.args ?? [])]
      const same = obj(prev) && (srv.transport === "http"
        ? prev.type === "remote" && prev.url === srv.url
        : prev.type === "local" && JSON.stringify(prev.command) === JSON.stringify(command))
      const settings = same && obj(prev) ? { ...prev } : {}
      delete settings.enabled
      delete settings.disabled
      if (srv.transport === "stdio" && srv.command)
        entries.set(srv.id,{ ...settings, type:"local", command })
      else if (srv.transport === "http" && srv.url)
        entries.set(srv.id,{ ...settings, type:"remote", url:srv.url })
    }
    cfg.mcp = { ...mcp, servers:Object.fromEntries(entries) }
    atomicWrite(cfgFile, JSON.stringify(cfg, null, 2) + "\n")
  } catch {
    throw Error("Não foi possível atualizar o arquivo de configuração MCP.")
  }
}

function parseIcsEvents(raw: string): KoreCalendarEvent[] {
  const events: KoreCalendarEvent[] = []
  const blocks = raw.split("BEGIN:VEVENT").slice(1)
  for (const block of blocks) {
    const body = block.split("END:VEVENT")[0] || ""
    const lines = body.replace(/\r?\n[ \t]/g, "").split(/\r?\n/)
    let uid = ""
    let summary = ""
    let dtstart = ""
    let dtend = ""
    let loc = ""
    for (const line of lines) {
      if (line.startsWith("UID:")) uid = line.slice(4).trim()
      else if (line.startsWith("SUMMARY")) summary = line.split(":").slice(1).join(":").trim()
      else if (line.startsWith("DTSTART")) dtstart = line.split(":").slice(1).join(":").trim()
      else if (line.startsWith("DTEND")) dtend = line.split(":").slice(1).join(":").trim()
      else if (line.startsWith("LOCATION")) loc = line.split(":").slice(1).join(":").trim()
    }
    if (!summary || !dtstart) continue
    const iso = formatIcsDate(dtstart)
    events.push({
      id: uid || randomUUID(),
      title: summary,
      date: iso,
      endDate: dtend ? formatIcsDate(dtend) : undefined,
      location: loc || undefined,
      source: "ics",
    })
  }
  return events
}

function formatIcsDate(raw: string): string {
  const clean = raw.trim()
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?/.exec(clean)
  if (!m) return clean
  if (!m[4]) return `${m[1]}-${m[2]}-${m[3]}`
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${m[7] || ""}`
}

export async function listAgendaEvents(
  opts?: { query?: string; datePrefix?: string },
  dir = graphRoot(),
): Promise<KoreCalendarEvent[]> {
  const cfg = loadConnectorsConfig(dir)
  const results: KoreCalendarEvent[] = []
  for (const [i, row] of (readAccount("calendar", "", dir)?.rows ?? []).entries()) {
    if (row.date) results.push({ id: "calendar-" + i, title: row.title, date: row.date, source: "calendar" })
  }

  const localRes = (await agenda({ action: "list", kind: "event" }, dir)) as {
    items?: Array<{ id: string; text: string; date?: string }>
  }
  for (const item of localRes.items ?? []) {
    results.push({
      id: item.id,
      title: item.text,
      date: item.date || "",
      source: "dot",
    })
  }

  if (cfg.agenda.enabled && cfg.agenda.icsUrl.trim().startsWith("https://")) {
    try {
      const res = await fetch(cfg.agenda.icsUrl.trim(), { signal: AbortSignal.timeout(8000) })
      if (res.ok) {
        const text = await res.text()
        results.push(...parseIcsEvents(text))
      }
    } catch {
      // Keep local events if remote ICS is unreachable
    }
  }

  const q = opts?.query?.trim().toLowerCase()
  const prefix = opts?.datePrefix?.trim()
  return results
    .filter((ev) => (!q || ev.title.toLowerCase().includes(q)) && (!prefix || ev.date.startsWith(prefix)))
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 60)
}

export async function addAgendaEvent(
  input: { title: string; date: string },
  dir = graphRoot(),
): Promise<KoreCalendarEvent> {
  const res = (await agenda({ action: "add", kind: "event", text: input.title, date: input.date }, dir)) as {
    item: { id: string; text: string; date?: string }
  }
  return {
    id: res.item.id,
    title: res.item.text,
    date: res.item.date || input.date,
    source: "dot",
  }
}

export function loadLocalInbox(dir = graphRoot()): KoreEmailMessage[] {
  const file = inboxPath(dir)
  if (!existsSync(file)) return []
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"))
    return Array.isArray(parsed) ? (parsed as KoreEmailMessage[]) : []
  } catch {
    return []
  }
}

export function saveLocalInbox(messages: KoreEmailMessage[], dir = graphRoot()): void {
  atomicWrite(inboxPath(dir), JSON.stringify(messages.slice(0, 200), null, 2) + "\n")
}

export function ingestLocalEmail(
  input: { from: string; subject: string; body: string; labels?: string[] },
  dir = graphRoot(),
): KoreEmailMessage {
  const list = loadLocalInbox(dir)
  const msg: KoreEmailMessage = {
    id: randomUUID(),
    from: input.from.trim(),
    subject: input.subject.trim(),
    snippet: input.body.trim().slice(0, 160),
    body: input.body.trim(),
    date: new Date().toISOString(),
    read: false,
    labels: input.labels ?? ["inbox"],
  }
  list.unshift(msg)
  saveLocalInbox(list, dir)
  return msg
}

export async function listEmails(
  opts?: { query?: string; from?: string; limit?: number },
  dir = graphRoot(),
): Promise<{ provider: string; messages: KoreEmailMessage[] }> {
  const cfg = loadConnectorsConfig(dir)
  const limit = Math.min(50, Math.max(1, opts?.limit ?? 20))
  const messages: KoreEmailMessage[] = [
    ...accountMail("google", dir),
    ...accountMail("outlook", dir),
    ...loadLocalInbox(dir),
  ]

  const q = opts?.query?.trim().toLowerCase()
  const fromFilter = opts?.from?.trim().toLowerCase()
  const filtered = messages.filter((m) => {
    const matchFrom = !fromFilter || m.from.toLowerCase().includes(fromFilter)
    const matchQ =
      !q || m.subject.toLowerCase().includes(q) || m.from.toLowerCase().includes(q) || m.body.toLowerCase().includes(q)
    return matchFrom && matchQ
  })
  return { provider: cfg.email.provider, messages: filtered.slice(0, limit) }
}

function resolveGithubToken(cfg: KoreGithubConfig): string {
  if (cfg.token.trim()) return cfg.token.trim()
  if (process.env.GITHUB_TOKEN?.trim()) return process.env.GITHUB_TOKEN.trim()
  if (cfg.useGhCli) {
    try {
      return execFileSync("gh", ["auth", "token"], { encoding: "utf8", timeout: 2500, windowsHide: true }).trim()
    } catch {
      return ""
    }
  }
  return ""
}

export async function githubRequest(
  input: {
    action: "whoami" | "repos" | "issues" | "pulls" | "notifications" | "create_issue"
    repo?: string
    title?: string
    body?: string
    limit?: number
  },
  dir = graphRoot(),
): Promise<Record<string, unknown>> {
  const cfg = loadConnectorsConfig(dir)
  if (!cfg.github.enabled) return { ok: false, error: "Conector GitHub está desativado nas configurações do Kore." }
  const token = resolveGithubToken(cfg.github)
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "Kore-Desktop",
  }
  if (token) headers.Authorization = `Bearer ${token}`

  const limit = Math.min(30, Math.max(1, input.limit ?? 12))
  const repo = input.repo?.trim()

  const call = async (url: string, init?: RequestInit) => {
    const res = await fetch(url, {
      ...init,
      headers: { ...headers, ...(init?.headers ?? {}) },
      signal: AbortSignal.timeout(10_000),
    })
    const text = await res.text()
    let data: unknown = text
    try {
      data = text ? JSON.parse(text) : {}
    } catch {
      // keep raw
    }
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error:
          typeof data === "object" && data && "message" in data
            ? String((data as { message: unknown }).message)
            : `HTTP ${res.status}`,
      }
    }
    return { ok: true, data }
  }

  if (input.action === "whoami") {
    if (!token) return { ok: false, error: "Configure um token GitHub ou faça login no gh CLI." }
    return call("https://api.github.com/user")
  }
  if (input.action === "repos") {
    if (token) return call(`https://api.github.com/user/repos?sort=updated&per_page=${limit}`)
    if (cfg.github.defaultOwner) {
      return call(
        `https://api.github.com/users/${encodeURIComponent(cfg.github.defaultOwner)}/repos?sort=updated&per_page=${limit}`,
      )
    }
    return { ok: false, error: "Informe um token GitHub ou um usuário padrão no conector GitHub." }
  }
  if (input.action === "notifications") {
    if (!token) return { ok: false, error: "Notificações exigem token GitHub." }
    return call(`https://api.github.com/notifications?per_page=${limit}`)
  }
  if (!repo || !repo.includes("/")) {
    return { ok: false, error: "Informe o repositório no formato dono/repo." }
  }
  if (input.action === "issues") {
    return call(`https://api.github.com/repos/${repo}/issues?state=open&per_page=${limit}`)
  }
  if (input.action === "pulls") {
    return call(`https://api.github.com/repos/${repo}/pulls?state=open&per_page=${limit}`)
  }
  if (input.action === "create_issue") {
    if (!token) return { ok: false, error: "Criar issue exige token GitHub." }
    if (!input.title?.trim()) return { ok: false, error: "Informe o título da issue." }
    return call(`https://api.github.com/repos/${repo}/issues`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: input.title.trim(), body: input.body?.trim() || "" }),
    })
  }
  return { ok: false, error: "Ação GitHub inválida." }
}

export const accountProviders = ["google", "calendar", "outlook", "github", "youtube", "shopify", "whatsapp"] as const
export type AccountProvider = (typeof accountProviders)[number]
export type AccountRow = { id?: string; title: string; detail: string; date?: string; unread?: boolean }
type Snapshot = { updated: string; rows: AccountRow[] }
function accountFile(provider: AccountProvider, dir: string) {
  if (!accountProviders.includes(provider)) throw Error("Conta inválida")
  return join(dir, "accounts-api", provider + ".json")
}
export function saveAccount(provider: AccountProvider, rows: AccountRow[] | null, dir = graphRoot()) {
  const path = accountFile(provider, dir)
  if (rows === null) return rmSync(path, { force: true })
  atomicWrite(path, JSON.stringify({ updated: new Date().toISOString(), rows: rows.slice(0, 30) }))
}
export function readAccount(provider: AccountProvider, query = "", dir = graphRoot()) {
  const file = accountFile(provider, dir)
  try {
    const snap = JSON.parse(readFileSync(file, "utf8")) as Snapshot
    if (!Array.isArray(snap.rows)) return
    const needle = query.trim().toLocaleLowerCase()
    return {
      updated: snap.updated,
      rows: snap.rows.filter((row) => !needle || (row.title + " " + row.detail).toLocaleLowerCase().includes(needle)),
    }
  } catch {
    return
  }
}
export function accountStatus(dir = graphRoot()) {
  return accountProviders.flatMap((provider) => {
    const data = readAccount(provider, "", dir)
    return data ? [{ provider, updated: data.updated, count: data.rows.length }] : []
  })
}
export function accountMail(provider: "google" | "outlook", dir = graphRoot()): KoreEmailMessage[] {
  const data = readAccount(provider, "", dir)
  return (data?.rows ?? []).map((row, i) => ({
    id: row.id || provider + "-" + i,
    from: row.detail.split("\n")[0] || provider,
    subject: row.title,
    snippet: row.detail,
    body: row.detail,
    date: row.date || "",
    read: !row.unread,
    labels: [provider, "metadados"],
  }))
}
export interface AccountQuery {
  text?: string
  provider: AccountProvider
  action?: string
  query?: string
  from?: string
  id?: string
  page?: string
  limit?: number
  offset?: number
  start?: string
  end?: string
  repo?: string
}

export type WorkflowRequest = { action: string; id?: string; definition?: string; trigger?: string; versionId?: string }
export async function startAccountBridge(
  read: (q: AccountQuery) => Promise<unknown>,
  dir = graphRoot(),
  workflow?: (q: WorkflowRequest) => Promise<unknown>,
  canvas?: (q: CanvasRequest) => Promise<unknown>,
) {
  const file = join(dir, "accounts-api", "bridge.json")
  const key = randomUUID()
  const server = createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json")
    res.setHeader("Cache-Control", "no-store")
    if (
      req.headers.origin ||
      req.headers.host !== "127.0.0.1:" + req.socket.localPort ||
      req.headers.authorization !== "Bearer " + key ||
      req.method !== "POST" ||
      (req.url !== "/read" && (!workflow || req.url !== "/workflow") && (!canvas || req.url !== "/canvas"))
    ) {
      res.writeHead(403).end()
      return
    }
    try {
      let text = ""
      req.setEncoding("utf8")
      for await (const chunk of req) {
        text += chunk
        if (text.length > (req.url !== "/read" ? 524288 : 16000)) {
          res.writeHead(413).end()
          return
        }
      }
      const q = JSON.parse(text)
      if (req.url === "/canvas" && canvas) {
        res.end(JSON.stringify({data: await canvas(q)}))
        return
      }
      if (req.url === "/workflow" && workflow) {
        res.end(JSON.stringify({ data: await workflow(q) }))
        return
      }
      if (
        !accountProviders.includes(q.provider) ||
        Object.values(q).some((v) => typeof v !== "string" && typeof v !== "number")
      )
        throw Error("Consulta inválida")
      res.end(JSON.stringify({ data: await read(q) }))
    } catch (e) {
      res.writeHead(400).end(JSON.stringify({ error: e instanceof Error ? e.message : "Erro de leitura" }))
    }
  })
  await new Promise<void>((ok, no) => {
    server.once("error", no)
    server.listen(0, "127.0.0.1", ok)
  })
  const address = server.address()
  if (!address || typeof address === "string") throw Error("Porta indisponível")
  try {
    atomicWrite(file, JSON.stringify({ port: address.port, key }))
  } catch (e) {
    server.close()
    throw e
  }
  return () => {
    server.close()
    server.closeAllConnections()
    if (existsSync(file) && JSON.parse(readFileSync(file, "utf8")).key === key) rmSync(file, { force: true })
  }
}

export function queryAccount(q: AccountQuery, dir = graphRoot()) {
  return requestBridge(q, dir, "/read")
}
export function queryWorkflow(q: WorkflowRequest) {
  return requestBridge(q, graphRoot(), "/workflow")
}
export type CanvasRequest = { directory: string; action: string; id?: string; definition?: string; goal?: string }
export function queryCanvas(q: CanvasRequest) {
  return requestBridge(q, graphRoot(), "/canvas")
}
async function requestBridge(q: AccountQuery | WorkflowRequest | CanvasRequest, dir: string, route: string) {
  const file = join(dir, "accounts-api", "bridge.json")
  if (!existsSync(file)) throw Error("Abra o Kore Desktop para consultar contas.")
  const { port, key } = JSON.parse(readFileSync(file, "utf8"))
  if (!Number.isInteger(port) || port < 1 || port > 65535 || typeof key !== "string")
    throw Error("Reabra o Kore Desktop.")
  const res = await fetch("http://127.0.0.1:" + port + route, {
    method: "POST",
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify(q),
    signal: AbortSignal.timeout(route === "/workflow" ? 900000 : 90000),
    redirect: "error",
  }).catch(() => {
    throw Error("Sem resposta do Kore Desktop.")
  })
  const result = (await res.json()) as { error?: string; data?: unknown }
  if (!res.ok) throw Error(result.error || "Acesso negado")
  return result.data
}
