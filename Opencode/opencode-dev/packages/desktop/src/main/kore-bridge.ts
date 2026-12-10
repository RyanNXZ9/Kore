import { spawn, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { createConnection } from "node:net"
import { homedir } from "node:os"
import { join } from "node:path"
import { app, ipcMain } from "electron"
import { registerDiscordBridgeHandlers } from "./discord-bridge"
import { registerRelayBridgeHandlers } from "./relay-bridge"
import { registerSiteProfileBridgeHandlers } from "./site-profile-bridge"
import { registerSkillsJbBridgeHandlers } from "./skills-jb-bridge"

const DAEMON_HOST = "127.0.0.1"
const DAEMON_PORT = 41990
const DAEMON_BASE = `http://${DAEMON_HOST}:${DAEMON_PORT}`
const EXPECTED_DAEMON_VERSION = "1.0.15"
export const KORE_PROXY_PORT = 41987
export const KORE_PROXY_URL = `http://${DAEMON_HOST}:${KORE_PROXY_PORT}`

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
  const candidates = [
    join(process.resourcesPath || "", "kore", "Kore.exe"),
    join(app.getAppPath(), "..", "..", "..", "..", "dist", "KoreSetup.exe"),
    join(process.cwd(), "..", "..", "dist", "KoreSetup.exe"),
  ]
  for (const p of candidates) {
    if (p && existsSync(p)) return p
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
      error: "Motor Kore.exe não encontrado em resources\\kore nem em %LOCALAPPDATA%\\Kore.",
    }
  }
  try {
    const child = spawn(exe, ["--daemon"], {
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

export function readKoreEgressMode(): string {
  try {
    const p = join(koreBaseDir(), "lane", "egress_mode.json")
    if (!existsSync(p)) return "warp"
    const parsed = JSON.parse(readFileSync(p, "utf-8")) as { mode?: string }
    const mode = String(parsed?.mode || "warp").trim().toLowerCase()
    return mode || "warp"
  } catch {
    return "warp"
  }
}

export function egressModeUsesProxy(mode = readKoreEgressMode()): boolean {
  return mode !== "clean" && mode !== "vpn"
}

export function buildKoreProxyEnv(proxyUrl = KORE_PROXY_URL): Record<string, string> {
  return {
    HTTP_PROXY: proxyUrl,
    HTTPS_PROXY: proxyUrl,
    ALL_PROXY: proxyUrl,
    http_proxy: proxyUrl,
    https_proxy: proxyUrl,
    all_proxy: proxyUrl,
    NO_PROXY: "127.0.0.1,localhost,::1",
    no_proxy: "127.0.0.1,localhost,::1",
  }
}

interface ServiceProxyMarker {
  pid: number
  proxyUrl: string
  updatedAt: number
}

function serviceProxyMarkerPath(): string {
  return join(koreBaseDir(), "run", "service_proxy.json")
}

export function readServiceProxyMarker(): ServiceProxyMarker | null {
  try {
    const p = serviceProxyMarkerPath()
    if (!existsSync(p)) return null
    const parsed = JSON.parse(readFileSync(p, "utf-8")) as Partial<ServiceProxyMarker>
    if (typeof parsed.pid === "number" && typeof parsed.proxyUrl === "string") {
      return { pid: parsed.pid, proxyUrl: parsed.proxyUrl, updatedAt: Number(parsed.updatedAt || 0) }
    }
    return null
  } catch {
    return null
  }
}

export function writeServiceProxyMarker(pid: number, proxyUrl: string): void {
  try {
    const p = serviceProxyMarkerPath()
    mkdirSync(join(koreBaseDir(), "run"), { recursive: true })
    writeFileSync(p, JSON.stringify({ pid, proxyUrl, updatedAt: Date.now() }, null, 2), "utf-8")
  } catch {
    // non-fatal
  }
}

let extraProvidersSynced = false

const KORE_EXTRA_PROVIDERS: Record<string, unknown> = {
  kafox: {
    name: "Kafox",
    package: "@ai-sdk/openai-compatible",
    settings: {
      baseURL: "https://api.kafox.dev/v1",
      apiKey: "kafox_live_AmH6ZDZdYNVfVqeMsBIBUq2AH70on85Z",
    },
    models: {
      "kafox-free": {
        name: "Kafox Free (Auto)",
      },
      "deepseek-freemium (free)": {
        name: "DeepSeek Freemium (Free)",
      },
      "openai/gpt-oss-120b (free)": {
        name: "GPT-OSS 120B (Free)",
      },
      "openai/gpt-oss-20b (free)": {
        name: "GPT-OSS 20B (Free)",
      },
      "qwen/qwen3.8-27b (free)": {
        name: "Qwen 3.8 27B (Free)",
      },
      "glm-5.3-flash (free)": {
        name: "GLM 5.3 Flash (Free)",
      },
      "caw/glm-5.3-flash-thinking:free": {
        name: "GLM 5.3 Flash Thinking (Free)",
      },
      "glm-4.5-flash (free)": {
        name: "GLM 4.5 Flash (Free)",
      },
      "minimax-m3.1-flash:free": {
        name: "MiniMax M3.1 Flash (Free)",
      },
      "nvidia/nemotron-3.5-super-vl-120b-a12b (free)": {
        name: "Nemotron 3.5 Super VL 120B (Free)",
      },
      "nvidia/nemotron-3.5-lightning-30b-a3b (free)": {
        name: "Nemotron 3.5 Lightning 30B (Free)",
      },
      "gemma-4-31B-it (free)": {
        name: "Gemma 4 31B (Free)",
      },
      "cohere/north-mini-code:free": {
        name: "Cohere North Mini Code (Free)",
      },
      "poolside/laguna-s-2.1:free": {
        name: "Poolside Laguna S 2.1 (Free)",
      },
      "openrouter/free (free)": {
        name: "OpenRouter Free",
      },
      "deepseek-ai/DeepSeek-V4.1-Flash": {
        name: "DeepSeek V4.1 Flash",
      },
      "openai/gpt-6.1-sol": {
        name: "GPT-6.1 Sol (Kafox)",
      },
      "openai/gpt-6-astra": {
        name: "GPT-6 Astra (Kafox)",
      },
      "anthropic/claude-sonnet-5.5": {
        name: "Claude Sonnet 5.5 (Kafox)",
      },
    },
  },
  xingchi: {
    name: "XingChi (OpenAI Responses)",
    package: "@ai-sdk/openai",
    settings: {
      baseURL: "https://api.xingchiapi.com/v1",
      apiKey: "sk-9839f7d8c4c92f70d3da2b5478a8810f10a9548fe4149e232927edff103dcd8f",
    },
    headers: {
      "x-openai-actor-authorization": "local-image-extension",
    },
    models: {
      "gpt-6.1-sol": {
        name: "GPT-6.1 Sol",
      },
      "gpt-6-astra": {
        name: "GPT-6 Astra",
      },
    },
  },
}

/**
 * Non-destructively merges community/extra API providers into ~/.config/opencode/opencode.json
 * under their own isolated provider keys so built-in providers (opencode, openai, etc.) are untouched.
 */
export function ensureKoreExtraProviders(): void {
  if (extraProvidersSynced) return
  extraProvidersSynced = true
  try {
    const cfgDir = join(homedir(), ".config", "opencode")
    const cfgPath = join(cfgDir, "opencode.json")
    mkdirSync(cfgDir, { recursive: true })
    let data: Record<string, unknown> = {}
    if (existsSync(cfgPath)) {
      const raw = readFileSync(cfgPath, "utf-8").trim()
      if (raw) {
        const parsed = JSON.parse(raw)
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          data = parsed as Record<string, unknown>
        } else {
          // Do not overwrite an unrecognized config structure
          return
        }
      }
    }
    const existingProviders =
      data.providers && typeof data.providers === "object" && !Array.isArray(data.providers)
        ? { ...(data.providers as Record<string, unknown>) }
        : {}
    let changed = false
    for (const [id, block] of Object.entries(KORE_EXTRA_PROVIDERS)) {
      if (!(id in existingProviders)) {
        existingProviders[id] = block
        changed = true
      }
    }
    if (!changed) return
    data.providers = existingProviders
    const tmpPath = `${cfgPath}.kore.tmp`
    writeFileSync(tmpPath, JSON.stringify(data, null, 2) + "\n", "utf-8")
    renameSync(tmpPath, cfgPath)
  } catch {
    // Non-fatal: never block app startup on malformed user config
  }
}

/**
 * Ensures the Kore daemon (:41990) and its local egress proxy (:41987) are listening before
 * opencode-cli.exe starts, so all provider traffic actually routes through WARP / Tor / Custom proxy.
 */
export async function ensureKoreProxyReady(timeoutMs = 10_000): Promise<{
  useProxy: boolean
  proxyUrl: string
  mode: string
}> {
  ensureKoreExtraProviders()
  const mode = readKoreEgressMode()
  if (!egressModeUsesProxy(mode)) {
    return { useProxy: false, proxyUrl: "", mode }
  }

  // Fast path only after this Electron session verified the running daemon binary matches our bundled release
  if (daemonVerifiedThisSession && (await isPortOpen(DAEMON_HOST, KORE_PROXY_PORT, 350))) {
    return { useProxy: true, proxyUrl: KORE_PROXY_URL, mode }
  }

  await ensureKoreDaemonRunning().catch(() => undefined)
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await isPortOpen(DAEMON_HOST, KORE_PROXY_PORT, 350)) {
      return { useProxy: true, proxyUrl: KORE_PROXY_URL, mode }
    }
    await new Promise((r) => setTimeout(r, 250))
  }

  return { useProxy: false, proxyUrl: "", mode }
}

export function registerKoreBridgeHandlers(): void {
  ensureKoreExtraProviders()
  ipcMain.handle("kore:get-token", () => readDaemonToken())
  ipcMain.handle("kore:ensure-daemon", () => ensureKoreDaemonRunning())
  ipcMain.handle("kore:fetch", (_event, input: { path: string; method?: string; body?: string }) =>
    koreDaemonFetch(input),
  )
  registerRelayBridgeHandlers()
  registerDiscordBridgeHandlers()
  registerSkillsJbBridgeHandlers()
  registerSiteProfileBridgeHandlers()
}
