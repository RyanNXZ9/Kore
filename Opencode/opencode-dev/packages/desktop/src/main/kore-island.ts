import { randomBytes } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { createServer, type Server } from "node:http"
import { homedir } from "node:os"
import { join } from "node:path"
import { app, BrowserWindow, clipboard, desktopCapturer, ipcMain, screen } from "electron"
import { isRendererUrl } from "./windows/scheme"
import { agenda } from "@opencode/util/dots"
import islandHtml from "./kore-island.html?raw"
import { getNowPlaying, sendMediaControl } from "./media-bridge"

export interface KoreIslandConfig {
  enabled: boolean
  autoCapture: boolean
  modelOverride?: string
}

export interface KoreIslandTaskHint {
  id: string
  title: string
  progress: number
}

const DEFAULT_CONFIG: KoreIslandConfig = {
  enabled: false,
  autoCapture: true,
}

let islandWindow: BrowserWindow | null = null
let islandServer: Server | null = null
let islandPort = 0
let islandToken = ""
let currentTaskHint: KoreIslandTaskHint | null = null
const pendingQueries = new Map<
  string,
  {
    resolve: (value: { ok: boolean; answer?: string; model?: string; error?: string }) => void
    timer: NodeJS.Timeout
  }
>()

function koreDataDir(): string {
  if (process.platform === "win32") {
    return join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "Kore")
  }
  return join(process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "Kore")
}

function configPath(): string {
  return join(koreDataDir(), "island.json")
}

export function loadIslandConfig(): KoreIslandConfig {
  try {
    const file = configPath()
    if (!existsSync(file)) return { ...DEFAULT_CONFIG }
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<KoreIslandConfig>
    return {
      enabled: Boolean(parsed.enabled),
      autoCapture: parsed.autoCapture !== false,
      modelOverride: typeof parsed.modelOverride === "string" ? parsed.modelOverride : undefined,
    }
  } catch {
    return { ...DEFAULT_CONFIG }
  }
}

export function saveIslandConfig(patch: Partial<KoreIslandConfig>): KoreIslandConfig {
  const next: KoreIslandConfig = { ...loadIslandConfig(), ...patch }
  mkdirSync(koreDataDir(), { recursive: true })
  writeFileSync(configPath(), JSON.stringify(next, null, 2) + "\n", { mode: 0o600 })
  return next
}

export function setIslandTaskHint(task: KoreIslandTaskHint | null): void {
  currentTaskHint = task
}

export async function capturePrimaryScreen(): Promise<{
  ok: boolean
  dataUrl?: string
  width?: number
  height?: number
  timestamp: string
  error?: string
}> {
  const wasVisible = Boolean(islandWindow && !islandWindow.isDestroyed() && islandWindow.isVisible())
  try {
    if (wasVisible && islandWindow) {
      // Usa hide()/showInactive() em vez de setOpacity(), pois setOpacity no Windows quebra a transparência per-pixel DWM.
      islandWindow.hide()
      await new Promise((r) => setTimeout(r, 90))
    }
    const primary = screen.getPrimaryDisplay()
    const width = Math.min(1600, Math.max(800, primary.size.width))
    const height = Math.min(900, Math.max(450, primary.size.height))
    const sources = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: { width, height },
    })
    const source = sources[0]
    if (!source) {
      return { ok: false, timestamp: new Date().toISOString(), error: "Nenhuma tela disponível para captura." }
    }
    const img = source.thumbnail
    const size = img.getSize()
    return {
      ok: true,
      dataUrl: img.toDataURL(),
      width: size.width,
      height: size.height,
      timestamp: new Date().toISOString(),
    }
  } catch (err) {
    return {
      ok: false,
      timestamp: new Date().toISOString(),
      error: err instanceof Error ? err.message : String(err),
    }
  } finally {
    if (wasVisible && islandWindow && !islandWindow.isDestroyed()) {
      islandWindow.showInactive()
    }
  }
}

export async function askIslandVision(input: {
  prompt: string
  imageDataUrl?: string
}): Promise<{ ok: boolean; answer?: string; model?: string; error?: string }> {
  const prompt = input.prompt?.trim()
  if (!prompt) return { ok: false, error: "Informe uma pergunta." }

  // Sempre usa o modelo ativo do usuário dentro da janela principal do Kore (evita erro de provedor sem saldo)
  const main = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w !== islandWindow && isRendererUrl(w.webContents.getURL()))
  if (!main) {
    return { ok: false, error: "Abra a janela principal do Kore para responder com seu modelo ativo." }
  }

  const requestId = randomBytes(12).toString("hex")
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingQueries.delete(requestId)
      resolve({ ok: false, error: "Tempo limite aguardando resposta do modelo ativo." })
    }, 120_000)

    pendingQueries.set(requestId, { resolve, timer })
    main.webContents.send("kore:island-run-query", {
      requestId,
      prompt,
      imageDataUrl: input.imageDataUrl || "",
    })
  })
}

