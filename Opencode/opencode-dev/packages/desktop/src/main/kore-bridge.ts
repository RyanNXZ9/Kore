import { registerStudio } from "./kore-studio"
import { listOffers } from "./kore-offers"
import { spawn, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs"
import { createConnection } from "node:net"
import { homedir } from "node:os"
import { join } from "node:path"
import { app, ipcMain } from "electron"
import { openGraph } from "@opencode/util/kore-graph"
import { dotProfile } from "@opencode/util/dot-profile"
import { saveProvider, listModels } from "./kore-ai"
import brainSource from "./kore-brain.js?raw"
import mapView from "./kore-map.html?raw"
import graphHtml from "../../../util/src/kore-graph.html?raw"
import { registerDiscordBridgeHandlers } from "./discord-bridge"
import { registerDotCloud, resetDotCloud, dotSignedIn } from "./dot-cloud"
import { registerSkynet, closeSkynet } from "./kore-skynet"
import { registerSiteProfileBridgeHandlers, fetchSessionUser } from "./site-profile-bridge"
import { registerSkillsJbBridgeHandlers } from "./skills-jb-bridge"
import { registerKoreIslandHandlers } from "./kore-island"
import { registerKoreAutomationHandlers } from "./kore-automation-runner"
import { registerKoreHubHandlers } from "./kore-hub"
import { registerKoreLocalModelsHandlers } from "./kore-local-models"
import { registerKoreDevHandlers } from "./kore-dev"
import { registerKoreDotPersonalHandlers } from "./kore-dot-personal"
import { registerKoreCreateHandlers } from "./kore-create"

const DAEMON_HOST = "127.0.0.1"
const DAEMON_PORT = 41990
const DAEMON_BASE = `http://${DAEMON_HOST}:${DAEMON_PORT}`
const EXPECTED_DAEMON_VERSION = import.meta.env.OPENCODE_VERSION || "1.0.19"

let cachedBundledHash: { path: string; sha256: string } | null = null
let daemonVerifiedThisSession = false

function fileSha256(filePath: string): string {
  try {
    const buf = readFileSync(filePath)
    return createHash("sha256").update(buf).digest("hex")
  } catch {
    return ""
  }
}

function bundledSha256(bundledPath: string): string {
  if (cachedBundledHash && cachedBundledHash.path === bundledPath && cachedBundledHash.sha256) {
    return cachedBundledHash.sha256
  }
  const sha256 = fileSha256(bundledPath)
  if (sha256) cachedBundledHash = { path: bundledPath, sha256 }
  return sha256
}

function koreBaseDir(): string {
  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local")
    return join(localAppData, "Kore")
  }
  return join(homedir(), ".local", "share", "Kore")
}

function findBundledKoreExe(): string | null {
  if (process.platform !== "win32") return null
  const candidates = [
    join(process.resourcesPath || "", "kore", "Kore.exe"),
    join(app.getAppPath(), "..", "..", "..", "..", "dist", "KoreEngine.exe"),
    join(process.cwd(), "..", "..", "dist", "KoreEngine.exe"),
  ]
  for (const p of candidates) {
    if (p && existsSync(p)) return p
  }
  return null
}

/** No Linux/Nix o daemon é o wrapper `kore-daemon` do perfil, não um Kore.exe. */
function findDaemonCommand(): string | null {
  if (process.platform === "win32") {
    return findBundledKoreExe() || (existsSync(join(koreBaseDir(), "Kore.exe")) ? join(koreBaseDir(), "Kore.exe") : null)
  }
  const candidates = [
    join(homedir(), ".nix-profile", "bin", "kore-daemon"),
    "/run/current-system/sw/bin/kore-daemon",
  ]
  for (const dir of (process.env.PATH || "").split(":")) {
    if (dir) candidates.push(join(dir, "kore-daemon"))
  }
  for (const p of candidates) {
    if (existsSync(p)) return p
  }
  return null
}

async function stopInstalledDaemonProcesses(installedExe: string): Promise<void> {
  const tok = readDaemonToken()
  if (await isPortOpen(DAEMON_HOST, DAEMON_PORT, 300)) {
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" }
      if (tok) headers["X-Kore-Token"] = tok
      await fetch(`${DAEMON_BASE}/api/shutdown`, {
        method: "POST",
        headers,
        body: "{}",
        signal: AbortSignal.timeout(1200),
      })
    } catch {
      // Fall through to targeted process cleanup
    }
  }
  if (process.platform === "win32" && existsSync(installedExe)) {
    try {
      const escaped = installedExe.replace(/'/g, "''")
      const ps = `Get-CimInstance Win32_Process -Filter "Name='Kore.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.ExecutablePath -ieq '${escaped}' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`
      spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", ps], {
        windowsHide: true,
        timeout: 4000,
      })
    } catch {
      // Ignore cleanup errors
    }
  }
}

