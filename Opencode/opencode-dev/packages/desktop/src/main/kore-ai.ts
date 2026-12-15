import { createHash, randomUUID } from "node:crypto"
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, rmSync } from "node:fs"
import { join } from "node:path"
import { homedir } from "node:os"

const record = (o: unknown) => !!o && typeof o === "object" && !Array.isArray(o)

type Entry = { name: string; url: string; model: string; local: boolean }

function endpoint(raw: string) {
  const url = new URL(raw.trim())
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  if (
    (url.protocol !== "https:" && !(loopback && url.protocol === "http:")) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw Error("Use HTTPS ou um endereço local, sem credenciais na URL.")
  return { baseURL: url.href.replace(/\/+$/, ""), loopback }
}

const validModel = (model: string) =>
  /^[\w^][\w.:/+@-]{0,199}$/.test(model) && !["__proto__", "constructor", "prototype"].includes(model)

export async function listModels(raw: string) {
  const { baseURL, loopback } = endpoint(raw)
  if (!loopback && baseURL !== "https://integrate.api.nvidia.com/v1") throw Error("Informe o ID do modelo manualmente.")
  const result = await fetch(baseURL + "/models", { redirect: "error", signal: AbortSignal.timeout(5500) })
  if (!result.ok) throw Error("Catálogo indisponível")
  const body = (await result.json()) as { data?: { id: string }[] }
  if (!Array.isArray(body.data)) throw Error("Formato desconhecido")
  return body.data
    .map((entry) => entry.id)
    .filter((id) => typeof id === "string" && validModel(id))
    .slice(0, 500)
    .sort()
}

export function saveProvider(
  input: Entry,
  dir = process.env.OPENCODE_CONFIG_DIR || join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "opencode"),
) {
  const { baseURL, loopback } = endpoint(input.url)
  const name = input.name.trim()
  const model = input.model.trim()
  if (!/^[\p{L}\p{N} ._()-]{1,60}$/u.test(name) || !validModel(model)) throw Error("Confira o nome e o modelo.")
  if (input.local && !loopback) throw Error("O servidor local deve usar localhost.")
  // Credentials stay with a single endpoint, even if two servers share a display name.
  const id =
    "kore-ai-" +
    createHash("sha256")
      .update(JSON.stringify([baseURL, name, input.local]))
      .digest("hex")
      .slice(0, 20)
  updateProviders((providers) => {
    const old = providers[id]
    if (old && (old.settings?.baseURL !== baseURL || !record(old.models)))
      throw Error("Conflito com provedor existente.")
    providers[id] = {
      ...old,
      name,
      package: "@opencode/ai/providers/openai-compatible",
      settings: { baseURL, ...(input.local ? { apiKey: "local" } : {}) },
      models: { ...old?.models, [model]: old?.models[model] ?? { name: model } },
    }
  }, dir)
  return id
}

export function updateProviders(
  update: (providers: Record<string, any>) => void,
  dir = process.env.OPENCODE_CONFIG_DIR || join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "opencode"),
) {
  const file = join(dir, "opencode.json")
  mkdirSync(dir, { recursive: true })
  const raw = existsSync(file) ? readFileSync(file, "utf8") : ""
  const config = JSON.parse(raw.trim() || "{}")

  if (!record(config) || (config.providers !== undefined && !record(config.providers)))
    throw Error("Configuração inválida.")
  const providers = config.providers ?? {}
  const before = JSON.stringify(providers)
  update(providers)
  if (before === JSON.stringify(providers)) return
  config.providers = providers
  const tmp = file + "." + randomUUID()
  try {
    writeFileSync(tmp, JSON.stringify(config, null, 2) + "\n", { flag: "wx", mode: 0o600 })
    if ((existsSync(file) ? readFileSync(file, "utf8") : "") !== raw)
      throw Error("Configuração alterada durante a gravação.")
    renameSync(tmp, file)
  } finally {
    rmSync(tmp, { force: true })
  }
}
