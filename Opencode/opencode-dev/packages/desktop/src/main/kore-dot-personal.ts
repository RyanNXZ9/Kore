import { execFile } from "node:child_process"
import { randomBytes } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { createServer, type Server } from "node:http"
import { join } from "node:path"
import { promisify } from "node:util"
import { BrowserWindow, ipcMain, screen } from "electron"
import { dotProfile } from "@opencode/util/dot-profile"
import {
  composeMorningBriefing,
  deleteVisualMemory,
  formatPersonalityPrompt,
  isSensitiveWindow,
  learnFromUserMessage,
  loadBriefingConfig,
  loadPersonality,
  loadRoutines,
  loadVisualMemory,
  observeActivity,
  recordVisualMemory,
  saveBriefingConfig,
  savePersonality,
  saveRoutines,
  saveVisualMemoryConfig,
  searchVisualMemory,
  type DotPersonalityProfile,
} from "@opencode/util/dot-personal"
import { upsertAppTrigger, upsertSchedule } from "@opencode/util/kore-automation"
import { listEmails } from "@opencode/util/kore-connectors"
import { graphRoot } from "@opencode/util/kore-store"
import { getDashboardData } from "@opencode/util/kore-viz"
import companionHtml from "./kore-companion.html?raw"
import { askIslandVision, capturePrimaryScreen } from "./kore-island"
import { getNowPlaying } from "./media-bridge"

const execFileAsync = promisify(execFile)

interface CompanionConfig {
  enabled: boolean
  walk: boolean
}

let companionWin: BrowserWindow | null = null
let companionServer: Server | null = null
let companionPort = 0
let companionToken = ""
let walkPaused = false
let walkDir = 1
let companionExpanded = false
let currentReaction = ""
let currentActivity = "na área de trabalho"
let loopsStarted = false
let lastObservedAppKey = ""

function companionConfigFile(): string {
  return join(graphRoot(), "dot-personal", "companion.json")
}

function loadCompanionConfig(): CompanionConfig {
  try {
    const f = companionConfigFile()
    if (!existsSync(f)) return { enabled: false, walk: true }
    const parsed = JSON.parse(readFileSync(f, "utf8")) as Partial<CompanionConfig>
    return { enabled: Boolean(parsed.enabled), walk: parsed.walk !== false }
  } catch {
    return { enabled: false, walk: true }
  }
}

function saveCompanionConfig(patch: Partial<CompanionConfig>): CompanionConfig {
  const next: CompanionConfig = { ...loadCompanionConfig(), ...patch }
  const dir = join(graphRoot(), "dot-personal")
  mkdirSync(dir, { recursive: true })
  writeFileSync(companionConfigFile(), JSON.stringify(next, null, 2) + "\n", "utf8")
  return next
}

const fgWindowScript = `
Add-Type -TypeDefinition 'using System; using System.Text; using System.Runtime.InteropServices; public class KDWin { [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid); [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max); }'
$h = [KDWin]::GetForegroundWindow()
$pid = 0
[void][KDWin]::GetWindowThreadProcessId($h, [ref]$pid)
$sb = New-Object System.Text.StringBuilder 260
[void][KDWin]::GetWindowText($h, $sb, 260)
$proc = if ($pid -gt 0) { (Get-Process -Id $pid -ErrorAction SilentlyContinue).ProcessName } else { "" }
Write-Output "$proc|$($sb.ToString())"
`

async function getActiveWindowInfo(): Promise<{ appName: string; windowTitle: string }> {
  if (process.platform !== "win32") return { appName: "", windowTitle: "" }
  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(fgWindowScript, "utf16le").toString("base64")],
      { windowsHide: true, timeout: 3500 },
    )
    const line = stdout.trim()
    const idx = line.indexOf("|")
    if (idx === -1) return { appName: line, windowTitle: "" }
    return {
      appName: line.slice(0, idx).trim(),
      windowTitle: line.slice(idx + 1).trim(),
    }
  } catch {
    return { appName: "", windowTitle: "" }
  }
}