function buildRoundedShape(width: number, height: number, radius: number): Electron.Rectangle[] {
  const w = Math.max(2, Math.round(width))
  const h = Math.max(2, Math.round(height))
  const r = Math.min(Math.round(radius), Math.floor(w / 2), Math.floor(h / 2))
  if (r <= 1) return [{ x: 0, y: 0, width: w, height: h }]
  const rects: Electron.Rectangle[] = []
  for (let y = 0; y < r; y++) {
    const dy = r - y - 0.5
    const dx = Math.max(0, Math.floor(r - Math.sqrt(Math.max(0, r * r - dy * dy))))
    const rw = w - dx * 2
    if (rw > 0) rects.push({ x: dx, y, width: rw, height: 1 })
  }
  const midH = h - r * 2
  if (midH > 0) rects.push({ x: 0, y: r, width: w, height: midH })
  for (let y = h - r; y < h; y++) {
    const dy = y - (h - r) + 0.5
    const dx = Math.max(0, Math.floor(r - Math.sqrt(Math.max(0, r * r - dy * dy))))
    const rw = w - dx * 2
    if (rw > 0) rects.push({ x: dx, y, width: rw, height: 1 })
  }
  return rects
}

function positionIsland(width: number, height: number, radius: number): void {
  if (!islandWindow || islandWindow.isDestroyed()) return
  const display = screen.getPrimaryDisplay()
  const w = Math.round(width)
  const h = Math.round(height)
  const x = Math.round(display.workArea.x + (display.workArea.width - w) / 2)
  const y = Math.round(display.workArea.y + 8)
  islandWindow.setBounds({ x, y, width: w, height: h }, false)
  try {
    islandWindow.setShape(buildRoundedShape(w, h, radius))
  } catch {}
}

function forwardToMainChat(payload: { prompt: string; imageDataUrl?: string }): void {
  const targets = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && w !== islandWindow && isRendererUrl(w.webContents.getURL()))
  const main = targets[0]
  if (!main) return
  if (main.isMinimized()) main.restore()
  main.show()
  main.focus()
  main.webContents.send("kore:island-to-chat", payload)
}

async function ensureIslandServer(): Promise<string> {
  if (islandServer && islandPort > 0) {
    return `http://127.0.0.1:${islandPort}/?token=${islandToken}`
  }
  islandToken = randomBytes(16).toString("hex")
  islandServer = createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1")
    if (req.method === "GET" && url.pathname === "/") {
      if (url.searchParams.get("token") !== islandToken) {
        res.writeHead(403).end("Forbidden")
        return
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
      res.end(islandHtml)
      return
    }
    if (req.method === "GET" && url.pathname === "/logo.png") {
      const candidates = [
        join(process.resourcesPath || "", "icons", "icon.png"),
        join(app.getAppPath(), "resources", "icons", "icon.png"),
      ]
      const found = candidates.find((p) => p && existsSync(p))
      if (found) {
        res.writeHead(200, { "Content-Type": "image/png" })
        res.end(readFileSync(found))
      } else {
        res.writeHead(404).end()
      }
      return
    }
    if (req.headers["x-island-token"] !== islandToken) {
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
      if (url.pathname === "/status") {
        const media = await getNowPlaying().catch(() => null)
        res.end(JSON.stringify({ ok: true, activeTask: currentTaskHint, media }))
        return
      }
      if (url.pathname === "/media") {
        const body = (await readJson()) as { action?: "prev" | "toggle" | "next" }
        const ok = body.action ? await sendMediaControl(body.action) : false
        await new Promise((r) => setTimeout(r, 250))
        const media = await getNowPlaying().catch(() => null)
        res.end(JSON.stringify({ ok, media }))
        return
      }
      if (url.pathname === "/quick-note") {
        const body = (await readJson()) as { text?: string }
        const clipText = await Promise.resolve(clipboard.readText())
        const rawText = (body.text || clipText || "").trim()
        if (!rawText) {
          res.end(JSON.stringify({ ok: false, error: "Digite algo ou copie um texto para salvar no Dot." }))
          return
        }
        await agenda({ action: "add", kind: "note", text: rawText.slice(0, 600) })
        res.end(JSON.stringify({ ok: true, saved: rawText.slice(0, 80) }))
        return
      }
      if (url.pathname === "/clipboard") {
        const clipText = await Promise.resolve(clipboard.readText())
        res.end(JSON.stringify({ ok: true, text: clipText.slice(0, 3000) }))
        return
      }
      if (url.pathname === "/resize") {
        const body = (await readJson()) as {
          expanded?: boolean
          hasImage?: boolean
          hasAnswer?: boolean
          hasMedia?: boolean
          height?: number
        }
        if (!body.expanded) {
          positionIsland(226, 36, 18)
        } else {
          const fallbackH =
            216 + (body.hasMedia ? 56 : 0) + (body.hasImage ? 144 : 0) + (body.hasAnswer ? 160 : 0)
          const h =
            typeof body.height === "number" && body.height >= 160 && body.height <= 680
              ? Math.ceil(body.height)
              : fallbackH
          positionIsland(452, h, 24)
        }
        res.end(JSON.stringify({ ok: true }))
        return
      }
      if (url.pathname === "/capture") {
        const shot = await capturePrimaryScreen()
        res.end(JSON.stringify(shot))
        return
      }
      if (url.pathname === "/ask") {
        const body = (await readJson()) as { prompt?: string; imageDataUrl?: string }
        const out = await askIslandVision({ prompt: body.prompt || "", imageDataUrl: body.imageDataUrl })
        res.end(JSON.stringify(out))
        return
      }
      if (url.pathname === "/send-to-chat") {
        const body = (await readJson()) as { prompt?: string; imageDataUrl?: string }
        forwardToMainChat({ prompt: body.prompt || "", imageDataUrl: body.imageDataUrl })
        res.end(JSON.stringify({ ok: true }))
        return
      }
      res.writeHead(404).end(JSON.stringify({ ok: false, error: "Not found" }))
    } catch (err) {
      res.writeHead(500).end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }))
    }
  })

  await new Promise<void>((resolve, reject) => {
    islandServer!.once("error", reject)
    islandServer!.listen(0, "127.0.0.1", () => {
      const addr = islandServer!.address()
      islandPort = typeof addr === "object" && addr ? addr.port : 0
      resolve()
    })
  })

  return `http://127.0.0.1:${islandPort}/?token=${islandToken}`
}

