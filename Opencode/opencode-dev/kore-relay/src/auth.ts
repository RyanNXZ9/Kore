import { randomBytes, timingSafeEqual } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"

export function koreDataDir(): string {
  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local")
    return join(localAppData, "Kore")
  }
  return join(homedir(), ".local", "share", "Kore")
}

export function defaultRelayTokenPath(): string {
  return join(koreDataDir(), "run", "relay.token")
}

export function defaultDaemonTokenPath(): string {
  return join(koreDataDir(), "run", "daemon.token")
}

export function defaultRelayStatePath(): string {
  return join(koreDataDir(), "relay", "state.json")
}

export function defaultRelayLogPath(): string {
  return join(koreDataDir(), "logs", "relay.log")
}

export function atomicWriteFileSync(target: string, content: string): void {
  mkdirSync(dirname(target), { recursive: true })
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmp, content, "utf8")
  renameSync(tmp, target)
}

export function ensureRelayToken(tokenPath = defaultRelayTokenPath()): string {
  try {
    if (existsSync(tokenPath)) {
      const existing = readFileSync(tokenPath, "utf8").trim()
      if (existing.length >= 24) return existing
    }
  } catch {
    // Regenerate below if unreadable
  }
  const fresh = randomBytes(32).toString("base64url")
  atomicWriteFileSync(tokenPath, `${fresh}\n`)
  return fresh
}

export function readDaemonTokenFromDisk(tokenPath = defaultDaemonTokenPath()): string {
  try {
    if (!existsSync(tokenPath)) return ""
    return readFileSync(tokenPath, "utf8").trim()
  } catch {
    return ""
  }
}

export function timingSafeTokenEqual(a: string, b: string): boolean {
  if (!a || !b) return false
  const bufA = Buffer.from(a, "utf8")
  const bufB = Buffer.from(b, "utf8")
  if (bufA.length !== bufB.length) return false
  return timingSafeEqual(bufA, bufB)
}

export function isAllowedOrigin(origin: string | null): boolean {
  if (!origin) return true
  const trimmed = origin.trim().toLowerCase()
  if (!trimmed || trimmed === "null") return true
  if (trimmed.startsWith("file://")) return true
  if (/^http:\/\/localhost(?::\d+)?$/.test(trimmed)) return true
  return false
}
