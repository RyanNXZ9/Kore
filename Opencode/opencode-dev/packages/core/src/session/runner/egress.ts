export * as SessionRunnerEgress from "./egress.js"

// Egress rotation for the model fallback: reconnect Cloudflare WARP or ask Tor for a new circuit, then read the
// address the provider sees and only report success when the quota block (/64) really changed.
//
// Routing follows the old OpenNexus lane: isolated WARP and Tor put an HTTP proxy in HTTP(S)_PROXY for this
// process, and model traffic goes through it. WARP's proxy mode already speaks HTTP CONNECT; Tor only speaks
// SOCKS5, so a local CONNECT-to-SOCKS5 bridge sits in front of it.

import type { ConfigExperimental } from "@opencode/schema/config/experimental"
import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { connect, createServer, type Server, type Socket } from "node:net"
import { delimiter, join } from "node:path"
import { Duration } from "effect"

export type Rotation = NonNullable<NonNullable<ConfigExperimental.Info["fallback"]>["rotate"]>
export type Warp = Extract<Rotation, { mode: "warp" }>
export type Tor = Extract<Rotation, { mode: "tor" }>
export type Result = { readonly ok: boolean; readonly reason: string; readonly address?: string }

const TRACE = "https://opencode.ai/cdn-cgi/trace"
const WARP_PROXY_PORT = 40_000
const LOCAL = "127.0.0.1,localhost,::1"

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

const millis = (value: Duration.Duration | undefined, fallback: number) =>
  value === undefined ? fallback : Math.max(1_000, Math.ceil(Duration.toMillis(value)))

/** The block the free limit is tracked by: an IPv6 /64 prefix, or an IPv4 address itself. */
export const normalize64 = (address: string): string => {
  const clean = address.trim().split("%")[0] ?? ""
  if (clean === "") return ""
  if (!clean.includes(":")) return isIPv4(clean) ? clean : ""
  const groups = parseIPv6(clean)
  if (groups === undefined) return ""
  return `${groups
    .slice(0, 4)
    .map((group) => group.toString(16))
    .join(":")}::`
}

export const isIPv4 = (value: string): boolean => {
  const parts = value.split(".")
  return (
    parts.length === 4 &&
    parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) >= 0 && Number(part) <= 255)
  )
}

/** Eight 16-bit groups for an IPv6 address, or undefined when it is not one. */
export const parseIPv6 = (address: string): ReadonlyArray<number> | undefined => {
  const clean = address.trim().split("%")[0] ?? ""
  if (clean === "" || !clean.includes(":")) return undefined
  const halves = clean.split("::")
  if (halves.length > 2) return undefined
  const parse = (part: string): number[] | undefined => {
    if (part === "") return []
    const groups: number[] = []
    for (const group of part.split(":")) {
      if (group === "") return undefined
      if (/^[0-9a-f]{1,4}$/i.test(group)) {
        groups.push(Number.parseInt(group, 16))
        continue
      }
      if (!group.includes(".") || !isIPv4(group)) return undefined
      const bytes = group.split(".").map(Number)
      groups.push(bytes[0]! * 256 + bytes[1]!, bytes[2]! * 256 + bytes[3]!)
    }
    return groups
  }
  const head = parse(halves[0] ?? "")
  const tail = halves.length === 2 ? parse(halves[1] ?? "") : []
  if (head === undefined || tail === undefined) return undefined
  if (halves.length === 1) return head.length === 8 ? head : undefined
  const missing = 8 - head.length - tail.length
  if (missing < 1) return undefined
  return [...head, ...Array.from({ length: missing }, () => 0), ...tail]
}

/** `ip`, `warp` and `colo` from a Cloudflare trace response. */
export const parseTrace = (text: string): { ip?: string; warp?: string; colo?: string } => {
  const fields: { ip?: string; warp?: string; colo?: string } = {}
  for (const line of text.split(/\r?\n/)) {
    const at = line.indexOf("=")
    if (at === -1) continue
    const key = line.slice(0, at)
    if (key === "ip" || key === "warp" || key === "colo") fields[key] = line.slice(at + 1).trim()
  }
  return fields
}

/** WARP settings from `warp-cli -j settings list`, whether or not it wrapped them in `settings`. */
export const parseWarpSettings = (output: string): Record<string, unknown> | undefined => {
  const data = parseJsonObject(output)
  if (data === undefined) return undefined
  const settings = data.settings
  if (settings !== undefined && typeof settings === "object" && settings !== null && !Array.isArray(settings))
    return settings as Record<string, unknown>
  return data
}