async function probeRunningDaemonVersion(): Promise<string> {
  try {
    const tok = readDaemonToken()
    const headers: Record<string, string> = {}
    if (tok) headers["X-Kore-Token"] = tok
    const res = await fetch(`${DAEMON_BASE}/health`, {
      headers,
      signal: AbortSignal.timeout(1200),
    })
    if (!res.ok) return ""
    const data = (await res.json()) as { version?: string }
    return typeof data?.version === "string" ? data.version.trim() : ""
  } catch {
    return ""
  }
}

async function resolveAndUpgradeRunnableKoreExe(portOpen: boolean): Promise<{ exe: string | null; restarted: boolean }> {
  if (process.platform !== "win32") {
    // Não existe binário empacotado para substituir: o wrapper do perfil Nix/XDG é a fonte.
    return { exe: findDaemonCommand(), restarted: false }
  }
  const baseDir = koreBaseDir()
  const installedExe = join(baseDir, "Kore.exe")
  const bundled = findBundledKoreExe()

  if (!bundled) {
    return { exe: existsSync(installedExe) ? installedExe : null, restarted: false }
  }

  mkdirSync(baseDir, { recursive: true })
  const wantHash = bundledSha256(bundled)
  const haveHash = existsSync(installedExe) ? fileSha256(installedExe) : ""
  const binaryDiffers = Boolean(wantHash && wantHash !== haveHash)
  let versionDiffers = false
  if (!binaryDiffers && portOpen && !daemonVerifiedThisSession) {
    const liveVer = await probeRunningDaemonVersion()
    if (liveVer && liveVer !== EXPECTED_DAEMON_VERSION) {
      versionDiffers = true
    }
  }

  if (!binaryDiffers && !versionDiffers && existsSync(installedExe)) {
    return { exe: installedExe, restarted: false }
  }

  await stopInstalledDaemonProcesses(installedExe)
  for (let i = 0; i < 10; i++) {
    try {
      copyFileSync(bundled, installedExe)
      return { exe: installedExe, restarted: true }
    } catch {
      await new Promise((r) => setTimeout(r, 250))
    }
  }
  return { exe: existsSync(installedExe) ? installedExe : bundled, restarted: true }
}

function readDaemonToken(): string {
  try {
    const p = join(koreBaseDir(), "run", "daemon.token")
    if (!existsSync(p)) return ""
    return readFileSync(p, "utf-8").trim()
  } catch {
    return ""
  }
}

function isPortOpen(host: string, port: number, timeoutMs = 400): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = createConnection({ host, port })
    const done = (ok: boolean) => {
      sock.removeAllListeners()
      sock.destroy()
      resolve(ok)
    }
    sock.setTimeout(timeoutMs)
    sock.once("connect", () => done(true))
    sock.once("timeout", () => done(false))
    sock.once("error", () => done(false))
  })
}

export async function ensureKoreDaemonRunning(): Promise<{
  ok: boolean
  started: boolean
  token?: string
  error?: string
}> {
  const portAlreadyOpen = await isPortOpen(DAEMON_HOST, DAEMON_PORT)
  if (portAlreadyOpen && daemonVerifiedThisSession) {
    return { ok: true, started: false, token: readDaemonToken() }
  }

  const { exe, restarted } = await resolveAndUpgradeRunnableKoreExe(portAlreadyOpen)
  if (!restarted && portAlreadyOpen) {
    daemonVerifiedThisSession = true
    return { ok: true, started: false, token: readDaemonToken() }
  }

  if (!exe) {
    return {
      ok: false,
      started: false,
      error: process.platform === "win32"
        ? "Motor Kore.exe não encontrado em resources\\kore nem em %LOCALAPPDATA%\\Kore."
        : "Motor kore-daemon não encontrado no PATH, ~/.nix-profile/bin nem /run/current-system/sw/bin.",
    }
  }
  try {
    // No Linux o wrapper kore-daemon já inclui --daemon; no Windows o .exe precisa do argumento.
    const args = process.platform === "win32" ? ["--daemon"] : []
    const child = spawn(exe, args, {
      env: process.platform === "win32"
        ? { ...process.env, KORE_DESKTOP_CLI: join(process.resourcesPath, "kore-cli.exe") }
        : process.env,
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    })
    child.unref()
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 250))
      if (await isPortOpen(DAEMON_HOST, DAEMON_PORT)) {
        daemonVerifiedThisSession = true
        return { ok: true, started: true, token: readDaemonToken() }
      }
    }
    return {
      ok: false,
      started: true,
      error: "Motor Kore iniciado, mas porta 41990 não respondeu em 10s.",
    }
  } catch (err) {
    return { ok: false, started: false, error: err instanceof Error ? err.message : String(err) }
  }
}

