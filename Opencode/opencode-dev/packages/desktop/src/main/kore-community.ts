import { execFile, spawn } from "node:child_process"
import { promisify } from "node:util"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, isAbsolute, join } from "node:path"
import { createInterface } from "node:readline"
import { graphRoot } from "@opencode/util/kore-store"

const packages = {
  outlook: ["@softeria/ms-365-mcp-server", "0.205.0", "dist/index.js"],
  shopify: ["@mgcrea/mcp-shopify", "0.7.1", "dist/cli.js"],
} as const
type Provider = keyof typeof packages
const exec = promisify(execFile)
const installing = new Map<Provider, Promise<void>>()
function setup(p: Provider) {
  const [name, version, bin] = packages[p]
  const root = join(graphRoot(), "mcp-local", p + "-" + version)
  const file = join(root, "node_modules", name, bin)
  const candidates = [
    join(process.env.ProgramFiles || "C:\\Program Files", "nodejs", "node.exe"),
    ...(process.env.PATH || "")
      .split(";")
      .map((dir) => dir.replace(/^"|"$/g, ""))
      .filter(isAbsolute)
      .map((dir) => join(dir, "node.exe")),
  ]
  const npmPath = (exe: string) => join(dirname(exe), "node_modules", "npm", "bin", "npm-cli.js")
  const node =
    process.platform !== "win32"
      ? "node"
      : (candidates.find((exe) => existsSync(exe) && existsSync(npmPath(exe))) ??
        candidates.find((exe) => existsSync(exe)) ??
        "node.exe")
  const env: NodeJS.ProcessEnv = {}
  for (const key of [
    "SystemRoot",
    "ComSpec",
    "PATH",
    "USERPROFILE",
    "TEMP",
    "TMP",
    "LOCALAPPDATA",
    "APPDATA",
    "HOME",
    "ProgramFiles",
    "LANG",
  ])
    if (process.env[key]) env[key] = process.env[key]
  return { node, root, file, name, version, env }
}
async function install(p: Provider) {
  const { root, node, name, version, file, env } = setup(p)
  const marker = join(root, ".installed")
  if (existsSync(file) && existsSync(marker) && readFileSync(marker, "utf8") === version) return
  mkdirSync(root, { recursive: true })
  const runtime = await exec(node, ["-v"], { cwd: root, env, windowsHide: true }).catch(() => null)
  if (!runtime || parseInt(runtime.stdout.slice(1)) < 22)
    throw Error("Este MCP precisa do Node.js 22 ou superior com npm.")
  const windows = process.platform === "win32"
  const args = windows ? [join(dirname(node), "node_modules", "npm", "bin", "npm-cli.js")] : []
  try {
    await exec(
      windows ? node : "npm",
      [
        ...args,
        "install",
        "--prefix",
        root,
        "--ignore-scripts",
        "--no-audit",
        "--no-fund",
        "--registry=https://registry.npmjs.org",
        name + "@" + version,
      ],
      { cwd: root, env, windowsHide: true, timeout: 180000 },
    )
    if (!existsSync(file)) throw Error()
    writeFileSync(marker, version)
  } catch {
    throw Error("Não foi possível instalar " + name + " pelo npm. Confira a rede e o Node.js.")
  }
}
export async function prepare(p: Provider) {
  if (!installing.has(p))
    installing.set(
      p,
      install(p).finally(() => installing.delete(p)),
    )
  await installing.get(p)
  return setup(p)
}
const mailFlags = ["--read-only", "--preset", "mail"]
export async function microsoftLogin(logout = false) {
  const { root, node, file, env } = await prepare("outlook")
  const result = await exec(node, [file, ...mailFlags, ...(logout ? ["--logout"] : ["--auth-browser", "--login"])], {
    env: { ...env, APPDATA: root, XDG_CONFIG_HOME: root },
    cwd: root,
    windowsHide: true,
    timeout: 240000,
  }).catch(() => null)
  const confirmed = result?.stdout.split(/\r?\n/).some((line) => {
    try {
      return JSON.parse(line).success === true
    } catch {
      return false
    }
  })
  if (!result || (!logout && !confirmed)) throw Error("O Microsoft 365 MCP não confirmou o acesso à conta.")
}

export type Shop = { domain: string; clientId: string; secret: string }
export async function callCommunity(p: Provider, tool: string, args: Record<string, unknown>, shop?: Shop) {
  const allowed =
    p === "outlook"
      ? ["list-mail-messages", "get-mail-message", "verify-login"]
      : [
          "shopify_get_shop",
          "shopify_list_products",
          "shopify_get_product",
          "shopify_list_collections",
          "shopify_list_locations",
          "shopify_graphql",
        ]
  if (!allowed.includes(tool)) throw Error("Consulta não suportada.")
  const { node, root, file, env } = await prepare(p)
  if (p === "shopify") {
    if (!shop || !/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shop.domain))
      throw Error("Informe o domínio myshopify.com da loja.")
    Object.assign(env, {
      SHOPIFY_STORE_DOMAIN: shop.domain,
      SHOPIFY_CLIENT_ID: shop.clientId,
      SHOPIFY_CLIENT_SECRET: shop.secret,
      SHOPIFY_ALLOW_WRITES: "0",
      SHOPIFY_ALLOW_RAW_MUTATIONS: "0",
    })
  } else Object.assign(env, { APPDATA: root, XDG_CONFIG_HOME: root })
  const proc = spawn(node, [file, ...(p === "outlook" ? mailFlags : [])], {
    env,
    cwd: root,
    windowsHide: true,
    stdio: ["pipe", "pipe", "ignore"],
  })
  return new Promise<any>((resolve, reject) => {
    let done = false
    const timer = setTimeout(() => finish(new Error("Tempo limite de consulta MCP.")), 45000)
    function finish(error?: Error, result?: unknown) {
      if (done) return
      done = true
      clearTimeout(timer)
      proc.kill()
      if (error) reject(error)
      else resolve(result)
    }
    const fail = () => finish(new Error("Falha no MCP " + p + ". Confira a instalação e as permissões da conta."))
    proc.on("error", fail)
    proc.once("close", fail)
    proc.stdin.on("error", fail)
    const send = (id: number | undefined, method: string, params: unknown = {}) =>
      proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n")
    createInterface({ input: proc.stdout }).on("line", (line) => {
      try {
        if (!line.startsWith("{")) return
        const m = JSON.parse(line)
        if (m.error || m.result?.isError) return fail()
        if (m.id === 1) {
          send(undefined, "notifications/initialized")
          send(2, "tools/list")
        } else if (m.id === 2) {
          if (!m.result.tools.some((t: { name: string }) => t.name === tool)) return fail()
          send(3, "tools/call", { name: tool, arguments: args })
        } else if (m.id === 3) {
          const text = m.result.content
            ?.filter((c: { type: string }) => c.type === "text")
            .map((c: { text: string }) => c.text)
            .join("\n")
          let data = m.result.structuredContent
          if (data === undefined)
            try {
              data = JSON.parse(text)
            } catch {
              data = text
            }
          if (data == null || data.error) return fail()
          finish(undefined, data)
        }
      } catch {
        fail()
      }
    })
    send(1, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "Kore", version: "1.0" },
    })
  })
}