/** `warp-cli status`, JSON or plain text. `raw` keeps the status line the text parser saw. */
export const parseWarpStatus = (output: string): { connected: boolean; mode: string; raw: string } => {
  const data = parseJsonObject(output)
  if (data !== undefined) {
    const status = typeof data.status === "string" ? data.status : ""
    if (status !== "") {
      let mode = ""
      const reason = data.reason
      if (reason !== undefined && typeof reason === "object" && reason !== null) {
        const changed = (reason as Record<string, unknown>).SettingsChanged
        const current =
          changed !== undefined && typeof changed === "object" && changed !== null
            ? (changed as Record<string, unknown>).current
            : undefined
        const operation =
          current !== undefined && typeof current === "object" && current !== null
            ? (current as Record<string, unknown>).operation_mode
            : undefined
        if (typeof operation === "string") mode = operation
        else if (operation !== undefined && typeof operation === "object" && operation !== null)
          mode = Object.keys(operation).join(",")
      }
      return { connected: status.toLowerCase() === "connected", mode, raw: status }
    }
  }
  let raw = ""
  let connected = false
  for (const line of output.split(/\r?\n/)) {
    const text = line.trim()
    if (text === "" || !/status|connected/i.test(text)) continue
    if (raw === "") raw = text
    if (/connected/i.test(text) && !/disconnected/i.test(text)) {
      connected = true
      break
    }
  }
  return { connected, mode: "", raw: raw === "" ? (output.split(/\r?\n/)[0] ?? "").trim() : raw }
}

/** The argv attempts for one warp-cli call: `--accept-tos` first, then plain, exactly as the old lane did. */
export const warpArgs = (cli: string, acceptTos: boolean, args: ReadonlyArray<string>) =>
  acceptTos ? [[cli, "--accept-tos", ...args], [cli, ...args]] : [[cli, ...args]]

/** Environment overrides that send this process's HTTP(S) traffic through an HTTP proxy. */
export const proxyEnv = (url: string): Record<string, string> => ({
  HTTP_PROXY: url,
  HTTPS_PROXY: url,
  http_proxy: url,
  https_proxy: url,
  NO_PROXY: LOCAL,
  no_proxy: LOCAL,
})

/** A SOCKS5 CONNECT request for `host:port` (domain names are resolved by the proxy, socks5h semantics). */
export const socks5ConnectRequest = (target: string): Buffer => {
  const parts = splitTarget(target)
  if (parts === undefined) throw new Error("invalid CONNECT target: " + target)
  const port = Buffer.alloc(2)
  port.writeUInt16BE(parts.port)
  if (isIPv4(parts.host))
    return Buffer.concat([Buffer.from([5, 1, 0, 1]), Buffer.from(parts.host.split(".").map(Number)), port])
  const groups = parseIPv6(parts.host)
  if (groups !== undefined) {
    const address = Buffer.alloc(16)
    groups.forEach((group, index) => address.writeUInt16BE(group, index * 2))
    return Buffer.concat([Buffer.from([5, 1, 0, 4]), address, port])
  }
  const name = Buffer.from(parts.host, "utf8")
  if (name.length === 0 || name.length > 255) throw new Error("invalid CONNECT host: " + parts.host)
  return Buffer.concat([Buffer.from([5, 1, 0, 3, name.length]), name, port])
}

const splitTarget = (target: string): { host: string; port: number } | undefined => {
  const value = target.trim()
  const match = value.startsWith("[") ? /^\[([^\]]+)\]:(\d+)$/.exec(value) : /^(.+):(\d+)$/.exec(value)
  if (match === null) return undefined
  const port = Number(match[2])
  if (!Number.isInteger(port) || port <= 0 || port > 65_535) return undefined
  return { host: match[1]!, port }
}

const parseJsonObject = (output: string): Record<string, unknown> | undefined => {
  const start = output.indexOf("{")
  const end = output.lastIndexOf("}")
  if (start === -1 || end <= start) return undefined
  try {
    const value: unknown = JSON.parse(output.slice(start, end + 1))
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined
  } catch {
    return undefined
  }
}

