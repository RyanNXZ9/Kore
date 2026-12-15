import { randomUUID } from "node:crypto"
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { Flock } from "./flock.js"
import { dotFile, graphRoot } from "./kore-store.js"
import { Schema } from "effect"

export const agendaInput = Schema.Struct({
  action: Schema.Literals(["list", "add", "edit", "complete", "remove"]),
  kind: Schema.optional(Schema.Literals(["memory", "task", "event", "note", "watchlist"])),
  id: Schema.optional(Schema.String),
  text: Schema.optional(Schema.String),
  date: Schema.optional(Schema.String),
})
type Input = typeof agendaInput.Type
type RecordItem = {
  id: string
  kind: NonNullable<Input["kind"]>
  text: string
  date?: string
  done: boolean
  createdAt?: string
  updatedAt?: string
}
export async function agenda(input: Input, dir = graphRoot(), file = dotFile(dir)) {
  await mkdir(dir, { recursive: true })
  if (file !== dotFile(dir)) throw Error("Conta alterada.")
  return Flock.withLock(
    file,
    async () => {
      const data = await readFile(file, "utf8").catch((e: NodeJS.ErrnoException) => {
        if (e.code === "ENOENT") return "[]"
        throw e
      })
      const items: RecordItem[] = JSON.parse(data)
      if (!Array.isArray(items)) throw Error("Arquivo Dots inválido")
      const text = input.text?.trim()
      if (input.action === "list") {
        const matches = items.filter(
          (n) =>
            (!input.id || n.id === input.id) &&
            (!input.kind || n.kind === input.kind) &&
            (!text || n.text.toLowerCase().includes(text.toLowerCase())) &&
            (!input.date || n.date?.startsWith(input.date)),
        )
        return { total: matches.length, items: matches.slice(-50) }
      }
      if (
        text &&
        (text.length > 1500 || /senha|password|api[_ -]?key|bearer |private key|secret|token\s*[:=]/i.test(text))
      )
        throw Error("Use texto curto, sem credenciais")
      if (
        input.date &&
        (!/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d)?(?:Z|[+-]\d\d:\d\d))?$/.test(input.date) ||
          !Number.isFinite(Date.parse(input.date)) ||
          new Date(input.date.slice(0, 10)).toISOString().slice(0, 10) !== input.date.slice(0, 10))
      )
        throw Error("Data inválida. Use YYYY-MM-DD ou ISO com fuso.")
      let item = items.find((n) => n.id === input.id)
      if (input.action === "add") {
        if (!text || !input.kind || (input.kind === "event" && !input.date))
          throw Error("Informe categoria, texto e data para compromissos")
        const now = new Date().toISOString()
        item = { id: randomUUID(), text, kind: input.kind, date: input.date, done: false, createdAt: now, updatedAt: now }
        items.push(item)
      } else {
        if (!item) throw Error("Consulte a lista para encontrar o ID")
        if (input.action === "remove") items.splice(items.indexOf(item), 1)
        if (input.action === "complete") {
          item.done = true
          item.updatedAt = new Date().toISOString()
        }
        if (input.action === "edit") {
          if (!text && !input.date) throw Error("Informe o texto ou a data")
          if (text) item.text = text
          if (input.date) item.date = input.date
          item.updatedAt = new Date().toISOString()
        }
      }
      const tmp = file + "." + randomUUID()
      try {
        await writeFile(tmp, JSON.stringify(items), { flag: "wx", mode: 0o600 })
        await rename(tmp, file)
      } finally {
        await rm(tmp, { force: true })
      }
      return { action: input.action, item }
    },
    { dir: join(dir, "locks"), timeoutMs: 3000 },
  )
}

export async function quote(raw: string, request: typeof fetch = fetch) {
  const symbol = raw.trim().toUpperCase()
  if (!/^[A-Z0-9^][A-Z0-9.=^-]{0,23}$/.test(symbol)) throw Error("Símbolo inválido")
  const url =
    "https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(symbol) + "?interval=1d&range=5d"
  const response = await request(url, { signal: AbortSignal.timeout(12000), headers: { "User-Agent": "Kore Desktop" } })
  if (!response.ok) throw Error("Consulta indisponível: HTTP " + response.status)
  const data = (await response.json()) as {
    chart?: {
      result?: {
        meta?: {
          symbol: string
          currency: string
          regularMarketPrice: number
          regularMarketTime: number
          exchangeName: string
        }
      }[]
    }
  }
  const meta = data?.chart?.result?.[0]?.meta
  if (
    !meta ||
    meta.symbol?.toUpperCase() !== symbol ||
    !meta.currency ||
    !Number.isFinite(meta.regularMarketPrice) ||
    !Number.isFinite(meta.regularMarketTime)
  )
    throw Error("Cotação indisponível para " + symbol)
  return {
    symbol,
    exchange: meta.exchangeName,
    currency: meta.currency,
    price: meta.regularMarketPrice,
    at: new Date(meta.regularMarketTime * 1000).toISOString(),
    source: "https://finance.yahoo.com/quote/" + encodeURIComponent(symbol) + "/",
    notice: "Último preço disponível, sujeito a atraso.",
  }
}
