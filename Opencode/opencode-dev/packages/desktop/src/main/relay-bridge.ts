import { spawn, spawnSync, type ChildProcess } from "node:child_process"
import { randomBytes } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { createConnection } from "node:net"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { app, ipcMain } from "electron"

export interface RelayStartOptions {
  port?: number
  maxAttempts?: number
  rotateTimeoutMs?: number
  handoff?: "none" | "antigravity"
  windowTitle?: string
  dryRun?: boolean
}

const DEFAULT_RELAY_PORT = 47821

let managedProc: ChildProcess | null = null
let managedPid = 0
let managedPort = DEFAULT_RELAY_PORT

function koreDataDir(): string {
  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local")
    return join(localAppData, "Kore")
  }
  return join(homedir(), ".local", "share", "Kore")
}

function relayTokenPath(): string {
  return join(koreDataDir(), "run", "relay.token")
}

function ensureRelayTokenOnDisk(): string {
  const target = relayTokenPath()
  try {
    if (existsSync(target)) {
      const existing = readFileSync(target, "utf8").trim()
      if (existing.length >= 24) return existing
    }
  } catch {
    // Regenerate below
  }
  const fresh = randomBytes(32).toString("base64url")
  try {
    mkdirSync(dirname(target), { recursive: true })
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`
    writeFileSync(tmp, `${fresh}\n`, "utf8")
    renameSync(tmp, target)
  } catch {
    // Return token even if write fails
  }
  return fresh
}

function findRelayEntry(): string | null {
  const candidates = [
    join(process.resourcesPath || "", "kore-relay", "src", "index.ts"),
    join(app.getAppPath(), "..", "..", "kore-relay", "src", "index.ts"),
    join(app.getAppPath(), "..", "..", "..", "kore-relay", "src", "index.ts"),
    join(process.cwd(), "kore-relay", "src", "index.ts"),
    join(process.cwd(), "..", "..", "kore-relay", "src", "index.ts"),
  ]
  for (const p of candidates) {
    if (p && existsSync(p)) return p
  }
  return null
}

function findBunBinary(): string | null {
  const direct = [
    process.env.BUN_BIN || "",
    join(homedir(), ".bun", "bin", process.platform === "win32" ? "bun.exe" : "bun"),
    process.platform === "win32" ? join(process.env.APPDATA || "", "npm", "bun.exe") : "",
  ]
  for (const p of direct) {
    if (p && existsSync(p)) return p
  }
  try {
    const cmd = process.platform === "win32" ? "where" : "which"
    const res = spawnSync(cmd, ["bun"], { encoding: "utf8", timeout: 2000, windowsHide: true })
    if (res.status === 0 && res.stdout) {
      const lines = res.stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
      const exe = lines.find((l) => l.toLowerCase().endsWith(".exe")) ?? lines[0]
      if (exe && existsSync(exe)) return exe
    }
  } catch {
    // Not on PATH
  }
  return null
}

function isPortOpen(port: number, timeoutMs = 350): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = createConnection({ host: "127.0.0.1", port })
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

async function probeRelayHealth(port: number): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(800) })
    if (!res.ok) return false
    const data = (await res.json()) as { ok?: boolean }
    return data.ok === true
  } catch {
    return false
  }
}

async function startRelay(opts: RelayStartOptions = {}) {
  const port = Math.max(1024, Math.min(65535, Math.floor(opts.port || DEFAULT_RELAY_PORT)))
  if (await probeRelayHealth(port)) {
    managedPort = port
    return { ok: true, pid: managedPid || 0, port, alreadyRunning: true }
  }
  if (await isPortOpen(port)) {
    return { ok: false, error: "port_occupied", detail: `Porta ${port} já está ocupada por outro processo.` }
  }

  const entry = findRelayEntry()
  const bunBin = findBunBinary()
  if (!entry || !bunBin) {
    return {
      ok: false,
      error: "relay_unavailable",
      detail: !entry ? "Script kore-relay/src/index.ts não encontrado." : "Runtime Bun não encontrado neste host.",
    }
  }

  ensureRelayTokenOnDisk()
  const args = [
    entry,
    "--no-exit-when-idle",
    "--port",
    String(port),
    "--max-attempts",
    String(Math.max(1, Math.min(20, Math.floor(opts.maxAttempts ?? 6)))),
    "--rotate-timeout-ms",
    String(Math.max(5000, Math.min(300_000, Math.floor(opts.rotateTimeoutMs ?? 90_000)))),
    "--handoff",
    opts.handoff === "none" ? "none" : "antigravity",
    "--window-title",
    (opts.windowTitle || "antigravity").trim() || "antigravity",
  ]
  if (opts.dryRun) args.push("--dry-run")

  try {
    const useShell = process.platform === "win32" && /\.(cmd|bat|ps1)$/i.test(bunBin)
    const child = spawn(bunBin, args, {
      stdio: "ignore",
      windowsHide: true,
      shell: useShell,
    })
    managedProc = child
    managedPid = child.pid ?? 0
    managedPort = port
    child.once("exit", () => {
      if (managedProc === child) {
        managedProc = null
        managedPid = 0
      }
    })

    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 250))
      if (await probeRelayHealth(port)) {
        return { ok: true, pid: managedPid, port, alreadyRunning: false }
      }
      if (child.exitCode !== null) {
        return { ok: false, error: "relay_exited", detail: `Relay encerrou ao iniciar (código ${child.exitCode}).` }
      }
    }
    return { ok: false, error: "relay_timeout", detail: `Relay não respondeu em 127.0.0.1:${port} em 5s.` }
  } catch (err) {
    return { ok: false, error: "relay_spawn_failed", detail: err instanceof Error ? err.message : String(err) }
  }
}

async function stopRelay(port = managedPort || DEFAULT_RELAY_PORT) {
  const tok = ensureRelayTokenOnDisk()
  try {
    await fetch(`http://127.0.0.1:${port}/stop`, {
      method: "POST",
      headers: { "X-Kore-Relay": tok },
      signal: AbortSignal.timeout(1500),
    })
  } catch {
    // Fall through to process termination if managed
  }

  for (let i = 0; i < 8; i++) {
    if (!(await probeRelayHealth(port))) break
    await new Promise((r) => setTimeout(r, 200))
  }

  if (managedProc && managedProc.exitCode === null) {
    try {
      managedProc.kill("SIGTERM")
    } catch {
      // Ignore kill error
    }
  }
  managedProc = null
  managedPid = 0
  return { ok: true }
}