function reactionForActivity(appName: string, mediaTitle?: string): { activity: string; reaction?: string } {
  if (mediaTitle) {
    return { activity: `ouvindo ${mediaTitle.slice(0, 28)}`, reaction: `♪ Curtindo ${mediaTitle.slice(0, 34)}` }
  }
  const low = appName.toLowerCase()
  if (/^(code|cursor|devenv|idea64|pycharm64|webstorm64|zed)$/.test(low)) {
    return { activity: `programando (${appName})`, reaction: "Foco no código! Se travar, clica em mim." }
  }
  if (/^(windowsterminal|powershell|pwsh|cmd|wt)$/.test(low)) {
    return { activity: "no terminal", reaction: "De olho nos comandos do terminal." }
  }
  if (/^(chrome|msedge|firefox|brave|arc|opera)$/.test(low)) {
    return { activity: "navegando", reaction: "Quer que eu resuma o que está na tela?" }
  }
  if (/^(figma|photoshop|blender|canva)$/.test(low)) {
    return { activity: `criando (${appName})` }
  }
  return { activity: "na área de trabalho" }
}

function resizeCompanionWindow(opts: { expanded: boolean; hasAnswer?: boolean; hasBubble?: boolean }) {
  if (!companionWin || companionWin.isDestroyed()) return
  companionExpanded = opts.expanded
  const oldBounds = companionWin.getBounds()
  const bottomY = oldBounds.y + oldBounds.height
  const centerX = oldBounds.x + Math.round(oldBounds.width / 2)

  let width = 88
  let height = 84
  if (opts.expanded) {
    width = 306
    height = opts.hasAnswer ? 330 : 210
  } else if (opts.hasBubble) {
    width = 256
    height = 148
  }

  const area = screen.getPrimaryDisplay().workArea
  const x = Math.max(area.x + 4, Math.min(area.x + area.width - width - 4, centerX - Math.round(width / 2)))
  const y = Math.max(area.y + 4, Math.min(area.y + area.height - height, bottomY - height))
  companionWin.setBounds({ x, y, width, height }, false)
}

async function ensureCompanionServer(): Promise<string> {
  if (companionServer && companionPort > 0) {
    return `http://127.0.0.1:${companionPort}/?token=${companionToken}`
  }
  companionToken = randomBytes(16).toString("hex")
  companionServer = createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1")
    if (req.method === "GET" && url.pathname === "/") {
      if (url.searchParams.get("token") !== companionToken) {
        res.writeHead(403).end("Forbidden")
        return
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
      res.end(companionHtml)
      return
    }
    if (req.headers["x-companion-token"] !== companionToken) {
      res.writeHead(403).end(JSON.stringify({ ok: false }))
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
        const prof = await dotProfile().catch(() => ({ name: "Dot", avatar: 0 }))
        const cfg = loadCompanionConfig()
        const walking = Boolean(cfg.walk && !walkPaused && !companionExpanded)
        res.end(
          JSON.stringify({
            ok: true,
            name: prof.name,
            avatar: prof.avatar,
            walking,
            activity: currentActivity,
            reaction: currentReaction,
          }),
        )
        return
      }
      if (url.pathname === "/resize") {
        const body = await readJson()
        resizeCompanionWindow({
          expanded: Boolean(body.expanded),
          hasAnswer: Boolean(body.hasAnswer),
          hasBubble: Boolean(body.hasBubble),
        })
        walkPaused = Boolean(body.expanded)
        res.end(JSON.stringify({ ok: true }))
        return
      }
      if (url.pathname === "/pause-walk") {
        const body = await readJson()
        walkPaused = Boolean(body.paused)
        res.end(JSON.stringify({ ok: true }))
        return
      }
      if (url.pathname === "/move") {
        const body = await readJson()
        if (companionWin && !companionWin.isDestroyed()) {
          const b = companionWin.getBounds()
          const area = screen.getPrimaryDisplay().workArea
          const nx = Math.max(area.x, Math.min(area.x + area.width - b.width, b.x + Number(body.dx || 0)))
          const ny = Math.max(area.y, Math.min(area.y + area.height - b.height, b.y + Number(body.dy || 0)))
          companionWin.setPosition(Math.round(nx), Math.round(ny), false)
        }
        res.end(JSON.stringify({ ok: true }))
        return
      }
      if (url.pathname === "/close") {
        closeCompanionWindow()
        res.end(JSON.stringify({ ok: true }))
        return
      }
      if (url.pathname === "/ask") {
        const body = await readJson()
        const rawPrompt = String(body.prompt || "").trim()
        if (!rawPrompt) {
          res.end(JSON.stringify({ ok: false, error: "Digite uma mensagem." }))
          return
        }
        // Learn user conversational style automatically
        const currentPers = await loadPersonality()
        const updatedPers = learnFromUserMessage(currentPers, rawPrompt)
        await savePersonality(updatedPers)
        const persBlock = formatPersonalityPrompt(updatedPers)

        let imageDataUrl: string | undefined
        if (body.includeScreen) {
          if (companionWin && !companionWin.isDestroyed()) companionWin.hide()
          await new Promise((r) => setTimeout(r, 70))
          const shot = await capturePrimaryScreen()
          if (companionWin && !companionWin.isDestroyed()) companionWin.showInactive()
          if (shot.ok && shot.dataUrl) imageDataUrl = shot.dataUrl
        }
        const ans = await askIslandVision({
          prompt: `${persBlock}\n\n[Dot Companion na área de trabalho] ${rawPrompt}`,
          imageDataUrl,
        })
        res.end(JSON.stringify(ans))
        return
      }
      res.writeHead(404).end(JSON.stringify({ ok: false }))
    } catch (err) {
      res.writeHead(500).end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }))
    }
  })

  await new Promise<void>((resolve, reject) => {
    companionServer!.once("error", reject)
    companionServer!.listen(0, "127.0.0.1", () => {
      const addr = companionServer!.address()
      companionPort = typeof addr === "object" && addr ? addr.port : 0
      resolve()
    })
  })
  return `http://127.0.0.1:${companionPort}/?token=${companionToken}`
}