const settingString = (value: unknown): string => {
  if (value !== undefined && typeof value === "object" && value !== null) return Object.keys(value).join(",").toLowerCase()
  return String(value ?? "").toLowerCase()
}

// ---------------------------------------------------------------------------
// Processes

type Completed = { readonly code: number; readonly output: string }

const run = (file: string, args: ReadonlyArray<string>, timeout: number): Promise<Completed> =>
  new Promise((resolve) => {
    let output = ""
    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = (code: number) => {
      if (settled) return
      settled = true
      if (timer !== undefined) clearTimeout(timer)
      resolve({ code, output })
    }
    const child = spawn(file, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true })
    timer = setTimeout(() => {
      child.kill()
      finish(-1)
    }, timeout)
    child.stdout?.setEncoding("utf8").on("data", (chunk: string) => (output += chunk))
    child.stderr?.setEncoding("utf8").on("data", (chunk: string) => (output += chunk))
    child.once("error", () => finish(-1))
    child.once("close", (code) => finish(code ?? -1))
  })

const runShell = (command: string): Promise<void> =>
  new Promise((resolve) => {
    const child = spawn(command, { shell: true, stdio: "ignore", windowsHide: true })
    child.once("error", () => resolve())
    child.once("close", () => resolve())
  })

const spawnShell = (command: string) => {
  const child = spawn(command, { shell: true, stdio: "ignore", windowsHide: true, detached: true })
  child.once("error", () => undefined)
  child.unref()
}

const warpRun = async (cli: string, acceptTos: boolean, args: ReadonlyArray<string>, timeout = 15_000) => {
  let last: Completed = { code: -1, output: "" }
  for (const argv of warpArgs(cli, acceptTos, args)) {
    last = await run(argv[0]!, argv.slice(1), timeout)
    if (last.code === 0) return { ok: true, output: last.output }
  }
  return { ok: false, output: last.output }
}

const findWarpCli = (explicit?: string): string | undefined => {
  for (const candidate of [explicit, process.env.OPENCODE_WARP_BIN, process.env.OUC_WARP_BIN])
    if (candidate !== undefined && candidate !== "" && existsSync(candidate)) return candidate
  if (process.platform === "win32") {
    for (const root of [process.env.ProgramFiles, process.env["ProgramFiles(x86)"]]) {
      if (root === undefined || root === "") continue
      const path = join(root, "Cloudflare", "Cloudflare WARP", "warp-cli.exe")
      if (existsSync(path)) return path
    }
  }
  const name = process.platform === "win32" ? "warp-cli.exe" : "warp-cli"
  for (const directory of (process.env.PATH ?? "").split(delimiter)) {
    if (directory === "") continue
    const path = join(directory, name)
    if (existsSync(path)) return path
  }
  return undefined
}

// ---------------------------------------------------------------------------
// Address check through curl, so the check uses the same exit the models use even where fetch ignores proxies.

const trace = async (
  endpoint: string,
  proxy: string | undefined,
  timeout: number,
): Promise<{ ip?: string; warp?: string; colo?: string } | undefined> => {
  const seconds = String(Math.max(2, Math.round(timeout / 1_000)))
  const args =
    proxy === undefined
      ? ["--noproxy", "*", "-s", "-m", seconds, endpoint]
      : ["-x", proxy, "-s", "-m", seconds, endpoint]
  const result = await run(process.platform === "win32" ? "curl.exe" : "curl", args, timeout + 2_000)
  if (result.code !== 0) return undefined
  const fields = parseTrace(result.output)
  return fields.ip === undefined || fields.ip === "" ? undefined : fields
}

// ---------------------------------------------------------------------------
// WARP

type WarpOptions = {
  readonly cli: string
  readonly acceptTos: boolean
  readonly scope: "isolated" | "tun"
  readonly proxyPort: number
  readonly endpoint: string
}

const warpProxy = (options: WarpOptions) =>
  options.scope === "isolated" ? `http://127.0.0.1:${options.proxyPort}` : undefined

const warpStatus = async (cli: string, acceptTos: boolean) => {
  const json = await warpRun(cli, acceptTos, ["-j", "status"], 8_000)
  if (json.ok) {
    const parsed = parseWarpStatus(json.output)
    if (parsed.raw !== "") return parsed
  }
  return parseWarpStatus((await warpRun(cli, acceptTos, ["status"], 8_000)).output)
}

