import { spawn } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs"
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

function resolveRunnableKoreExe(): string | null {
  const baseDir = koreBaseDir()
  const installedExe = join(baseDir, "Kore.exe")
  const bundled = findBundledKoreExe()

  // Sync bundled Kore.exe into %LOCALAPPDATA%\Kore\Kore.exe (Medium Mandatory Level)
  // so it always executes cleanly even when the app folder inherits a Low Integrity label.
  if (bundled) {
    try {
      mkdirSync(baseDir, { recursive: true })
      const needCopy =
        !existsSync(installedExe) || statSync(installedExe).size !== statSync(bundled).size
      if (needCopy) {
        copyFileSync(bundled, installedExe)
      }
      if (existsSync(installedExe)) return installedExe
    } catch {
      if (existsSync(installedExe)) return installedExe
      return bundled
    }
  }
  return existsSync(installedExe) ? installedExe : null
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
  if (await isPortOpen(DAEMON_HOST, DAEMON_PORT)) {
    return { ok: true, started: false, token: readDaemonToken() }
  }
  const exe = resolveRunnableKoreExe()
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
    for (let i = 0; i < 32; i++) {
      await new Promise((r) => setTimeout(r, 250))
      if (await isPortOpen(DAEMON_HOST, DAEMON_PORT)) {
        return { ok: true, started: true, token: readDaemonToken() }
      }
    }
    return {
      ok: false,
      started: true,
      error: "Motor Kore iniciado, mas porta 41990 não respondeu em 8s.",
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