async function koreDaemonFetch(input: {
  path: string
  method?: string
  body?: string
}): Promise<{ ok: boolean; status: number; text: string }> {
  const method = (input.method || "GET").toUpperCase()
  const url = `${DAEMON_BASE}${input.path}`

  const doRequest = async () => {
    const headers: Record<string, string> = {}
    const tok = readDaemonToken()
    if (tok) headers["X-Kore-Token"] = tok
    if (input.body !== undefined) headers["Content-Type"] = "application/json"
    const res = await fetch(url, { method, headers, body: input.body })
    const text = await res.text()
    return { ok: res.ok, status: res.status, text }
  }

  try {
    const first = await doRequest()
    if (first.status === 403) {
      return await doRequest()
    }
    return first
  } catch {
    const booted = await ensureKoreDaemonRunning()
    if (!booted.ok) {
      return {
        ok: false,
        status: 503,
        text: JSON.stringify({ ok: false, error: booted.error || "Serviço Kore offline." }),
      }
    }
    return await doRequest()
  }
}

export function registerKoreBridgeHandlers(): void {
  ipcMain.handle("kore:dot-profile", (_, profile) => dotProfile(profile))
  ipcMain.handle("kore:dot-directory", () => {
    const directory = join(koreBaseDir(), "Dot")
    mkdirSync(directory, {recursive:true})
    return directory
  })
  ipcMain.handle("kore:ai-provider", (_, input) => saveProvider(input))
  ipcMain.handle("kore:ai-offers", () => listOffers())
  ipcMain.handle("kore:ai-models", (_, url) => listModels(url))
  const maps = new Map<number, Awaited<ReturnType<typeof openGraph>>>()
  ipcMain.handle("kore:open-graph", async ({sender}, directory?: string) => {
    const url = new URL(sender.getURL())
    const parent = url.protocol === "oc:" ? "oc://renderer" : url.origin
    const id=sender.id
    const map = mapView.replace("/* KORE_BRAIN_RENDERER */", () => brainSource)
    const graph = await openGraph(graphHtml.replace("</html>", () => map + "</html>"), undefined, directory, parent)
    if(sender.isDestroyed()){graph.close();return}
    if(!maps.has(id))sender.once("destroyed",()=>{maps.get(id)?.close();maps.delete(id)})
    maps.get(id)?.close()
    maps.set(id,graph)
    return graph.url
  })
  ipcMain.handle("kore:close-graph", ({sender},url:string) => {
    const graph=maps.get(sender.id)
    if(graph?.url===url)graph.close()
  })
  ipcMain.handle("kore:get-token", () => readDaemonToken())
  ipcMain.handle("kore:ensure-daemon", () => ensureKoreDaemonRunning())
  ipcMain.handle("kore:fetch", (_event, input: { path: string; method?: string; body?: string }) =>
    koreDaemonFetch(input),
  )
  registerDiscordBridgeHandlers()
  registerSkillsJbBridgeHandlers()
  registerSkynet(fetchSessionUser)
  registerDotCloud()
  registerSiteProfileBridgeHandlers(() => { resetDotCloud(); closeSkynet() },dotSignedIn,async()=>{
    const res=await koreDaemonFetch({path:"/usage/stats"})
    if(!res.ok)return 0
    const stats=JSON.parse(res.text)
    return stats.totals?.total??stats.total_tokens??0
  })
  registerStudio()
  registerKoreIslandHandlers()
  registerKoreAutomationHandlers()
  registerKoreHubHandlers()
  registerKoreLocalModelsHandlers()
  registerKoreDevHandlers()
  registerKoreDotPersonalHandlers()
  registerKoreCreateHandlers()
}