const readWarpSettings = async (cli: string, acceptTos: boolean) => {
  const result = await warpRun(cli, acceptTos, ["-j", "settings", "list"], 6_000)
  return result.ok ? parseWarpSettings(result.output) : undefined
}

const readWarpProtocol = async (cli: string, acceptTos: boolean): Promise<string> => {
  const json = await warpRun(cli, acceptTos, ["-j", "settings"], 5_000)
  if (json.ok) {
    const data = parseJsonObject(json.output)
    const settings = data?.settings
    if (settings !== undefined && typeof settings === "object" && settings !== null) {
      const protocol = (settings as Record<string, unknown>).warp_tunnel_protocol
      if (typeof protocol === "string" && protocol !== "") return protocol.toLowerCase().trim()
    }
  }
  const text = await warpRun(cli, acceptTos, ["settings"], 5_000)
  if (text.ok) {
    for (const line of text.output.split(/\r?\n/)) {
      const lower = line.toLowerCase()
      if (!lower.includes("protocol")) continue
      if (lower.includes("wireguard")) return "wireguard"
      if (lower.includes("masque")) return "masque"
    }
  }
  return ""
}

const ensureWarpProtocol = async (cli: string, acceptTos: boolean, desired: "masque" | "wireguard") => {
  if ((await readWarpProtocol(cli, acceptTos)) === desired) return
  await warpRun(cli, acceptTos, ["tunnel", "protocol", "set", desired === "masque" ? "MASQUE" : "WireGuard"], 10_000)
}

/** Put WARP in the mode the scope needs, writing only the settings that differ (every write drops the tunnel). */
const applyWarpMode = async (
  cli: string,
  acceptTos: boolean,
  scope: "isolated" | "tun",
  protocol: "masque" | "wireguard",
  proxyPort: number,
) => {
  const settings = (await readWarpSettings(cli, acceptTos)) ?? {}
  const mode = settingString(settings.operation_mode)
  if (scope === "isolated") {
    await ensureWarpProtocol(cli, acceptTos, protocol)
    if (String(settings.proxy_port ?? "") !== String(proxyPort))
      await warpRun(cli, acceptTos, ["proxy", "port", String(proxyPort)])
    if (mode !== "proxy") await warpRun(cli, acceptTos, ["mode", "proxy"])
  } else if (mode !== "warp") {
    await warpRun(cli, acceptTos, ["mode", "warp"])
  }
}

/** The address the provider sees, and only when Cloudflare says the traffic really went through WARP. */
const warpAddress = async (options: WarpOptions, timeout = 6_000): Promise<string> => {
  const info = await trace(options.endpoint, warpProxy(options), timeout)
  if (info === undefined || (info.warp !== "on" && info.warp !== "plus")) return ""
  return info.ip ?? ""
}

/** One rotation attempt: rotate keys, reset the endpoint, reconnect, then wait for a WARP-marked address. */
const hop = async (
  options: WarpOptions & { readonly protocol: "masque" | "wireguard"; readonly timeout: number; readonly register: boolean },
): Promise<string> => {
  const { cli, acceptTos } = options
  await applyWarpMode(cli, acceptTos, options.scope, options.protocol, options.proxyPort)
  await warpRun(cli, acceptTos, ["tunnel", "rotate-keys"])
  await warpRun(cli, acceptTos, ["tunnel", "endpoint", "reset"])
  await warpRun(cli, acceptTos, ["disconnect"])
  await sleep(1_000)
  await warpRun(cli, acceptTos, ["connect"])

  let leaks = 0
  for (let attempt = 0; attempt < 8; attempt++) {
    await sleep(1_500)
    if (!(await warpStatus(cli, acceptTos)).connected) continue
    const info = await trace(options.endpoint, warpProxy(options), 5_000)
    if (info?.ip !== undefined && info.ip !== "") {
      if (info.warp === "on" || info.warp === "plus") return info.ip
      // Connected but leaving with the real address: waiting will not fix it.
      leaks += 1
      if (leaks === 2 || leaks === 5) {
        await warpRun(cli, acceptTos, ["disconnect"])
        await sleep(1_000)
        await warpRun(cli, acceptTos, ["connect"])
      }
    }
  }

  const status = await warpStatus(cli, acceptTos)
  const raw = status.raw.toLowerCase()
  if (!status.connected && (raw.includes("registration missing") || raw.includes("not registered"))) {
    if (!options.register) return ""
    let registered = false
    for (let attempt = 0; attempt < 3; attempt++) {
      if ((await warpRun(cli, acceptTos, ["registration", "new"])).ok) {
        registered = true
        break
      }
      await sleep(4_000)
    }
    if (!registered) return ""
  }

  await applyWarpMode(cli, acceptTos, options.scope, options.protocol, options.proxyPort)
  await warpRun(cli, acceptTos, ["connect"])

  // MASQUE in proxy mode can sit in "Connecting" for a while; give up early only when it stopped connecting.
  const started = Date.now()
  for (;;) {
    await sleep(2_000)
    const current = await warpStatus(cli, acceptTos)
    if (current.connected) {
      const info = await trace(options.endpoint, warpProxy(options), 5_000)
      if (info?.ip !== undefined && info.ip !== "" && (info.warp === "on" || info.warp === "plus")) return info.ip
    }
    const waited = Date.now() - started
    if (waited >= options.timeout || (waited >= 16_000 && !current.raw.toLowerCase().includes("connecting"))) return ""
  }
}