export async function openDynamicIsland(): Promise<{ ok: boolean; enabled: boolean; error?: string }> {
  saveIslandConfig({ enabled: true })
  if (islandWindow && !islandWindow.isDestroyed()) {
    islandWindow.showInactive()
    return { ok: true, enabled: true }
  }
  try {
    const url = await ensureIslandServer()
    const display = screen.getPrimaryDisplay()
    const width = 226
    const height = 36
    const x = Math.round(display.workArea.x + (display.workArea.width - width) / 2)
    const y = Math.round(display.workArea.y + 8)

    islandWindow = new BrowserWindow({
      title: "Kore Dynamic Island",
      x,
      y,
      width,
      height,
      frame: false,
      transparent: true,
      backgroundColor: "#00000000",
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      hasShadow: false,
      focusable: true,
      show: false,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    })
    islandWindow.setAlwaysOnTop(true, "screen-saver")
    islandWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    try {
      islandWindow.setShape(buildRoundedShape(width, height, 18))
    } catch {}
    islandWindow.on("closed", () => {
      islandWindow = null
    })
    await islandWindow.loadURL(url)
    if (islandWindow && !islandWindow.isDestroyed()) {
      islandWindow.showInactive()
    }
    return { ok: true, enabled: true }
  } catch (err) {
    saveIslandConfig({ enabled: false })
    return { ok: false, enabled: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export function closeDynamicIsland(): { ok: boolean; enabled: boolean } {
  saveIslandConfig({ enabled: false })
  if (islandWindow && !islandWindow.isDestroyed()) {
    islandWindow.close()
    islandWindow = null
  }
  return { ok: true, enabled: false }
}

export function registerKoreIslandHandlers(): void {
  ipcMain.handle("kore:island-status", () => ({
    ...loadIslandConfig(),
    visible: Boolean(islandWindow && !islandWindow.isDestroyed() && islandWindow.isVisible()),
    activeTask: currentTaskHint,
  }))
  ipcMain.handle("kore:island-toggle", async (_, enabled?: boolean) => {
    const current = loadIslandConfig().enabled
    const target = typeof enabled === "boolean" ? enabled : !current
    return target ? openDynamicIsland() : closeDynamicIsland()
  })
  ipcMain.handle("kore:island-capture", () => capturePrimaryScreen())
  ipcMain.handle("kore:island-ask", (_, input: { prompt: string; imageDataUrl?: string }) => askIslandVision(input))
  ipcMain.handle(
    "kore:island-query-result",
    ({sender}, payload: { requestId: string; ok: boolean; answer?: string; model?: string; error?: string }) => {
      if(!isRendererUrl(sender.getURL()))return
      const entry = pendingQueries.get(payload.requestId)
      if (!entry) return
      clearTimeout(entry.timer)
      pendingQueries.delete(payload.requestId)
      entry.resolve({ ok: payload.ok, answer: payload.answer, model: payload.model, error: payload.error })
    },
  )

  // Se o usuário deixou a Dynamic Island ativada na última sessão, reabre suavemente quando o app estiver pronto.
  const cfg = loadIslandConfig()
  if (cfg.enabled) {
    void app.whenReady().then(() => {
      setTimeout(() => void openDynamicIsland().catch(() => {}), 1500)
    })
  }
}
