import { app, ipcMain } from "electron"
import { existsSync, rmSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { agenda } from "@opencode/util/dots"
import { graphRoot } from "@opencode/util/kore-store"
import { atomic, blank, paths, read, synchronize, type Item, type State } from "./dot-sync"
import { SITE_ORIGIN, getSiteSession, fetchSessionUser } from "./site-profile-bridge"

const root = graphRoot()
let epoch = 0
let account: string | undefined
let name = ""
let lastError = ""
let controller = new AbortController()
let queue = Promise.resolve()
export function resetDotCloud() {
  epoch++
  controller.abort()
  controller = new AbortController()
  account = undefined
  name = ""
  lastError = ""
  rmSync(join(root, "dot-active"), { force: true })
}
function enqueue(action: string) {
  const ticket = epoch
  const task = queue
    .then(async () => {
      if (ticket !== epoch) return
      if (!account) {
        const user = await fetchSessionUser()
        if (ticket !== epoch || !user?.id) return
        const { marker, file } = paths(root, user.id)
        if (existsSync(file)) atomic(marker, user.id)
        name = user.username || user.name || "Kore"
        account = user.id
      }
      const id = account
      const { marker, file, meta } = paths(root, id)
      const state = read<State>(meta, blank)
      if (action === "status") return
      if (action === "pause") {
        atomic(meta, JSON.stringify({ ...state, enabled: false }))
        lastError = ""
        return
      }
      async function request(payload: object) {
        const res = await getSiteSession().fetch(SITE_ORIGIN + "/api/dot-cloud", {
          method: "POST",
          redirect: "error",
          credentials: "include",
          cache: "no-store",
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(55000)]),
          headers: { "Content-Type": "application/json", "X-Kore-Dot": "1" },
          body: JSON.stringify({ ...payload, account: id }),
        })
        const data = (await res.json()) as { revision?: number; items?: Item[]; error?: string; ready?: boolean }
        if (ticket !== epoch) throw Error()
        if (res.status === 401 || res.status === 403) {
          resetDotCloud()
          return {}
        }
        if (!res.ok) throw new CloudFailure(data.error || "Falha na sincronização.")
        return data
      }
      if (action === "enable" || action === "import") {
        const ready = await request({ action: "prepare" })
        if (ticket !== epoch || !ready.ready) return
        if (!existsSync(file)) {
          const records = action === "import" ? read<Item[]>(join(root, "dots.json"), []) : []
          atomic(file, JSON.stringify(records))
        }
        atomic(marker, id)
        atomic(meta, JSON.stringify({ ...state, enabled: true }))
      } else if (!state.enabled) {
        if (action === "login") await request({ action: "prepare" })
        return
      }
      await synchronize(root, id, request, () => ticket === epoch)
      if (ticket === epoch) lastError = ""
    })
    .catch((e) => {
      if (ticket === epoch)
        lastError =
          e instanceof CloudFailure ? e.message : "Não foi possível sincronizar. Os dados locais foram preservados."
    })
  queue = task
  return task
}
class CloudFailure extends Error {}
export function registerDotCloud() {
  const marker = join(root, "dot-active")
  if (existsSync(marker) && /^[a-f0-9]{32}$/.test(readFileSync(marker, "utf8"))) rmSync(marker)
  ipcMain.handle(
    "kore:dot-cloud",
    async (_, action: string, input?: { account: string; id?: string; text?: string }) => {
      const ticket = epoch
      let saved = false
      if (action === "save" || action === "remove") {
        if (!account || account !== input?.account) throw Error("Conta alterada.")
        const { file, meta } = paths(root, account)
        if (!read<State>(meta, blank).enabled) throw Error("Ative a sincronização.")
        if (input.id && !read<Item[]>(file, []).some((i) => i.id === input.id && i.kind === "memory"))
          throw Error("Registro indisponível.")
        if (action === "remove" && !input.id) throw Error("Registro inválido.")
        if (action === "save" && !input.text?.trim()) throw Error("Informe o texto.")
        await agenda(
          {
            action: action === "remove" ? "remove" : input.id ? "edit" : "add",
            kind: "memory",
            id: input.id,
            text: action === "save" ? input.text : undefined,
          },
          root,
          file,
        )
        saved = true
        if (ticket === epoch) await enqueue("sync")
      } else {
        if (!["status", "enable", "import", "sync", "pause"].includes(action)) throw Error("Ação inválida")
        if (action !== "status" && input?.account !== account) throw Error("Conta alterada.")
        await enqueue(action)
      }
      if (ticket !== epoch) return { enabled: false, error: "Verifique a conta do Kore." }
      if (!account) return { enabled: false, error: lastError || "Entre na sua conta Kore para usar o Dot Cloud." }
      const { file, meta } = paths(root, account)
      const state = read<State>(meta, blank)
      return {
        name,
        account,
        saved,
        memories: state.enabled
          ? read<Item[]>(file, [])
              .filter((i) => i.kind === "memory")
              .reverse()
              .map(({ id, text }) => ({ id, text }))
          : [],
        enabled: state.enabled,
        synced: state.synced,
        total: state.items.length,
        error: lastError,
        canImport: !existsSync(file) && existsSync(join(root, "dots.json")),
      }
    },
  )
  ipcMain.handle("kore:dot-worker", async (_, input: Record<string, unknown>) => {
    const ticket = epoch
    if (!account || account !== input.account || !read<State>(paths(root, account).meta, blank).enabled)
      throw Error("Ative o Dot Cloud na sua conta.")
    if (input.action === "resolve") {
      const id = String(input.provider)
      if (!id.startsWith("kore-ai-")) return id
      const dir =
        process.env.OPENCODE_CONFIG_DIR || join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "opencode")
      const config = read<{ providers?: Record<string, { settings?: { baseURL?: string } }> }>(
        join(dir, "opencode.json"),
        {},
      )
      const url = config.providers?.[id]?.settings?.baseURL
      return (
        new Map([
          ["https://integrate.api.nvidia.com/v1", "nvidia"],
          ["https://api.deepseek.com/v1", "deepseek"],
          ["https://api.deepseek.com", "deepseek"],
          ["https://api.openai.com/v1", "openai"],
          ["https://openrouter.ai/api/v1", "openrouter"],
          ["https://api.groq.com/openai/v1", "groq"],
          ["https://generativelanguage.googleapis.com/v1beta/openai", "google"],
        ]).get(url || "") || "local"
      )
    }
    if (!["dashboard", "archive", "history", "submit", "cancel"].includes(String(input.action)))
      throw Error("Ação inválida.")
    const res = await getSiteSession().fetch(SITE_ORIGIN + "/api/dot-cloud", {
      method: "POST",
      redirect: "error",
      credentials: "include",
      cache: "no-store",
      headers: { "Content-Type": "application/json", "X-Kore-Dot": "1" },
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]),
      body: JSON.stringify(input),
    })
    if (ticket !== epoch) throw Error("Conta alterada.")
    const data = (await res.json()) as { error?: string }
    if (!res.ok) throw Error(data.error || "Worker indisponível.")
    return data
  })
  void enqueue("login")
  const timer = setInterval(() => {
    if (account) void enqueue("sync")
  }, 60000)
  app.once("before-quit", () => {
    clearInterval(timer)
    controller.abort()
  })
}
export function dotSignedIn() {
  void enqueue("login")
}
