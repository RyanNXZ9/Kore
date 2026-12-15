import { registerExchange } from "./kore-exchange"
import { app, safeStorage, BrowserWindow, WebContentsView, ipcMain, dialog, type WebContents } from "electron"
import { spawn, execFile, type ChildProcess } from "node:child_process"
import { createServer } from "node:net"
import { createServer as httpServer } from "node:http"
import { randomUUID } from "node:crypto"
import { agenda } from "@opencode/util/dots"
import { installExample } from "./whatsapp-example"
import { workflowStyle } from "./workflow-style"
import connectorNode from "./KoreConnectors.node.cjs?raw"
import type { AccountQuery } from "@opencode/util/kore-connectors"
import dotNode from "./KoreDot.node.cjs?raw"
import { renameSync, statSync, existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs"
import { join, dirname } from "node:path"
import { promisify } from "node:util"
import { graphRoot } from "@opencode/util/kore-store"

const exec = promisify(execFile)
const port = 5689
const origin = "http://127.0.0.1:" + port
const version = "3.6.0"
const base = () => join(graphRoot(), "workflows")
const bundle = () => join(process.resourcesPath, "workflows")
let child: ChildProcess | undefined
let exampleInstalled = false
let pending: Promise<string> | undefined
let label = ""
let stopping = false
const views = new Map<WebContents, () => void>()
function environment() {
  const env: NodeJS.ProcessEnv = {}
  for (const key of [
    "SystemRoot",
    "ComSpec",
    "PATH",
    "USERPROFILE",
    "TEMP",
    "TMP",
    "LOCALAPPDATA",
    "APPDATA",
    "HOME",
    "ProgramFiles",
    "LANG",
  ])
    if (process.env[key]) env[key] = process.env[key]
  return env
}
async function runtime() {
  const zip = join(bundle(), "engine.zip")
  const node = join(bundle(), "node.exe")
  if (!existsSync(zip) || !existsSync(node)) throw Error("Pacote n8n ausente. Reinstale o Kore Desktop.")
  const folder = join(base(), "engine-" + version + "-" + statSync(zip).size)
  const bin = join(folder, "0", "bin", "n8n")
  const marker = join(folder, "ready")
  if (existsSync(marker) && existsSync(bin)) return { bin, node }
  mkdirSync(folder, { recursive: true })
  const tar = join(process.env.SystemRoot || "C:\Windows", "System32", "tar.exe")
  await exec(tar, ["-xf", zip, "-C", folder], { windowsHide: true, timeout: 900000 }).catch(() => {
    throw Error("Não foi possível descompactar o n8n. Confira o espaço livre.")
  })
  await exec(node, [join(bundle(), "link.cjs"), folder], { windowsHide: true, timeout: 240000 }).catch(() => {
    throw Error("Não foi possível preparar os módulos do n8n.")
  })
  if (!existsSync(bin)) throw Error("Motor n8n incompleto.")
  writeFileSync(marker, version)
  return { bin, node }
}
type AccountReader = (query: AccountQuery) => Promise<unknown>
let accountReader: AccountReader
let availableAccounts: () => string[]
async function dotBridge() {
  const key = randomUUID()
  const server = httpServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json")
    if (
      (req.url !== "/dot" && req.url !== "/accounts") ||
      req.method !== "POST" ||
      req.headers.origin ||
      req.headers.authorization !== "Bearer " + key
    ) {
      res.writeHead(403).end()
      return
    }
    try {
      let raw = ""
      req.setEncoding("utf8")
      for await (const part of req) {
        raw += part
        if (raw.length > 32768) throw Error()
      }
      if (req.url === "/accounts") {
        const input = JSON.parse(raw)
        try {
          if (input.list === true) {
            res.end(JSON.stringify({ result: availableAccounts() }))
            return
          }
          if (!availableAccounts().includes(input.provider))
            throw Error("Ative e conecte essa conta em Contas & MCP no Kore.")
          const q: AccountQuery = {
            provider: input.provider,
            limit: Math.min(50, Math.max(1, Number(input.limit) || 15)),
          }
          for (const key of ["action", "id", "text", "query", "repo", "from", "page", "start", "end"] as const) {
            if (typeof input[key] === "string" && input[key]) q[key] = input[key]
          }
          if (q.action === "message" && !q.id) throw Error("Informe o ID da mensagem.")
          const result = await accountReader(q)
          res.end(JSON.stringify({ result }))
        } catch (e) {
          res.end(JSON.stringify({ error: e instanceof Error ? e.message : "Conector indisponível." }))
        }
        return
      }
      const { kind, text, date } = JSON.parse(raw)
      if (
        !["task", "event", "note"].includes(kind) ||
        typeof text !== "string" ||
        !text.trim() ||
        (date && typeof date !== "string")
      )
        throw Error()
      const item = await agenda({ action: "add", kind, text, date: date || undefined })
      res.end(JSON.stringify(item))
    } catch {
      res.writeHead(400).end(JSON.stringify({ error: "Confira texto e data no nó Kore Dot." }))
    }
  })
  const custom = join(base(), "nodes")
  mkdirSync(custom, { recursive: true })
  writeFileSync(join(custom, "KoreDot.node.js"), dotNode)
  writeFileSync(join(custom, "KoreConnectors.node.js"), connectorNode)
  await new Promise<void>((ok, no) => {
    server.once("error", no)
    server.listen(0, "127.0.0.1", ok)
  })
  const addr = server.address()
  if (!addr || typeof addr === "string") throw Error("Falha na conexão do Dot.")
  return {
    close() {
      server.close()
      server.closeAllConnections()
    },
    env: {
      KORE_DOT_ENDPOINT: "http://127.0.0.1:" + addr.port + "/dot",
      KORE_DOT_KEY: key,
      N8N_CUSTOM_EXTENSIONS: custom,
    },
  }
}
async function launch() {
  if (child) {
    return label
  }
  const { bin, node } = await runtime()
  if (stopping) throw Error("Kore encerrado.")
  await new Promise<void>((ok, no) => {
    const server = createServer()
    server.once("error", () => no(Error("Porta 5689 em uso. Feche a instância anterior.")))
    server.listen(port, "127.0.0.1", () => server.close(() => ok()))
  })
  const pkg = JSON.parse(readFileSync(join(dirname(bin), "../package.json"), "utf8"))
  label = "n8n " + pkg.version
  const data = join(base(), "data-" + String(pkg.version).split(".")[0])
  mkdirSync(data, { recursive: true })
  const bridge = await dotBridge()
  const proc = spawn(node, [bin, "start"], {
    cwd: base(),
    windowsHide: true,
    stdio: ["ignore", "ignore", "pipe"],
    env: {
      ...environment(),
      ...bridge.env,
      PATH: dirname(node) + ";" + process.env.PATH,
      N8N_USER_FOLDER: data,
      N8N_HOST: "127.0.0.1",
      N8N_LISTEN_ADDRESS: "127.0.0.1",
      N8N_PORT: String(port),
      N8N_PROTOCOL: "http",
      N8N_EDITOR_BASE_URL: origin,
      N8N_RUNNERS_BROKER_PORT: "5690",
      N8N_DIAGNOSTICS_ENABLED: "false",
      N8N_SECURE_COOKIE: "false",
      N8N_PERSONALIZATION_ENABLED: "false",
      N8N_BLOCK_ENV_ACCESS_IN_NODE: "true",
    },
  })
  child = proc
  proc.stderr.resume()
  const reset = () => {
    bridge.close()
    if (child === proc) {
      pending = undefined
      exampleInstalled = false
      child = undefined
      for (const close of views.values()) close()
    }
  }
  proc.once("exit", reset)
  proc.once("error", reset)
  for (let i = 0; i < 360; i++) {
    await new Promise((ok) => setTimeout(ok, i < 32 ? 180 : 530))
    if (child !== proc) throw Error("n8n encerrou durante a inicialização. Confira a versão do Node e a porta 5690.")
    const res = await fetch(origin + "/healthz/readiness", {
      redirect: "error",
      signal: AbortSignal.timeout(900),
    }).catch(() => null)
    if (res?.ok && child === proc) return label
  }
  proc.kill()
  throw Error("O editor n8n demorou para iniciar.")
}
type Frame = { x: number; y: number; width: number; height: number }
const frames = new WeakMap<WebContents, Frame>()
const themes = new WeakMap<WebContents, string[]>()
const editors = new WeakMap<WebContents, { paint: () => void; resize: () => void; hide: () => void }>()
const requests = new WeakMap<WebContents, symbol>()

