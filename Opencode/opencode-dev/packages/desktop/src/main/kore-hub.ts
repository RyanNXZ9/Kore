import { randomBytes } from "node:crypto"
import { createServer, type Server } from "node:http"
import { join } from "node:path"
import { BrowserWindow, dialog, ipcMain } from "electron"
import {
  addWatchedFolder,
  createApprovalPlan,
  decideApprovalStep,
  deleteMacro,
  deleteRule,
  enqueueTask,
  loadAutomationState,
  removeWatchedFolder,
  saveMacro,
  simulateIncomingEmail,
  updateTask,
  upsertRule,
  type KoreAutomationRule,
  type KoreMacroStep,
  type WatchedFolderMode,
} from "@opencode/util/kore-automation"
import {
  addAgendaEvent,
  githubRequest,
  loadConnectorsConfig,
  saveConnectorsConfig,
  type KoreConnectorsConfig,
} from "@opencode/util/kore-connectors"
import {
  buildMindMapFromText,
  compareItems,
  getDashboardData,
  getMemoryTimeline,
  parseCsvToChartData,
  saveDashboardLayout,
  type KoreDashboardLayout,
} from "@opencode/util/kore-viz"
import hubHtml from "./kore-hub.html?raw"
import { syncWatchedFolders } from "./kore-automation-runner"
import { closeDynamicIsland, loadIslandConfig, openDynamicIsland, setIslandTaskHint } from "./kore-island"

let hubWindow: BrowserWindow | null = null
let hubServer: Server | null = null
let hubPort = 0
let hubToken = ""