const rotateWarp = async (settings: Warp): Promise<Result> => {
  const cli = findWarpCli(settings.cli)
  if (cli === undefined) return { ok: false, reason: "warp-cli was not found" }
  const scope = settings.scope ?? "isolated"
  const options: WarpOptions = {
    cli,
    acceptTos: settings.acceptTos ?? true,
    scope,
    proxyPort: settings.proxyPort ?? WARP_PROXY_PORT,
    endpoint: settings.trace ?? TRACE,
  }
  const protocol = settings.protocol ?? (scope === "isolated" ? "masque" : "wireguard")
  const timeout = millis(settings.timeout, 90_000)
  const attempts = Math.max(1, settings.attempts ?? 2)
  const verify = settings.verify ?? true
  const before = verify ? await warpAddress(options) : ""

  for (let attempt = 0; attempt < attempts; attempt++) {
    const next = await hop({ ...options, protocol, timeout, register: settings.register ?? true })
    if (!verify) return { ok: true, reason: "WARP tunnel rotated" }
    if (next !== "" && (before === "" || normalize64(next) !== normalize64(before)))
      return { ok: true, reason: "WARP /64 rotated", address: next }
  }
  return {
    ok: false,
    reason: before === "" ? "WARP did not report a WARP-marked address" : "WARP handed back the same /64",
  }
}

const routeWarp = async (settings: Warp) => {
  const cli = findWarpCli(settings.cli)
  if (cli === undefined) {
    uninstallProxy()
    return
  }
  const scope = settings.scope ?? "isolated"
  const acceptTos = settings.acceptTos ?? true
  const proxyPort = settings.proxyPort ?? WARP_PROXY_PORT
  await applyWarpMode(cli, acceptTos, scope, settings.protocol ?? (scope === "isolated" ? "masque" : "wireguard"), proxyPort)
  // A settings write drops the tunnel, and status can still say Connected for a moment: connect unconditionally.
  await warpRun(cli, acceptTos, ["connect"], 20_000)
  if (scope === "isolated") installProxy(`http://127.0.0.1:${proxyPort}`)
  else uninstallProxy()
}

// ---------------------------------------------------------------------------
// Tor

const isPortOpen = (host: string, port: number, timeout = 800): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = connect({ host, port })
    let settled = false
    const finish = (open: boolean) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(open)
    }
    socket.setTimeout(timeout, () => finish(false))
    socket.once("connect", () => finish(true))
    socket.once("error", () => finish(false))
  })

const firstOpen = async (host: string, ports: ReadonlyArray<number>): Promise<number | undefined> => {
  for (const port of ports) if (await isPortOpen(host, port)) return port
  return undefined
}

const waitPort = async (host: string, ports: ReadonlyArray<number>, timeout: number): Promise<number | undefined> => {
  const deadline = Date.now() + timeout
  for (;;) {
    const open = await firstOpen(host, ports)
    if (open !== undefined) return open
    if (Date.now() >= deadline) return undefined
    await sleep(1_000)
  }
}

const torPorts = (settings: Tor) => ({
  host: settings.host ?? "127.0.0.1",
  socks: settings.socksPort === undefined ? [9050, 9150] : [settings.socksPort],
  control: settings.controlPort === undefined ? [9051, 9151] : [settings.controlPort],
})