function show(sender: WebContents) {
  const win = BrowserWindow.fromWebContents(sender)
  if (!win || sender.isDestroyed()) throw Error("Janela indisponível.")
  const existing = editors.get(sender)
  if (existing) return existing.resize()
  const view = new WebContentsView({
    webPreferences: {
      partition: "persist:kore-workflows",
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
    },
  })
  const wc = view.webContents
  let styleKey = ""
  let revision = 0
  const paint = async () => {
    const colors = themes.get(sender)
    if (!colors || wc.isDestroyed() || !wc.getURL().startsWith(origin + "/")) return
    const current = ++revision
    try {
      const key = await wc.insertCSS(workflowStyle(colors), { cssOrigin: "user" })
      if (wc.isDestroyed()) return
      if (revision !== current) return await wc.removeInsertedCSS(key)
      const old = styleKey
      styleKey = key
      if (old) await wc.removeInsertedCSS(old)
    } catch {
      // Navigation can dispose of the document while the stylesheet is being installed.
    }
  }
  wc.on("dom-ready", () => {
    styleKey = ""
    void paint()
  })
  let attached = false
  const hide = () => {
    if (!attached || win.isDestroyed()) return
    attached = false
    win.contentView.removeChildView(view)
    if (!sender.isDestroyed()) sender.focus()
  }
  const resize = () => {
    const frame = frames.get(sender)
    if (!frame || !requests.has(sender) || win.isDestroyed() || sender.isDestroyed()) return hide()
    const { width, height } = win.getContentBounds()
    const scale = sender.getZoomFactor()
    const x = Math.ceil(frame.x * scale)
    const y = Math.ceil(frame.y * scale)
    const right = Math.min(width, Math.floor((frame.x + frame.width) * scale))
    const bottom = Math.min(height, Math.floor((frame.y + frame.height) * scale))
    if (right <= x || bottom <= y) return hide()
    view.setBounds({ x, y, width: right - x, height: bottom - y })
    if (!attached) {
      win.contentView.addChildView(view)
      attached = true
      wc.focus()
    }
  }
  const back = () => {
    if (!sender.isDestroyed()) sender.send("kore:workflow-back")
  }
  wc.on("before-input-event", (event, input) => {
    if (input.type === "keyDown" && input.alt && input.key === "ArrowLeft") {
      event.preventDefault()
      back()
    }
  })
  const close = () => {
    if (!views.delete(sender)) return
    win.removeListener("resize", resize)
    sender.removeListener("destroyed", close)
    sender.removeListener("did-start-loading", close)
    editors.delete(sender)
    if (attached) back()
    hide()
    if (!wc.isDestroyed()) wc.close()
  }
  editors.set(sender, { resize, hide, paint })
  wc.once("render-process-gone", close)
  views.set(sender, close)
  wc.on("will-navigate", (e, url) => {
    if (new URL(url).origin !== origin) e.preventDefault()
  })
  wc.setWindowOpenHandler(({ url }) =>
    /^https:\/\//.test(url) || url.startsWith(origin + "/")
      ? {
          action: "allow",
          overrideBrowserWindowOptions: {
            webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true },
          },
        }
      : { action: "deny" },
  )
  sender.once("destroyed", close)
  sender.once("did-start-loading", close)
  win.on("resize", resize)
  resize()
  return wc.loadURL(origin + "/home/workflows").catch(() => {
    close()
    throw Error("Falha ao abrir o editor.")
  })
}
export function registerWorkflows(read: AccountReader, accounts: () => string[]) {
  registerExchange()
  ipcMain.handle("kore:import-flow",({sender,senderFrame},definition:string)=>{
    if(senderFrame!==sender.mainFrame||typeof definition!=="string"||definition.length>500000)throw Error("Fluxo inválido.")
    return workflowRequest({action:"create",definition})
  })
  accountReader = read
  availableAccounts = accounts
  app.once("before-quit", () => {
    stopping = true
    child?.kill()
  })
  ipcMain.on("kore:workflow-theme", ({ sender }, colors: unknown) => {
    if (!Array.isArray(colors) || colors.length !== 8 || !colors.every(c => typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c))) return
    themes.set(sender, colors)
    editors.get(sender)?.paint()
  })
  ipcMain.on("kore:workflow-bounds", ({ sender }, frame: Frame) => {
    if (!frame || ![frame.x, frame.y, frame.width, frame.height].every(n => Number.isFinite(n) && n >= 0 && n < 100000)) return
    frames.set(sender, frame)
    editors.get(sender)?.resize()
  })
  ipcMain.handle("kore:workflow-close", ({ sender }) => {
    requests.delete(sender)
    frames.delete(sender)
    editors.get(sender)?.hide()
  })
  ipcMain.handle("kore:workflow-open", async ({ sender }) => {
    try {
      const ticket = Symbol()
      requests.set(sender, ticket)
      const title = await ready()
      if (sender.isDestroyed() || requests.get(sender) !== ticket) return {}
      if (!exampleInstalled) await installExample(join(base(), "data-3"), request).then(() => {exampleInstalled = true}).catch(() => {
        console.warn("Exemplo de WhatsApp indisponível. Nova tentativa na próxima abertura.")
      })
      if (sender.isDestroyed() || requests.get(sender) !== ticket) return {}
      await show(sender)
      return { title }
    } catch (e) {
      return { error: e instanceof Error ? e.message : "Falha ao abrir o n8n." }
    }
  })
}

