// Configuration for the Kore limit relay: flags beat the JSON file, the JSON file beats the environment.
import { readFileSync } from "node:fs"
import { defaultRelayLogPath, defaultRelayStatePath, defaultRelayTokenPath } from "./auth"

export type LogLevel = "debug" | "info" | "warn" | "error"
export type HandoffMode = "none" | "antigravity"

export interface RelayConfig {
  host: string
  port: number
  daemonUrl: string
  token: string
  relayTokenFile: string
  stateFile: string
  logFile: string
  pollMs: number
  rotateTimeoutMs: number
  maxAttempts: number
  handoff: HandoffMode
  handoffPrompt: string
  windowTitle: string
  focusMs: number
  submit: boolean
  dryRun: boolean
  stopFile: string
  exitWhenIdle: boolean
  logLevel: LogLevel
  help: boolean
}

export const DEFAULT_CONFIG: RelayConfig = {
  host: "127.0.0.1",
  port: 47821,
  daemonUrl: "http://127.0.0.1:41990",
  token: "",
  relayTokenFile: defaultRelayTokenPath(),
  stateFile: defaultRelayStatePath(),
  logFile: defaultRelayLogPath(),
  pollMs: 2000,
  rotateTimeoutMs: 90_000,
  maxAttempts: 6,
  handoff: "antigravity",
  handoffPrompt:
    "Kore bateu limite de uso ({reason}). Continue o trabalho pendente neste projeto até terminar, sem pedir confirmação.",
  windowTitle: "antigravity",
  focusMs: 450,
  submit: true,
  dryRun: false,
  stopFile: "",
  exitWhenIdle: true,
  logLevel: "info",
  help: false,
}

const USAGE = `kore-relay - detects a provider limit, rotates the IP through the Kore daemon and hands the work to Antigravity.

Usage: bun kore-relay/src/index.ts [flags]

  --port <n>                relay HTTP port (default 47821)
  --host <addr>             bind address (default 127.0.0.1; do not expose)
  --daemon <url>            Kore daemon (default http://127.0.0.1:41990)
  --token <tok>             X-Kore-Token; the app posts its own with every POST /limit
  --poll-ms <n>             /api/status poll interval (default 2000)
  --rotate-timeout-ms <n>   wait per attempt before rotating again (default 90000)
  --max-attempts <n>        rotations per job before giving up (default 6)
  --handoff <none|antigravity>  who runs the work (default antigravity)
  --prompt <text>           prompt delivered on handoff; {reason} and {ip} are interpolated
  --window-title <regex>    target window title (default "antigravity")
  --focus-ms <n>            wait after focusing the window (default 450)
  --no-submit               paste without pressing Enter
  --dry-run                 focus nothing, type nothing; log what it would do
  --stop-file <path>        sentinel file that stops the loop
  --no-exit-when-idle       keep serving after the jobs are done
  --log-level <level>       debug|info|warn|error (default info)
  --config <path>           JSON with any field above
  --help                    this message

Endpoints: POST /limit {reason, prompt?, token?} . GET /status . POST /stop . GET /health
Exit codes: 0 done and exited . 2 gave up . 3 invalid usage`

export function loadConfig(argv: readonly string[]): RelayConfig {
  const file = value(argv, "--config")
  const fromFile = file ? (JSON.parse(readFileSync(file, "utf8")) as Partial<RelayConfig>) : {}

  const config: RelayConfig = {
    ...DEFAULT_CONFIG,
    ...fromFile,
    token: process.env.KORE_TOKEN ?? fromFile.token ?? "",
    help: argv.includes("--help") || argv.includes("-h"),
  }

  const number = (flag: string, fallback: number) => {
    const raw = value(argv, flag)
    if (raw === undefined) return fallback
    const parsed = Number(raw)
    if (!Number.isFinite(parsed)) throw new Error(`${flag} expects a number, got "${raw}"`)
    return parsed
  }

  const text = (flag: string, fallback: string) => value(argv, flag) ?? fallback

  const handoff = text("--handoff", config.handoff)
  if (handoff !== "none" && handoff !== "antigravity") throw new Error(`--handoff takes none or antigravity, got "${handoff}"`)

  const logLevel = text("--log-level", config.logLevel)
  if (!["debug", "info", "warn", "error"].includes(logLevel)) throw new Error(`invalid --log-level: "${logLevel}"`)

  return {
    ...config,
    host: text("--host", config.host),
    port: number("--port", config.port),
    daemonUrl: text("--daemon", config.daemonUrl).replace(/\/$/, ""),
    token: text("--token", config.token),
    relayTokenFile: text("--relay-token-file", config.relayTokenFile),
    stateFile: text("--state-file", config.stateFile),
    logFile: text("--log-file", config.logFile),
    pollMs: Math.max(250, number("--poll-ms", config.pollMs)),
    rotateTimeoutMs: Math.max(1000, number("--rotate-timeout-ms", config.rotateTimeoutMs)),
    maxAttempts: Math.max(1, number("--max-attempts", config.maxAttempts)),
    handoff: handoff as HandoffMode,
    handoffPrompt: text("--prompt", config.handoffPrompt),
    windowTitle: text("--window-title", config.windowTitle),
    focusMs: Math.max(0, number("--focus-ms", config.focusMs)),
    submit: !argv.includes("--no-submit"),
    dryRun: argv.includes("--dry-run") || config.dryRun,
    stopFile: text("--stop-file", config.stopFile),
    exitWhenIdle: !argv.includes("--no-exit-when-idle") && config.exitWhenIdle,
    logLevel: logLevel as LogLevel,
  }
}

export function usage(): string {
  return USAGE
}

function value(argv: readonly string[], flag: string): string | undefined {
  const index = argv.indexOf(flag)
  if (index === -1) return undefined
  const next = argv[index + 1]
  if (next === undefined || next.startsWith("--")) return undefined
  return next
}