async function readRelayStatus(port = managedPort || DEFAULT_RELAY_PORT) {
  const available = Boolean(findRelayEntry() && findBunBinary())
  try {
    const res = await fetch(`http://127.0.0.1:${port}/status`, { signal: AbortSignal.timeout(1200) })
    if (!res.ok) return { ok: false, running: false, available, managedPid, port }
    const data = (await res.json()) as Record<string, unknown>
    return { ...data, ok: true, running: true, available, managedPid, port }
  } catch {
    return { ok: false, running: false, available, managedPid, port }
  }
}

async function postRelayLimit(input: { port?: number; id?: string; reason: string; prompt?: string }) {
  const port = input.port || managedPort || DEFAULT_RELAY_PORT
  const tok = ensureRelayTokenOnDisk()
  try {
    const res = await fetch(`http://127.0.0.1:${port}/limit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Kore-Relay": tok },
      body: JSON.stringify({ id: input.id, reason: input.reason, prompt: input.prompt }),
      signal: AbortSignal.timeout(1500),
    })
    const text = await res.text()
    return { ok: res.ok, status: res.status, text }
  } catch (err) {
    return { ok: false, status: 503, text: JSON.stringify({ ok: false, error: String(err) }) }
  }
}

async function testRelayHandoff(input: { port?: number; reason?: string; prompt?: string; windowTitle?: string; handoff?: string }) {
  const port = input.port || managedPort || DEFAULT_RELAY_PORT
  const tok = ensureRelayTokenOnDisk()
  try {
    const res = await fetch(`http://127.0.0.1:${port}/test-handoff`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Kore-Relay": tok },
      body: JSON.stringify({ reason: input.reason, prompt: input.prompt }),
      signal: AbortSignal.timeout(2000),
    })
    if (res.ok) return (await res.json()) as Record<string, unknown>
  } catch {
    // Fallback local preview when relay is stopped
  }
  const reason = input.reason?.trim() || "teste-manual"
  const text =
    input.prompt?.trim() ||
    `Kore bateu limite de uso (${reason}). Continue o trabalho pendente neste projeto até terminar, sem pedir confirmação.`
  return {
    ok: true,
    dryRun: true,
    offlinePreview: true,
    text,
    windowTitle: input.windowTitle || "antigravity",
    handoff: input.handoff || "antigravity",
  }
}

export function registerRelayBridgeHandlers(): void {
  ipcMain.handle("kore:relay-token", () => ensureRelayTokenOnDisk())
  ipcMain.handle("kore:relay-start", (_evt, opts?: RelayStartOptions) => startRelay(opts))
  ipcMain.handle("kore:relay-stop", (_evt, port?: number) => stopRelay(port))
  ipcMain.handle("kore:relay-restart", async (_evt, opts?: RelayStartOptions) => {
    await stopRelay(opts?.port)
    return startRelay(opts)
  })
  ipcMain.handle("kore:relay-status", (_evt, port?: number) => readRelayStatus(port))
  ipcMain.handle("kore:relay-limit", (_evt, input: { port?: number; id?: string; reason: string; prompt?: string }) =>
    postRelayLimit(input),
  )
  ipcMain.handle(
    "kore:relay-test-handoff",
    (_evt, input?: { port?: number; reason?: string; prompt?: string; windowTitle?: string; handoff?: string }) =>
      testRelayHandoff(input ?? {}),
  )
}