const ensureSocks = async (settings: Tor, timeout: number): Promise<number | undefined> => {
  const { host, socks } = torPorts(settings)
  const open = await firstOpen(host, socks)
  if (open !== undefined) return open
  if (settings.launch === undefined) return undefined
  spawnShell(settings.launch)
  return waitPort(host, socks, timeout)
}

const torControl = (
  host: string,
  port: number,
  password: string | undefined,
  commands: ReadonlyArray<string>,
): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = connect({ host, port })
    const reader = new Reader(socket)
    let settled = false
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      reader.detach()
      socket.destroy()
      resolve(ok)
    }
    socket.setTimeout(6_000, () => finish(false))
    socket.once("error", () => finish(false))
    void (async () => {
      try {
        await new Promise<void>((connected, failed) => {
          socket.once("connect", connected)
          socket.once("error", failed)
        })
        const auth =
          password === undefined || password === ""
            ? 'AUTHENTICATE ""'
            : `AUTHENTICATE "${password.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`
        for (const command of [auth, ...commands]) {
          socket.write(command + "\r\n")
          const reply = await readReply(reader)
          if (reply.code !== 250) return finish(false)
        }
        socket.write("QUIT\r\n")
        finish(true)
      } catch {
        finish(false)
      }
    })()
  })

const readReply = async (reader: Reader): Promise<{ code: number; lines: string[] }> => {
  const lines: string[] = []
  let code = 0
  let data = false
  for (;;) {
    const line = (await reader.readLine()).toString("utf8")
    if (data) {
      if (line === ".") data = false
      else lines.push(line)
      continue
    }
    if (line.length < 4) return { code, lines }
    const value = Number(line.slice(0, 3))
    if (!Number.isInteger(value)) return { code, lines }
    code = value
    lines.push(line.slice(4))
    if (line[3] === "+") data = true
    else if (line[3] === " ") return { code, lines }
  }
}

const rotateTor = async (settings: Tor): Promise<Result> => {
  const { host, control } = torPorts(settings)
  const timeout = millis(settings.timeout, 90_000)
  const verify = settings.verify ?? true
  const socks = await ensureSocks(settings, Math.min(timeout, 30_000))
  if (socks === undefined) return { ok: false, reason: "Tor's SOCKS port is closed" }
  const proxy = `socks5h://${host}:${socks}`
  const endpoint = settings.trace ?? TRACE
  const before = verify ? ((await trace(endpoint, proxy, 8_000))?.ip ?? "") : ""

  const attempts = Math.max(1, settings.attempts ?? 2)
  for (let attempt = 0; attempt < attempts; attempt++) {
    let signalled = false
    for (const port of control) {
      if (!(await isPortOpen(host, port))) continue
      if (await torControl(host, port, settings.password, ["SIGNAL NEWNYM"])) {
        signalled = true
        break
      }
    }
    if (!signalled) return { ok: false, reason: "Tor's control port did not accept SIGNAL NEWNYM" }
    if (!verify) return { ok: true, reason: "Tor circuit reset" }

    // Tor coalesces NEWNYM within ten seconds; this window is already longer than that.
    const deadline = Date.now() + Math.min(timeout, 30_000)
    for (;;) {
      await sleep(1_500)
      const ip = (await trace(endpoint, proxy, 8_000))?.ip ?? ""
      if (ip !== "" && (before === "" || normalize64(ip) !== normalize64(before)))
        return { ok: true, reason: "Tor circuit reset", address: ip }
      if (Date.now() >= deadline) break
    }
  }
  return { ok: false, reason: "Tor kept the same exit block" }
}

const routeTor = async (settings: Tor) => {
  const socks = await ensureSocks(settings, 15_000)
  if (socks === undefined) {
    uninstallProxy()
    return
  }
  const bridge = await ensureBridge(torPorts(settings).host, socks)
  installProxy(`http://127.0.0.1:${bridge.port}`)
}

// ---------------------------------------------------------------------------
// Local CONNECT-to-SOCKS5 bridge (Tor is SOCKS5 only; fetch here only speaks HTTP proxies)