function ready() {
  return (pending ??= launch()
    .then(async (title) => {
      await ensureIdentity()
      return title
    })
    .catch((error) => {
      pending = undefined
      throw error
    }))
}
let client: WebContentsView | undefined
async function request(path: string, method = "GET", payload?: unknown) {
  if (!client || client.webContents.isDestroyed()) {
    client = new WebContentsView({
      webPreferences: {
        partition: "persist:kore-workflows",
        sandbox: true,
        nodeIntegration: false,
        contextIsolation: true,
      },
    })
    await client.webContents.loadURL(origin + "/healthz")
    await client.webContents.executeJavaScript(
      "if(!localStorage.getItem('n8n-browserId'))localStorage.setItem('n8n-browserId',crypto.randomUUID())",
    )
  }
  const wc = client.webContents
  if (new URL(wc.getURL()).origin !== origin) throw Error("Sessão indisponível.")
  const code =
    "(async()=>{const r=await fetch(" +
    JSON.stringify("/rest/" + path) +
    ",{method:" +
    JSON.stringify(method) +
    ",headers:{'Content-Type':'application/json','browser-id':localStorage.getItem('n8n-browserId')||''},body:" +
    JSON.stringify(JSON.stringify(payload)) +
    "});return {status:r.status,json:await r.json().catch(()=>null)}})()"
  const result = await wc.executeJavaScript(code)
  if (result.status === 401 || result.status === 403)
    throw new LoginRequired("Abra a aba n8n e conclua o acesso à conta local.")
  if (result.status >= 400 || !result.json)
    throw Error("n8n " + result.status + " · " + String(result.json?.message || "Falha na operação").slice(0, 250))
  return result.json.data ?? result.json
}
class LoginRequired extends Error {}
async function ensureIdentity() {
  // Preserve an existing n8n owner and the active editor session.
  try {
    await request("login")
    return
  } catch (error) {
    if (!(error instanceof LoginRequired)) throw error
  }
  const file = join(base(), "data-3", "kore-identity.bin")
  const settings = await request("settings")
  const empty = settings.userManagement?.showSetupOnFirstLoad === true
  if (!empty && !existsSync(file)) return
  if (!safeStorage.isEncryptionAvailable()) throw Error("O cofre do Windows não está disponível para iniciar o n8n.")
  if (empty && !existsSync(file)) {
    const identity = { email: "kore-" + randomUUID() + "@example.invalid", password: randomUUID() + "A7!" }
    writeFileSync(file + ".new", safeStorage.encryptString(JSON.stringify(identity)), { mode: 0o600 })
    renameSync(file + ".new", file)
  }
  const { email, password } = JSON.parse(safeStorage.decryptString(readFileSync(file)))
  if (empty) {
    await request("owner/setup", "POST", { email, password, firstName: "Kore", lastName: "Desktop" })
  } else {
    try {
      await request("login", "POST", { emailOrLdapLoginId: email, password })
    } catch (e) {
      if (!(e instanceof LoginRequired)) throw e
    }
  }
}
type FlowNode = {
  id?: string
  name: string
  type: string
  parameters: Record<string, unknown>
  position: number[]
  credentials?: unknown
}
function sanitize(value: unknown) {
  return JSON.parse(
    JSON.stringify(value, (k, v) =>
      /password|secret|api.?key|token|authorization|headers|credentials|private.?key/i.test(k) ? undefined : v,
    ),
  )
}
let busy = false
export async function workflowRequest(q: import("@opencode/util/kore-connectors").WorkflowRequest) {
  if (busy) throw Error("Aguarde a operação n8n em andamento.")
  busy = true
  try {
    if (!["list", "get", "create", "update", "run", "status"].includes(q.action)) throw Error("Ação desconhecida.")
    if (!["list", "create"].includes(q.action) && (!q.id || !/^[\w-]{1,100}$/.test(q.id)))
      throw Error("Informe um ID válido.")
    await ready()
    if (q.action === "list") {
      const result = await request("workflows?take=100&skip=0")
      return result.map((w: any) => ({ id: w.id, name: w.name, active: w.active, versionId: w.versionId }))
    }
    if (q.action === "status") {
      const result = await request("executions/" + q.id)
      return {
        id: result.id,
        status: result.status,
        finished: result.finished,
        startedAt: result.startedAt,
        stoppedAt: result.stoppedAt,
      }
    }
    const path = "workflows/" + q.id
    const current = q.action === "create" ? null : await request(path)
    if (q.action === "get")
      return sanitize({
        id: current.id,
        name: current.name,
        versionId: current.versionId,
        active: current.active,
        nodes: current.nodes,
        connections: current.connections,
        settings: current.settings,
      })
    let def: any = {}
    if (q.action !== "run") {
      try {
        def = JSON.parse(q.definition || "")
      } catch {
        throw Error("Informe a definição JSON do fluxo.")
      }
      if (!def || Array.isArray(def) || typeof def !== "object") throw Error("Definição inválida.")
      if (current && (!q.versionId || q.versionId !== current.versionId))
        throw Error("A versão mudou. Consulte o fluxo novamente.")
    }
    const nodes: FlowNode[] = def.nodes ?? current?.nodes
    const name = def.name ?? current?.name
    if (
      typeof name !== "string" ||
      !name.trim() ||
      !Array.isArray(nodes) ||
      !nodes.length ||
      nodes.some((n) => !n.name || !n.type)
    )
      throw Error("Informe o nome e os nós do fluxo.")
    const trigger = nodes.find((n) => (q.trigger ? n.name === q.trigger : n.type === "n8n-nodes-base.manualTrigger"))
    if (q.action === "run" && !trigger) throw Error("Informe o nome do gatilho a executar.")
    const action = q.action === "create" ? "Criar" : q.action === "update" ? "Editar" : "Executar"
    const approval = await dialog.showMessageBox({
      type: "question",
      buttons: ["Cancelar", action],
      defaultId: 0,
      cancelId: 0,
      message: action + " fluxo no n8n · " + name,
      detail:
        "Dot solicita autorização para " +
        action.toLowerCase() +
        " este fluxo local." +
        (trigger && q.action === "run" ? "\nInício · " + trigger.name : "") +
        "\n\n" +
        nodes
          .map((n) => n.name + " · " + n.type)
          .join("\n")
          .slice(0, 2400),
    })
    if (approval.response !== 1) throw Error("Operação cancelada.")
    if (current && (await request(path)).versionId !== current.versionId)
      throw Error("Fluxo alterado durante a confirmação.")
    if (q.action === "run") return request(path + "/run", "POST", { triggerToStartFrom: { name: trigger!.name } })
    const body: Record<string, unknown> = { name }
    if (def.nodes)
      body.nodes = nodes.map((n) => {
        const old = current?.nodes.find(
          (v: FlowNode) => v.type === n.type && (n.id ? v.id === n.id : v.name === n.name),
        )
        return {
          ...n,
          id: n.id || old?.id || randomUUID(),
          ...(old?.credentials ? { credentials: old.credentials } : {}),
        }
      })
    if (def.connections || !current) body.connections = def.connections ?? {}
    if (def.settings || !current) body.settings = def.settings ?? {}
    if (current?.checksum) body.expectedChecksum = current.checksum
    const result = await request(current ? path : "workflows", current ? "PATCH" : "POST", body)
    return { id: result.id, name: result.name, versionId: result.versionId, active: result.active }
  } finally {
    busy = false
  }
}