async function openCompanionWindow(): Promise<{ ok: boolean; enabled: boolean; error?: string }> {
  saveCompanionConfig({ enabled: true })
  if (companionWin && !companionWin.isDestroyed()) {
    companionWin.showInactive()
    return { ok: true, enabled: true }
  }
  try {
    const url = await ensureCompanionServer()
    const area = screen.getPrimaryDisplay().workArea
    const width = 88
    const height = 84
    const x = Math.round(area.x + area.width - width - 48)
    const y = Math.round(area.y + area.height - height - 8)

    companionWin = new BrowserWindow({
      title: "Dot Companion",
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
    companionWin.setAlwaysOnTop(true, "screen-saver")
    companionWin.once("ready-to-show", () => {
      if (companionWin && !companionWin.isDestroyed()) companionWin.showInactive()
    })
    companionWin.on("closed", () => {
      companionWin = null
    })
    await companionWin.loadURL(url)
    return { ok: true, enabled: true }
  } catch (err) {
    return { ok: false, enabled: false, error: err instanceof Error ? err.message : String(err) }
  }
}

function closeCompanionWindow(): { ok: boolean; enabled: boolean } {
  saveCompanionConfig({ enabled: false })
  if (companionWin && !companionWin.isDestroyed()) {
    companionWin.close()
  }
  companionWin = null
  return { ok: true, enabled: false }
}

function startPersonalLoops() {
  if (loopsStarted) return
  loopsStarted = true

  // 1. Companion walking loop across the desktop workArea
  setInterval(() => {
    if (!companionWin || companionWin.isDestroyed()) return
    const cfg = loadCompanionConfig()
    if (!cfg.walk || walkPaused || companionExpanded) return
    const b = companionWin.getBounds()
    const area = screen.getPrimaryDisplay().workArea
    const step = 3 * walkDir
    let nx = b.x + step
    const minX = area.x + 24
    const maxX = area.x + area.width - b.width - 24
    if (nx <= minX) {
      nx = minX
      walkDir = 1
    } else if (nx >= maxX) {
      nx = maxX
      walkDir = -1
    }
    companionWin.setPosition(Math.round(nx), b.y, false)
  }, 110)

  // 2. Activity reaction + Smart Routines observer + Opt-in Visual Memory collector
  let lastVisualTs = 0
  setInterval(async () => {
    try {
      const [{ appName, windowTitle }, media, vmem, routines] = await Promise.all([
        getActiveWindowInfo(),
        getNowPlaying().catch(() => null),
        loadVisualMemory(),
        loadRoutines(),
      ])

      const react = reactionForActivity(appName, media?.title)
      currentActivity = react.activity
      if (react.reaction && appName && appName.toLowerCase() !== "kore") {
        currentReaction = react.reaction
      }

      // Observe recurring habits at most once per (app, hour) slot
      if (routines.enabled && appName && appName.toLowerCase() !== "kore") {
        const hourKey = `${appName.toLowerCase()}-${new Date().toISOString().slice(0, 13)}`
        if (hourKey !== lastObservedAppKey) {
          lastObservedAppKey = hourKey
          const nextRoutines = observeActivity(routines, { kind: "app", target: appName })
          await saveRoutines(nextRoutines)
        }
      }

      // Opt-in Visual Memory snapshot
      const nowMs = Date.now()
      if (
        vmem.config.enabled &&
        nowMs - lastVisualTs >= vmem.config.intervalSec * 1000 &&
        (appName || windowTitle) &&
        !isSensitiveWindow(appName, windowTitle)
      ) {
        lastVisualTs = nowMs
        const shot = await capturePrimaryScreen()
        if (shot.ok && shot.dataUrl) {
          const tags = [appName, ...windowTitle.split(/[\s\-—|·:]+/).filter((w) => w.length >= 4)].slice(0, 8)
          await recordVisualMemory({
            appName: appName || "Tela",
            windowTitle: windowTitle || "Área de trabalho",
            summary: `${appName ? appName + " — " : ""}${windowTitle || "Captura automática"}`,
            tags,
            thumbnailDataUrl: shot.dataUrl,
          })
        }
      }
    } catch {
      // Silent background loop
    }
  }, 12000)

  if (loadCompanionConfig().enabled) {
    setTimeout(() => void openCompanionWindow(), 1800)
  }
}

async function buildLiveMorningBriefing() {
  const [prof, dash, emailRes, cfg] = await Promise.all([
    dotProfile().catch(() => ({ name: "Dot", avatar: 0 })),
    getDashboardData().catch(() => null),
    listEmails({ limit: 6 }).catch(() => ({ messages: [] })),
    loadBriefingConfig(),
  ])
  const briefing = composeMorningBriefing({
    assistantName: prof.name,
    weather: dash?.weather?.ok
      ? { city: dash.weather.city, tempC: dash.weather.tempC, feelsLikeC: dash.weather.feelsLikeC }
      : undefined,
    agenda: dash?.agenda?.map((a) => ({ title: a.title, date: a.date })) ?? [],
    emails: cfg.includeEmails ? (emailRes.messages ?? []).map((e) => ({ from: e.from, subject: e.subject })) : [],
    tasks: dash?.tasks ?? [],
    news: cfg.includeNews ? dash?.news?.map((n) => ({ title: n.title, link: n.link })) ?? [] : [],
  })
  return { config: cfg, briefing }
}

export function registerKoreDotPersonalHandlers(): void {
  startPersonalLoops()

  ipcMain.handle("kore:dot-personal", async (_event, input: Record<string, any>) => {
    const action = String(input?.action || "state")

    if (action === "state") {
      const [prof, visualMemory, routines, briefingConfig, personality] = await Promise.all([
        dotProfile().catch(() => ({ name: "Dot", avatar: 0 })),
        loadVisualMemory(),
        loadRoutines(),
        loadBriefingConfig(),
        loadPersonality(),
      ])
      const compCfg = loadCompanionConfig()
      return {
        ok: true,
        profile: prof,
        companion: {
          ...compCfg,
          visible: Boolean(companionWin && !companionWin.isDestroyed()),
          activity: currentActivity,
        },
        visualMemory,
        routines,
        briefingConfig,
        personality,
        personalityPrompt: formatPersonalityPrompt(personality),
      }
    }

    // 1. Dot Companion
    if (action === "companion.toggle") {
      const enable = typeof input.enabled === "boolean" ? input.enabled : !loadCompanionConfig().enabled
      if (typeof input.walk === "boolean") saveCompanionConfig({ walk: input.walk })
      const res = enable ? await openCompanionWindow() : closeCompanionWindow()
      return { ...res, companion: { ...loadCompanionConfig(), visible: res.enabled } }
    }
    if (action === "companion.walk") {
      const cfg = saveCompanionConfig({ walk: Boolean(input.walk) })
      return { ok: true, companion: { ...cfg, visible: Boolean(companionWin && !companionWin.isDestroyed()) } }
    }
    if (action === "companion.say") {
      currentReaction = String(input.text || "").trim().slice(0, 140)
      return { ok: true }
    }

    // 2. Memória Visual (Opt-in)
    if (action === "visual.toggle") {
      const state = await saveVisualMemoryConfig({
        enabled: Boolean(input.enabled),
        ...(input.intervalSec ? { intervalSec: Number(input.intervalSec) } : {}),
      })
      return { ok: true, visualMemory: state }
    }
    if (action === "visual.capture") {
      const [{ appName, windowTitle }, shot] = await Promise.all([getActiveWindowInfo(), capturePrimaryScreen()])
      if (!shot.ok || !shot.dataUrl) {
        return { ok: false, error: shot.error || "Não foi possível capturar a tela." }
      }
      const note = String(input.note || "").trim()
      const tags = [
        appName,
        ...note.split(/\s+/),
        ...windowTitle.split(/[\s\-—|·:]+/).filter((w) => w.length >= 4),
      ].filter(Boolean)
      const res = await recordVisualMemory(
        {
          appName: appName || "Tela",
          windowTitle: windowTitle || "Captura manual",
          summary: note || `${appName ? appName + " — " : ""}${windowTitle || "Tela salva manualmente"}`,
          tags,
          thumbnailDataUrl: shot.dataUrl,
        },
        undefined,
        true,
      )
      if (!res.saved && res.reason === "sensitive_window") {
        return { ok: false, error: "Janela sensível detectada (senha/banco/anônima) — captura bloqueada por privacidade." }
      }
      return { ok: true, visualMemory: res.state }
    }
    if (action === "visual.search") {
      const state = await loadVisualMemory()
      const hits = searchVisualMemory(state.entries, String(input.query || ""), Number(input.limit) || 8)
      return { ok: true, hits }
    }
    if (action === "visual.delete") {
      const state = await deleteVisualMemory(input.id ? String(input.id) : undefined)
      return { ok: true, visualMemory: state }
    }

    // 3. Rotinas Inteligentes
    if (action === "routines.toggle") {
      const cur = await loadRoutines()
      const saved = await saveRoutines({ ...cur, enabled: Boolean(input.enabled) })
      return { ok: true, routines: saved }
    }
    if (action === "routines.observe") {
      const cur = await loadRoutines()
      const next = observeActivity(cur, {
        kind: input.kind === "app" ? "app" : "topic",
        target: String(input.target || ""),
      })
      const saved = await saveRoutines(next)
      return { ok: true, routines: saved }
    }
    if (action === "routines.accept") {
      const id = String(input.id || "")
      const cur = await loadRoutines()
      const sug = cur.suggestions.find((s) => s.id === id)
      if (!sug) throw Error("Sugestão não encontrada.")
      if (sug.kind === "app_trigger" && sug.payload.processName) {
        upsertAppTrigger({
          name: sug.payload.name,
          enabled: true,
          processName: sug.payload.processName,
          action: sug.payload.action === "pomodoro" ? "pomodoro" : "notify",
          payload: sug.title,
        })
      } else {
        upsertSchedule({
          name: sug.payload.name,
          enabled: true,
          frequency: "daily",
          time: sug.payload.time || "09:00",
          targetType: "dot_reminder",
          payload: sug.title,
        })
      }
      cur.suggestions = cur.suggestions.map((s) => (s.id === id ? { ...s, accepted: true } : s))
      const saved = await saveRoutines(cur)
      return { ok: true, routines: saved }
    }
    if (action === "routines.dismiss") {
      const id = String(input.id || "")
      const cur = await loadRoutines()
      cur.suggestions = cur.suggestions.filter((s) => s.id !== id)
      const saved = await saveRoutines(cur)
      return { ok: true, routines: saved }
    }

    // 4. Briefing Matinal
    if (action === "briefing.get") {
      const { config, briefing } = await buildLiveMorningBriefing()
      if (input.markShown) {
        const today = new Date().toISOString().slice(0, 10)
        const updatedCfg = await saveBriefingConfig({ lastShownDate: today })
        return { ok: true, config: updatedCfg, briefing }
      }
      return { ok: true, config, briefing }
    }
    if (action === "briefing.config") {
      const updated = await saveBriefingConfig(input.patch || {})
      return { ok: true, config: updated }
    }

    // 5. Personalidade Adaptativa
    if (action === "personality.save") {
      const saved = await savePersonality((input.patch || {}) as Partial<DotPersonalityProfile>)
      return { ok: true, personality: saved, personalityPrompt: formatPersonalityPrompt(saved) }
    }
    if (action === "personality.learn") {
      const cur = await loadPersonality()
      const next = learnFromUserMessage(cur, String(input.message || ""))
      const saved = await savePersonality(next)
      return { ok: true, personality: saved, personalityPrompt: formatPersonalityPrompt(saved) }
    }

    throw Error(`Ação dot-personal desconhecida: ${action}`)
  })
}