class Reader {
  private buffer = Buffer.alloc(0)
  private pending: { size: number; resolve: (value: Buffer) => void; reject: (error: Error) => void } | undefined
  private waiting: { resolve: (line: Buffer) => void; reject: (error: Error) => void } | undefined
  private readonly onData = (chunk: Buffer) => {
    this.buffer = Buffer.concat([this.buffer, chunk])
    this.drain()
  }
  private readonly onClose = () => this.fail(new Error("connection closed"))
  private readonly onError = (error: Error) => this.fail(error)
  constructor(private readonly socket: Socket) {
    socket.on("data", this.onData)
    socket.once("close", this.onClose)
    socket.once("error", this.onError)
  }
  read(size: number): Promise<Buffer> {
    if (this.pending !== undefined || this.waiting !== undefined) throw new Error("concurrent read")
    if (this.buffer.length >= size) {
      const head = this.buffer.subarray(0, size)
      this.buffer = this.buffer.subarray(size)
      return Promise.resolve(head)
    }
    return new Promise((resolve, reject) => (this.pending = { size, resolve, reject }))
  }
  readLine(): Promise<Buffer> {
    if (this.pending !== undefined || this.waiting !== undefined) throw new Error("concurrent read")
    const at = this.buffer.indexOf("\r\n")
    if (at !== -1) {
      const line = this.buffer.subarray(0, at)
      this.buffer = this.buffer.subarray(at + 2)
      return Promise.resolve(line)
    }
    return new Promise((resolve, reject) => (this.waiting = { resolve, reject }))
  }
  detach(): Buffer {
    this.socket.off("data", this.onData)
    this.socket.off("close", this.onClose)
    this.socket.off("error", this.onError)
    const rest = this.buffer
    this.buffer = Buffer.alloc(0)
    const pending = this.pending
    const waiting = this.waiting
    this.pending = undefined
    this.waiting = undefined
    pending?.reject(new Error("detached"))
    waiting?.reject(new Error("detached"))
    return rest
  }
  private drain() {
    if (this.buffer.length > 1_000_000) {
      this.fail(new Error("proxy reply too large"))
      return
    }
    if (this.pending !== undefined && this.buffer.length >= this.pending.size) {
      const pending = this.pending
      this.pending = undefined
      const head = this.buffer.subarray(0, pending.size)
      this.buffer = this.buffer.subarray(pending.size)
      pending.resolve(head)
      return
    }
    if (this.waiting !== undefined) {
      const at = this.buffer.indexOf("\r\n")
      if (at === -1) return
      const waiting = this.waiting
      this.waiting = undefined
      const line = this.buffer.subarray(0, at)
      this.buffer = this.buffer.subarray(at + 2)
      waiting.resolve(line)
    }
  }
  private fail(error: Error) {
    const pending = this.pending
    const waiting = this.waiting
    this.pending = undefined
    this.waiting = undefined
    pending?.reject(error)
    waiting?.reject(error)
  }
}

const socks5Connect = (upstream: { host: string; port: number }, target: string): Promise<Socket> =>
  new Promise((resolve, reject) => {
    const socket = connect({ host: upstream.host, port: upstream.port })
    const reader = new Reader(socket)
    let settled = false
    const fail = (error: unknown) => {
      if (settled) return
      settled = true
      reader.detach()
      socket.destroy()
      reject(error instanceof Error ? error : new Error(String(error)))
    }
    socket.setTimeout(15_000, () => fail(new Error("SOCKS5 handshake timed out")))
    socket.once("error", fail)
    socket.once("connect", () => {
      void (async () => {
        try {
          socket.write(Buffer.from([5, 1, 0]))
          const greeting = await reader.read(2)
          if (greeting[0] !== 5 || greeting[1] !== 0) throw new Error("SOCKS5 proxy refused the connection")
          socket.write(socks5ConnectRequest(target))
          const head = await reader.read(4)
          if (head[0] !== 5 || head[1] !== 0) throw new Error(`SOCKS5 proxy rejected the connection (${head[1]})`)
          if (head[3] === 1) await reader.read(4)
          else if (head[3] === 4) await reader.read(16)
          else if (head[3] === 3) {
            const length = await reader.read(1)
            await reader.read(length[0]!)
          } else throw new Error("SOCKS5 proxy sent an unknown address type")
          await reader.read(2)
          socket.off("error", fail)
          socket.on("error", () => socket.destroy())
          socket.setTimeout(0)
          const rest = reader.detach()
          if (rest.length > 0) socket.unshift(rest)
          settled = true
          resolve(socket)
        } catch (error) {
          fail(error)
        }
      })()
    })
  })

