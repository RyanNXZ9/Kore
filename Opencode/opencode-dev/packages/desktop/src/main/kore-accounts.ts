import { canvasRequest } from "./kore-studio"
import { workflowRequest } from "./kore-workflows"
import { pairWhatsApp, startWhatsApp, unlinkWhatsApp, whatsappQuery, whatsappStatus } from "./kore-whatsapp"
import { app, ipcMain, safeStorage, shell } from "electron"
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync, rmSync } from "node:fs"
import { join } from "node:path"
import { graphRoot } from "@opencode/util/kore-store"
import {
  accountProviders,
  accountStatus,
  accountMail,
  readAccount,
  saveAccount,
  loadConnectorsConfig,
  startAccountBridge,
  type AccountProvider,
  type AccountQuery,
  type AccountRow,
} from "@opencode/util/kore-connectors"
import { evaluateEmailRules } from "@opencode/util/kore-automation"
import { googleLogin, googleRead, type GoogleGrant, type GoogleApp } from "./kore-google"
import { callCommunity, microsoftLogin, type Shop } from "./kore-community"

const vault = () => join(graphRoot(), "vault")
function load<T>(id: string): T | undefined {
  const path = join(vault(), id + ".bin")
  if (!existsSync(path)) return
  return JSON.parse(safeStorage.decryptString(readFileSync(path)))
}
function save(id: string, value: unknown) {
  const path = join(vault(), id + ".bin")
  if (!value) {
    rmSync(path, { force: true })
    return
  }
  if (!safeStorage.isEncryptionAvailable()) throw Error("Cofre de credenciais indisponível.")
  mkdirSync(vault(), { recursive: true })
  writeFileSync(path + ".new", safeStorage.encryptString(JSON.stringify(value)), { mode: 0o600 })
  renameSync(path + ".new", path)
}
function googleApp(): GoogleApp {
  const client_id = process.env.KORE_GOOGLE_CLIENT_ID?.trim()
  if (client_id) return { client_id, client_secret: process.env.KORE_GOOGLE_CLIENT_SECRET?.trim() }
  const bundled = join(process.resourcesPath, "google-oauth.json")
  if (existsSync(bundled)) {
    try {
      const client = JSON.parse(readFileSync(bundled, "utf8")).installed
      if (typeof client?.client_id === "string" && client.client_id.trim())
        return { client_id: client.client_id.trim(), client_secret: client.client_secret?.trim() }
    } catch {
      // Older installs may already have a working desktop client in the encrypted vault.
    }
  }
  const saved = load<GoogleApp>("client")
  if (saved) return saved
  throw Error("Esta versão do Kore não recebeu o cadastro do aplicativo no Google. A conexão depende do distribuidor.")
}
const exec = promisify(execFile)
async function github(args: string[]) {
  const env = {
    ...process.env,
    GH_CONFIG_DIR: join(graphRoot(), "gh"),
    GH_TOKEN: "",
    GITHUB_TOKEN: "",
    GH_HOST: "github.com",
    GH_NO_UPDATE_NOTIFIER: "1",
  }
  const result = await exec("gh", args, { env, windowsHide: true, timeout: 240000, maxBuffer: 8000000 }).catch(() => {
    throw Error("Confira a instalação e o login do GitHub CLI (gh).")
  })
  return args[0] === "api" ? JSON.parse(result.stdout) : null
}
const generation = new Map<AccountProvider, number>()
function check(p: AccountProvider) {
  if (!accountProviders.includes(p)) throw Error("Conta inválida.")
  const cfg = loadConnectorsConfig()
  const group =
    p === "google" || p === "outlook" ? "email" : p === "calendar" ? "agenda" : p === "github" ? "github" : undefined
  if (group && (!cfg[group].enabled || cfg.mcpServers.some((s) => s.id === "kore-" + group && !s.enabled)))
    throw Error("Ative o conector em Contas & MCP.")
}
async function fetchAccount(q: AccountQuery, credential?: GoogleGrant | Shop): Promise<any> {
  const p = q.provider
  if (p === "whatsapp") return whatsappQuery(q)
  const version = generation.get(p)
  const first = Math.min(50, Math.max(1, Math.floor(Number(q.limit) || 15)))
  const page = Math.max(1, Math.min(10000, Math.floor(Number(q.page) || 1)))
  if (p === "google" || p === "youtube" || p === "calendar") {
    const grant = (credential as GoogleGrant) || load<GoogleGrant>(p)
    if (!grant) throw Error("Reconecte a conta Google.")
    if (q.id && !/^[\w-]+$/.test(q.id)) throw Error("ID inválido.")
    return googleRead(p, grant, q, (g) => {
      if (!credential && version === generation.get(p)) save(p, g)
    })
  }
  if (p === "github") {
    const action = q.action || "repos"
    const repo = q.repo || ""
    if (["issues", "pulls"].includes(action) && !/^([\w-]+)\/(?!\.\.?$)[\w.-]+$/.test(repo))
      throw Error("Informe repo no formato dono/repositório.")
    const path = new Map([
      ["whoami", "user"],
      ["repos", "user/repos"],
      ["notifications", "notifications"],
      ["issues", "repos/" + repo + "/issues"],
      ["pulls", "repos/" + repo + "/pulls"],
    ]).get(action)
    if (!path) throw Error("Consulta GitHub inválida.")
    const data = await github(["api", path + "?per_page=" + first + "&page=" + page])
    if (action === "repos")
      return data.map((r: any) => ({
        name: r.full_name,
        url: r.html_url,
        description: r.description,
        private: r.private,
        updated: r.updated_at,
      }))
    return data
  }
  if (p === "outlook") {
    if (q.id) {
      if (!/^[a-zA-Z0-9_+=/-]+$/.test(q.id) || q.id.includes("/")) throw Error("ID inválido.")
      const m = await callCommunity(p, "get-mail-message", { messageId: q.id })
      if (typeof m.body?.content !== "string") throw Error("A Microsoft não retornou o corpo da mensagem.")
      return { ...m, body: m.body.content }
    }
    const search = [q.from ? "from:" + q.from : "", q.query].filter(Boolean).join(" ")
    const result = await callCommunity(p, "list-mail-messages", {
      top: first,
      ...(search ? { search: '"' + search.replaceAll('"', "") + '"' } : { skip: (page - 1) * first }),
    })
    if (!Array.isArray(result.value)) throw Error("Resposta inválida do Microsoft Graph.")
    return {
      messages: result.value.map((m: any) => ({
        id: m.id,
        subject: m.subject,
        from: m.from?.emailAddress?.address,
        date: m.receivedDateTime,
        snippet: m.bodyPreview,
        read: m.isRead,
      })),
      nextPage: !search && result["@odata.nextLink"] ? String(page + 1) : undefined,
    }
  }
  const shop = (credential as Shop) || load<Shop>(p)
  const args = { first, ...(q.page ? { after: q.page } : {}), ...(q.query ? { query: q.query } : {}) }
  switch (q.action || "shop") {
    case "shop":
      return callCommunity(p, "shopify_get_shop", {}, shop)
    case "products":
      return callCommunity(p, "shopify_list_products", args, shop)
    case "collections":
      return callCommunity(p, "shopify_list_collections", args, shop)
    case "orders":
      return callCommunity(
        p,
        "shopify_graphql",
        {
          query:
            "query Orders($first:Int!,$after:String,$query:String){orders(first:$first,after:$after,query:$query){nodes{id name createdAt displayFinancialStatus totalPriceSet{shopMoney{amount currencyCode}}} pageInfo{hasNextPage endCursor}}}",
          variables: args,
        },
        shop,
      )
    default:
      throw Error("Consulta Shopify inválida.")
  }
}
export function workflowAccounts() {
  return accountStatus().flatMap(({ provider }) => {
    try {
      check(provider)
      if (provider === "whatsapp" && !whatsappStatus().online) return []
      return interactive.has(provider) ? [] : [provider]
    } catch {
      return []
    }
  })
}
export async function readWorkflowAccount(q: AccountQuery) {
  return live(q, true)
}
async function live(q: AccountQuery, full = false) {
  const p = q.provider
  check(p)
  const version = generation.get(p)
  if (!readAccount(p) || interactive.has(p)) throw Error("Conecte a conta em Contas & MCP.")
  const data = await fetchAccount(q)
  if (version !== generation.get(p)) throw Error("A conexão mudou.")
  if (!full && typeof data?.body === "string") {
    const start = Math.max(0, Math.floor(Number(q.offset) || 0))
    const end = start + 16000
    return { ...data, body: data.body.slice(start, end), nextOffset: end < data.body.length ? end : undefined }
  }
  return data
}
export function registerAccounts() {
  ipcMain.handle("kore:whatsapp-status", () => whatsappStatus())
  const shutdown = startWhatsApp({ read: () => load<string>("whatsapp"), write: data => save("whatsapp", data) })
  app.once("before-quit", shutdown)
  void startAccountBridge(live, graphRoot(), workflowRequest, canvasRequest)
    .then((close) => app.once("before-quit", close))
    .catch(() => console.error("Falha ao iniciar a ponte de contas do Kore."))
}
const interactive = new Set<AccountProvider>()
export async function disconnect(p: AccountProvider) {
  if (p === "whatsapp") {
    generation.set(p, (generation.get(p) || 0) + 1)
    await unlinkWhatsApp()
    failures.delete(p)
    return true
  }
  if (!accountProviders.includes(p) || running.has(p)) throw Error("Aguarde a sincronização.")
  running.add(p)
  generation.set(p, (generation.get(p) || 0) + 1)
  try {
    saveAccount(p, null)
    save(p, null)
    failures.delete(p)
    if (p === "outlook") await microsoftLogin(true)
    return true
  } finally {
    running.delete(p)
  }
}
export function connectAccount(p: AccountProvider, shop?: Shop) {
  return update(p, true, shop)
}
async function update(provider: AccountProvider, login: boolean, shop?: Shop) {
  if (!accountProviders.includes(provider) || running.has(provider))
    return { ok: false, connected: false, provider, error: "Aguarde a sincronização.", rules: 0, count: 0 }
  running.add(provider)
  try {
    check(provider)
    if (provider === "whatsapp") {
      if (login) await pairWhatsApp()
      if (!whatsappStatus().online) throw Error("WhatsApp aguardando conexão.")
      failures.delete(provider)
      return { ok: true, connected: true, provider, count: 0, rules: 0 }
    }
    let credential: Shop | GoogleGrant | undefined
    if (login) {
      interactive.add(provider)
      generation.set(provider, (generation.get(provider) || 0) + 1)
      if (provider === "google" || provider === "calendar" || provider === "youtube") {
        const client = googleApp()
        credential = await googleLogin(provider, client, (url) => shell.openExternal(url))
        save("client", client)
      } else if (provider === "shopify") {
        if (!shop?.clientId?.trim() || !shop.secret?.trim())
          throw Error("Informe as credenciais do aplicativo da loja.")
        credential = {
          domain: shop.domain.trim().toLowerCase(),
          clientId: shop.clientId.trim(),
          secret: shop.secret.trim(),
        }
      } else if (provider === "outlook") await microsoftLogin()
      else
        await github(["auth", "login", "--hostname", "github.com", "--web", "--clipboard", "--git-protocol", "https"])
    }
    const data = await fetchAccount(
      { provider, limit: 20, action: provider === "github" ? "whoami" : undefined },
      credential,
    )
    let rows: AccountRow[] = []
    if (provider === "google" || provider === "outlook")
      rows = data.messages.map((m: any) => ({
        id: m.id,
        title: m.subject || "(sem assunto)",
        detail: (m.from || "") + "\n" + (m.snippet || ""),
        date: m.date,
        unread: !m.read,
      }))
    if (provider === "calendar")
      rows = data.items.map((e: any) => ({
        id: e.id,
        title: e.summary || "Evento",
        detail: e.location || "",
        date: e.start?.dateTime || e.start?.date,
      }))
    if (provider === "youtube" && !data.items?.length) throw Error("Selecione uma conta com canal do YouTube.")
    if (credential) save(provider, credential)
    const old = login ? null : readAccount(provider)
    saveAccount(provider, rows)
    failures.delete(provider)
    let rules = 0
    if (old && (provider === "google" || provider === "outlook")) {
      for (const message of accountMail(provider).filter((m) => !m.read && !old.rows.some((row) => row.id === m.id))) {
        const hits = await evaluateEmailRules(message)
        rules += hits.length
        for (const hit of hits) alert?.(hit.ruleName, hit.summary)
      }
    }
    return { ok: true, connected: true, provider, rules, count: rows.length }
  } catch (e) {
    const error = e instanceof Error ? e.message : "Falha ao conectar."
    failures.set(provider, error)
    return { ok: false, connected: false, provider, error, rules: 0, count: 0 }
  } finally {
    running.delete(provider)
    interactive.delete(provider)
  }
}
let alert: ((title: string, body: string) => void) | undefined
export function onAccountAlert(listener: NonNullable<typeof alert>) {
  alert = listener
}
const running = new Set<AccountProvider>()
const failures = new Map<AccountProvider, string>()
export function connections() {
  return accountStatus().map((item) => ({ ...item, error: item.provider === "whatsapp" ? whatsappStatus().online ? undefined : "Aguardando conexão" : failures.get(item.provider) }))
}
let pending: Promise<Awaited<ReturnType<typeof sync>>> | undefined
export function syncAccounts() {
  return (pending ??= sync().finally(() => {
    pending = undefined
  }))
}
async function sync() {
  const accounts = accountStatus().filter((a) => !running.has(a.provider))
  let emailsSynced = 0,
    eventsSynced = 0,
    rulesTriggered = 0,
    updated = 0
  for (const { provider } of accounts) {
    if (!readAccount(provider) || running.has(provider)) continue
    const res = await update(provider, false)
    if (!res.ok) continue
    updated++
    if (provider === "google" || provider === "outlook") emailsSynced += res.count
    if (provider === "calendar") eventsSynced += res.count
    rulesTriggered += res.rules
  }
  return {
    ok: updated > 0,
    updated,
    emailsSynced,
    eventsSynced,
    rulesTriggered,
    needsLogin: !updated,
    error: updated ? undefined : "Conecte uma conta ou renove o login.",
  }
}