async function ensureHubServer(): Promise<string> {
  if (hubServer && hubPort > 0) {
    return `http://127.0.0.1:${hubPort}/?token=${hubToken}`
  }
  hubToken = randomBytes(16).toString("hex")
  hubServer = createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1")
    if (req.method === "GET" && url.pathname === "/") {
      if (url.searchParams.get("token") !== hubToken) {
        res.writeHead(403).end("Forbidden")
        return
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
      res.end(hubHtml)
      return
    }
    if (req.headers["x-hub-token"] !== hubToken) {
      res.writeHead(403).end(JSON.stringify({ ok: false, error: "Unauthorized" }))
      return
    }
    const readJson = async () => {
      const chunks: Buffer[] = []
      for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c))
      const raw = Buffer.concat(chunks).toString("utf8").trim()
      return raw ? JSON.parse(raw) : {}
    }
    res.setHeader("Content-Type", "application/json; charset=utf-8")
    try {
      if (url.pathname === "/island/status") {
        res.end(JSON.stringify(loadIslandConfig()))
        return
      }
      if (url.pathname === "/island/toggle") {
        const cur = loadIslandConfig().enabled
        const out = cur ? closeDynamicIsland() : await openDynamicIsland()
        res.end(JSON.stringify(out))
        return
      }
      if (url.pathname === "/dashboard") {
        res.end(JSON.stringify(await getDashboardData()))
        return
      }
      if (url.pathname === "/dashboard/layout") {
        const body = (await readJson()) as Partial<KoreDashboardLayout>
        res.end(JSON.stringify(saveDashboardLayout(body)))
        return
      }
      if (url.pathname === "/connectors") {
        res.end(JSON.stringify(loadConnectorsConfig()))
        return
      }
      if (url.pathname === "/connectors/save") {
        const body = (await readJson()) as Partial<KoreConnectorsConfig>
        res.end(JSON.stringify(saveConnectorsConfig(body)))
        return
      }
      if (url.pathname === "/connectors/agenda/add") {
        const body = (await readJson()) as { title: string; date: string }
        res.end(JSON.stringify(await addAgendaEvent(body)))
        return
      }
      if (url.pathname === "/connectors/github") {
        const body = (await readJson()) as {
          action: "whoami" | "repos" | "issues" | "pulls" | "notifications" | "create_issue"
          repo?: string
          title?: string
          body?: string
          limit?: number
        }
        res.end(JSON.stringify(await githubRequest(body)))
        return
      }
      if (url.pathname === "/automation") {
        res.end(JSON.stringify(loadAutomationState()))
        return
      }
      if (url.pathname === "/automation/rule/save") {
        const body = (await readJson()) as Omit<KoreAutomationRule, "id" | "createdAt" | "runCount"> & { id?: string }
        res.end(JSON.stringify(upsertRule(body)))
        return
      }
      if (url.pathname === "/automation/rule/delete") {
        const body = (await readJson()) as { id: string }
        res.end(JSON.stringify({ ok: deleteRule(body.id) }))
        return
      }
      if (url.pathname === "/automation/email-sim") {
        const body = (await readJson()) as { from: string; subject: string; body: string }
        res.end(JSON.stringify(await simulateIncomingEmail(body)))
        return
      }
      if (url.pathname === "/automation/folder/pick") {
        const picked = await dialog.showOpenDialog({ properties: ["openDirectory"] })
        res.end(JSON.stringify({ ok: !picked.canceled && Boolean(picked.filePaths[0]), path: picked.filePaths[0] || "" }))
        return
      }
      if (url.pathname === "/automation/folder/add") {
        const body = (await readJson()) as { path: string; mode: WatchedFolderMode }
        const folder = addWatchedFolder(body)
        syncWatchedFolders()
        res.end(JSON.stringify(folder))
        return
      }
      if (url.pathname === "/automation/folder/remove") {
        const body = (await readJson()) as { id: string }
        const ok = removeWatchedFolder(body.id)
        syncWatchedFolders()
        res.end(JSON.stringify({ ok }))
        return
      }
      if (url.pathname === "/automation/macro/save") {
        const body = (await readJson()) as {
          id?: string
          name: string
          description: string
          steps: Array<Omit<KoreMacroStep, "id"> & { id?: string }>
        }
        res.end(JSON.stringify(saveMacro(body)))
        return
      }
      if (url.pathname === "/automation/macro/delete") {
        const body = (await readJson()) as { id: string }
        res.end(JSON.stringify({ ok: deleteMacro(body.id) }))
        return
      }
      if (url.pathname === "/automation/macro/run") {
        const body = (await readJson()) as { id: string }
        const st = loadAutomationState()
        const macro = st.macros.find((m) => m.id === body.id)
        if (!macro) {
          res.end(JSON.stringify({ ok: false, error: "Roteiro não encontrado" }))
          return
        }
        const task = enqueueTask({ title: `Roteiro: ${macro.name}`, source: "macro", detail: "Executando..." })
        void (async () => {
          for (let i = 0; i < macro.steps.length; i++) {
            const pct = Math.round(((i + 1) / Math.max(1, macro.steps.length)) * 100)
            updateTask(task.id, { status: pct === 100 ? "done" : "running", progress: pct, detail: macro.steps[i]!.label })
            setIslandTaskHint(pct === 100 ? null : { id: task.id, title: macro.name, progress: pct })
            await new Promise((r) => setTimeout(r, 380))
          }
        })()
        res.end(JSON.stringify({ ok: true, taskId: task.id }))
        return
      }
      if (url.pathname === "/automation/task/enqueue") {
        const body = (await readJson()) as { title: string; detail?: string }
        const task = enqueueTask(body)
        void (async () => {
          for (const pct of [30, 65, 100]) {
            await new Promise((r) => setTimeout(r, 420))
            updateTask(task.id, { status: pct === 100 ? "done" : "running", progress: pct, detail: pct === 100 ? "Concluída." : `Em andamento (${pct}%)` })
            setIslandTaskHint(pct === 100 ? null : { id: task.id, title: task.title, progress: pct })
          }
        })()
        res.end(JSON.stringify(task))
        return
      }
      if (url.pathname === "/automation/approval/create") {
        const body = (await readJson()) as {
          title: string
          description: string
          steps: Array<{ title: string; action: string; detail: string }>
        }
        res.end(JSON.stringify(createApprovalPlan(body)))
        return
      }
      if (url.pathname === "/automation/approval/decide") {
        const body = (await readJson()) as { planId: string; stepId: string; decision: "approved" | "rejected"; note?: string }
        res.end(JSON.stringify(decideApprovalStep(body)))
        return
      }
      if (url.pathname === "/viz/csv") {
        const body = (await readJson()) as { csv: string }
        res.end(JSON.stringify(parseCsvToChartData(body.csv || "")))
        return
      }
      if (url.pathname === "/viz/compare") {
        const body = (await readJson()) as {
          items: Array<{ name: string; price?: string; score?: number; pros?: string[]; cons?: string[]; ticker?: string }>
        }
        res.end(JSON.stringify(await compareItems(body.items || [])))
        return
      }
      if (url.pathname === "/viz/mindmap") {
        const body = (await readJson()) as { text: string; title?: string }
        res.end(JSON.stringify(buildMindMapFromText(body.text || "", body.title)))
        return
      }
      if (url.pathname === "/memory/timeline") {
        res.end(JSON.stringify(getMemoryTimeline()))
        return
      }
      res.writeHead(404).end(JSON.stringify({ ok: false, error: "Not found" }))
    } catch (err) {
      res.writeHead(500).end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }))
    }
  })

  await new Promise<void>((resolve, reject) => {
    hubServer!.once("error", reject)
    hubServer!.listen(0, "127.0.0.1", () => {
      const addr = hubServer!.address()
      hubPort = typeof addr === "object" && addr ? addr.port : 0
      resolve()
    })
  })
  return `http://127.0.0.1:${hubPort}/?token=${hubToken}`
}

export async function openKoreHub(): Promise<void> {
  if (hubWindow && !hubWindow.isDestroyed()) {
    if (hubWindow.isMinimized()) hubWindow.restore()
    hubWindow.show()
    hubWindow.focus()
    return
  }
  const url = await ensureHubServer()
  hubWindow = new BrowserWindow({
    title: "Kore · Central",
    icon: join(process.resourcesPath, "icons", process.platform === "win32" ? "icon.ico" : "icon.png"),
    backgroundColor: "#0b0f17",
    width: 1280,
    height: 840,
    autoHideMenuBar: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  hubWindow.on("closed", () => {
    hubWindow = null
  })
  hubWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }))
  await hubWindow.loadURL(url)
}

export function registerKoreHubHandlers(): void {
  ipcMain.handle("kore:open-hub", () => openKoreHub())
}