const readHead = (socket: Socket): Promise<string | undefined> =>
  new Promise((resolve) => {
    let buffer = Buffer.alloc(0)
    const finish = (value: string | undefined) => {
      socket.off("data", onData)
      socket.off("close", onClose)
      resolve(value)
    }
    const onData = (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk])
      const at = buffer.indexOf("\r\n\r\n")
      if (at === -1) {
        if (buffer.length > 8_192) {
          socket.destroy()
          finish(undefined)
        }
        return
      }
      const rest = buffer.subarray(at + 4)
      if (rest.length > 0) socket.unshift(rest)
      finish(buffer.subarray(0, at).toString("latin1"))
    }
    const onClose = () => finish(undefined)
    socket.on("data", onData)
    socket.once("close", onClose)
  })

const handleBridge = async (client: Socket, upstream: { host: string; port: number }) => {
  client.on("error", () => client.destroy())
  client.setTimeout(20_000, () => client.destroy())
  const head = await readHead(client)
  if (head === undefined) {
    client.destroy()
    return
  }
  const [method, target] = head.split(" ")
  if (method !== "CONNECT" || target === undefined) {
    client.end("HTTP/1.1 405 Method Not Allowed\r\nConnection: close\r\n\r\n")
    return
  }
  let remote: Socket
  try {
    remote = await socks5Connect(upstream, target)
  } catch {
    client.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n")
    return
  }
  client.setTimeout(0)
  client.write("HTTP/1.1 200 Connection Established\r\n\r\n")
  remote.on("error", () => client.destroy())
  client.on("close", () => remote.destroy())
  remote.pipe(client)
  client.pipe(remote)
}

type Bridge = { readonly server: Server; readonly port: number; readonly host: string; readonly upstream: number }

let bridge: Bridge | undefined

const startBridge = (host: string, upstream: number): Promise<Bridge> =>
  new Promise((resolve, reject) => {
    const server = createServer((client) => void handleBridge(client, { host, port: upstream }))
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => {
      server.unref()
      const address = server.address()
      if (address === null || typeof address === "string") {
        server.close()
        reject(new Error("no bridge address"))
        return
      }
      resolve({ server, port: address.port, host, upstream })
    })
  })

const ensureBridge = async (host: string, upstream: number): Promise<Bridge> => {
  if (bridge !== undefined && bridge.host === host && bridge.upstream === upstream) return bridge
  bridge?.server.close()
  bridge = await startBridge(host, upstream)
  return bridge
}

// ---------------------------------------------------------------------------
// Process-wide routing

let installed: string | undefined

const installProxy = (url: string) => {
  for (const [key, value] of Object.entries(proxyEnv(url))) process.env[key] = value
  installed = url
}

const uninstallProxy = () => {
  if (installed === undefined) return
  for (const key of ["HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"])
    if (process.env[key] === installed) delete process.env[key]
  for (const key of ["NO_PROXY", "no_proxy"]) if (process.env[key] === LOCAL) delete process.env[key]
  installed = undefined
}

let queue: Promise<void> = Promise.resolve()

/** Serializes rotations so two sessions cannot reconnect WARP or reset Tor at the same time. */
const serial = <T>(task: () => Promise<T>): Promise<T> => {
  const result = queue.then(task, task)
  queue = result.then(
    () => undefined,
    () => undefined,
  )
  return result
}

/** Routes this process's model traffic through the configured egress. Idempotent; safe to call before every turn. */
export const route = async (rotation: Rotation | undefined): Promise<void> => {
  if (rotation === undefined || typeof rotation === "string") return
  try {
    if (rotation.mode === "warp") await routeWarp(rotation)
    else if (rotation.mode === "tor") await routeTor(rotation)
  } catch {
    // Routing is best-effort: when the proxy is down the request fails visibly on its own.
  }
}

/** Rotates the egress once and reports whether the address block really changed. Never throws. */
export const rotate = async (rotation: Rotation | undefined): Promise<Result> => {
  if (rotation === undefined) return { ok: true, reason: "no rotation configured" }
  try {
    if (typeof rotation === "string") {
      await runShell(rotation)
      return { ok: true, reason: "rotation command finished" }
    }
    if (rotation.mode === "command") {
      await runShell(rotation.command)
      return { ok: true, reason: "rotation command finished" }
    }
    const result = await serial(() => (rotation.mode === "warp" ? rotateWarp(rotation) : rotateTor(rotation)))
    await route(rotation)
    return result
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : "rotation failed" }
  }
}