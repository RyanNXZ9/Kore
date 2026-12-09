import { appendFileSync, existsSync, mkdirSync, renameSync, statSync, unlinkSync } from "node:fs"
import { dirname } from "node:path"
import { defaultRelayLogPath } from "./auth"
import type { LogLevel } from "./config"

const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 }
const MAX_LOG_BYTES = 1024 * 1024 // 1 MB, 1 backup (.1)

export interface Logger {
  debug: (message: string) => void
  info: (message: string) => void
  warn: (message: string) => void
  error: (message: string) => void
}

function rotateIfNeeded(logPath: string): void {
  try {
    if (!existsSync(logPath)) return
    if (statSync(logPath).size < MAX_LOG_BYTES) return
    const backup = `${logPath}.1`
    if (existsSync(backup)) unlinkSync(backup)
    renameSync(logPath, backup)
  } catch {
    // Ignore rotation errors
  }
}

export function createLogger(level: LogLevel, logFile: string = defaultRelayLogPath()): Logger {
  const threshold = ORDER[level]
  const write = (kind: LogLevel, message: string) => {
    if (ORDER[kind] < threshold) return
    const stamp = new Date().toISOString()
    const line = `[${stamp.slice(11, 19)}] ${kind.toUpperCase().padEnd(5)} ${message}`
    console.log(line)
    if (logFile) {
      try {
        mkdirSync(dirname(logFile), { recursive: true })
        rotateIfNeeded(logFile)
        appendFileSync(logFile, `[${stamp}] ${kind.toUpperCase().padEnd(5)} ${message}\n`, "utf8")
      } catch {
        // Non-fatal file logging failure
      }
    }
  }
  return {
    debug: (message) => write("debug", message),
    info: (message) => write("info", message),
    warn: (message) => write("warn", message),
    error: (message) => write("error", message),
  }
}
