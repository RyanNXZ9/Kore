import { randomUUID } from "node:crypto"
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { agenda, quote } from "./dots.js"
import { listAgendaEvents } from "./kore-connectors.js"
import { dotFile, graphRoot, parse as parseGraph } from "./kore-store.js"

export type DashboardCardId = "market" | "agenda" | "weather" | "tasks" | "news"

export interface KoreDashboardLayout {
  order: DashboardCardId[]
  city: string
  watchlist: string[]
  newsFeedUrl: string
}

const DEFAULT_LAYOUT: KoreDashboardLayout = {
  order: ["market", "agenda", "weather", "tasks", "news"],
  city: "São Paulo",
  watchlist: ["^BVSP", "PETR4.SA", "BBAS3.SA", "BRL=X", "BTC-USD"],
  newsFeedUrl: "https://news.google.com/rss?hl=pt-BR&gl=BR&ceid=BR:pt-419",
}

function layoutPath(dir = graphRoot()): string {
  return join(dir, "dashboard.json")
}

function atomicWrite(file: string, content: string): void {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${randomUUID()}`
  try {
    writeFileSync(tmp, content, { flag: "wx", mode: 0o600 })
    renameSync(tmp, file)
  } finally {
    rmSync(tmp, { force: true })
  }
}

export function loadDashboardLayout(dir = graphRoot()): KoreDashboardLayout {
  const file = layoutPath(dir)
  if (!existsSync(file)) return { ...DEFAULT_LAYOUT, order: [...DEFAULT_LAYOUT.order], watchlist: [...DEFAULT_LAYOUT.watchlist] }
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<KoreDashboardLayout>
    const validIds: DashboardCardId[] = ["market", "agenda", "weather", "tasks", "news"]
    const order = Array.isArray(parsed.order)
      ? parsed.order.filter((id): id is DashboardCardId => validIds.includes(id as DashboardCardId))
      : []
    for (const id of validIds) {
      if (!order.includes(id)) order.push(id)
    }
    return {
      order,
      city: typeof parsed.city === "string" && parsed.city.trim() ? parsed.city.trim() : DEFAULT_LAYOUT.city,
      watchlist:
        Array.isArray(parsed.watchlist) && parsed.watchlist.length > 0
          ? parsed.watchlist.map(String).slice(0, 10)
          : [...DEFAULT_LAYOUT.watchlist],
      newsFeedUrl:
        typeof parsed.newsFeedUrl === "string" && parsed.newsFeedUrl.startsWith("https://")
          ? parsed.newsFeedUrl
          : DEFAULT_LAYOUT.newsFeedUrl,
    }
  } catch {
    return { ...DEFAULT_LAYOUT, order: [...DEFAULT_LAYOUT.order], watchlist: [...DEFAULT_LAYOUT.watchlist] }
  }
}

export function saveDashboardLayout(patch: Partial<KoreDashboardLayout>, dir = graphRoot()): KoreDashboardLayout {
  const next = { ...loadDashboardLayout(dir), ...patch }
  atomicWrite(layoutPath(dir), JSON.stringify(next, null, 2) + "\n")
  return next
}

async function fetchWeather(city: string) {
  try {
    const geoRes = await fetch(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=pt&format=json`,
      { signal: AbortSignal.timeout(6000) },
    )
    if (!geoRes.ok) throw Error("Geocoding indisponível")
    const geo = (await geoRes.json()) as {
      results?: Array<{ name: string; country: string; latitude: number; longitude: number }>
    }
    const loc = geo.results?.[0]
    if (!loc) return { ok: false, city, error: "Cidade não encontrada." }

    const wxRes = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code&timezone=auto`,
      { signal: AbortSignal.timeout(6000) },
    )
    if (!wxRes.ok) throw Error("Clima indisponível")
    const wx = (await wxRes.json()) as {
      current?: {
        temperature_2m: number
        apparent_temperature: number
        relative_humidity_2m: number
        wind_speed_10m: number
        weather_code: number
      }
    }
    return {
      ok: true,
      city: `${loc.name}, ${loc.country}`,
      tempC: wx.current?.temperature_2m ?? 0,
      feelsLikeC: wx.current?.apparent_temperature ?? 0,
      humidity: wx.current?.relative_humidity_2m ?? 0,
      windKmh: wx.current?.wind_speed_10m ?? 0,
      weatherCode: wx.current?.weather_code ?? 0,
    }
  } catch (err) {
    return { ok: false, city, error: err instanceof Error ? err.message : String(err) }
  }
}

async function fetchNews(feedUrl: string) {
  try {
    const res = await fetch(feedUrl, {
      headers: { "User-Agent": "Kore Desktop" },
      signal: AbortSignal.timeout(7000),
    })
    if (!res.ok) return []
    const xml = await res.text()
    const items: Array<{ title: string; link: string; pubDate: string }> = []
    const matches = xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)
    for (const m of matches) {
      const block = m[1] || ""
      const title = (block.match(/<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>|<title>([\s\S]*?)<\/title>/i)?.[1] ||
        block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ||
        "")
        .replace(/&amp;/g, "&")
        .replace(/&quot;/g, '"')
        .trim()
      const link = (block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || "").trim()
      const pubDate = (block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] || "").trim()
      if (title) items.push({ title, link, pubDate })
      if (items.length >= 6) break
    }
    return items
  } catch {
    return []
  }
}

export async function getDashboardData(dir = graphRoot()) {
  const layout = loadDashboardLayout(dir)
  const [events, tasksRes, watchRes, weather, news] = await Promise.all([
    listAgendaEvents({}, dir).catch(() => []),
    agenda({ action: "list", kind: "task" }, dir).catch(() => ({ items: [] })),
    agenda({ action: "list", kind: "watchlist" }, dir).catch(() => ({ items: [] })),
    fetchWeather(layout.city),
    fetchNews(layout.newsFeedUrl),
  ])

  const customSymbols = ((watchRes as { items?: Array<{ text: string }> }).items ?? [])
    .map((i) => i.text.trim().toUpperCase())
    .filter((s) => /^[A-Z0-9^][A-Z0-9.=^-]{0,20}$/.test(s))
  const symbols = Array.from(new Set([...customSymbols, ...layout.watchlist])).slice(0, 6)

  const quotes = await Promise.all(
    symbols.map(async (sym) => {
      try {
        return { ok: true, ...(await quote(sym)) }
      } catch (err) {
        return { ok: false, symbol: sym, error: err instanceof Error ? err.message : "Indisponível" }
      }
    }),
  )

  return {
    layout,
    market: quotes,
    agenda: events.slice(0, 8),
    weather,
    tasks: ((tasksRes as { items?: Array<{ id: string; text: string; done: boolean; date?: string }> }).items ?? []).slice(
      -12,
    ),
    news,
  }
}

export interface MemoryTimelineEntry {
  id: string
  source: "dot" | "network"
  kind: string
  title: string
  detail: string
  date: string
  done?: boolean
}

export function getMemoryTimeline(dir = graphRoot()): MemoryTimelineEntry[] {
  const entries: MemoryTimelineEntry[] = []

  const dotsFile = dotFile(dir)
  if (existsSync(dotsFile)) {
    try {
      const items = JSON.parse(readFileSync(dotsFile, "utf8")) as Array<{
        id: string
        kind: string
        text: string
        date?: string
        done?: boolean
        createdAt?: string
        updatedAt?: string
      }>
      if (Array.isArray(items)) {
        for (const item of items) {
          entries.push({
            id: item.id,
            source: "dot",
            kind: item.kind,
            title: item.text.slice(0, 96),
            detail: item.text,
            date: item.createdAt || item.date || new Date(0).toISOString(),
            done: item.done,
          })
        }
      }
    } catch {
      // Ignore malformed file
    }
  }

  const redesDir = join(dir, "redes")
  if (existsSync(redesDir)) {
    try {
      for (const key of readdirSync(redesDir)) {
        const redeFile = join(redesDir, key, "rede.json")
        if (!existsSync(redeFile)) continue
        const graph = parseGraph(readFileSync(redeFile, "utf8"))
        if (!graph || graph.paused) continue
        for (const note of graph.notes) {
          if (!note.source) continue
          entries.push({
            id: note.id,
            source: "network",
            kind: note.source.group,
            title: note.title,
            detail: note.body || note.title,
            date: note.source.date,
          })
        }
      }
    } catch {
      // Ignore network read error
    }
  }

  return entries.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 120)
}

export interface ParsedCsvChart {
  headers: string[]
  labelColumn: string
  valueColumns: string[]
  labels: string[]
  series: Array<{ name: string; values: number[] }>
}

export function parseCsvToChartData(raw: string): ParsedCsvChart {
  const lines = raw
    .trim()
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  if (lines.length < 2) {
    return { headers: [], labelColumn: "", valueColumns: [], labels: [], series: [] }
  }
  const first = lines[0]!
  const delimiter = first.includes("\t") ? "\t" : first.includes(";") && !first.includes(",") ? ";" : ","
  const splitRow = (row: string) => row.split(delimiter).map((cell) => cell.trim().replace(/^"|"$/g, ""))

  const headers = splitRow(first)
  const rows = lines.slice(1).map(splitRow)
  const labels = rows.map((r, i) => r[0] || `Linha ${i + 1}`)
  const series: Array<{ name: string; values: number[] }> = []

  for (let col = 1; col < headers.length; col++) {
    const nums = rows.map((r) => {
      const clean = (r[col] || "").replace(/[R$\s%]/g, "").replace(",", ".")
      const n = Number(clean)
      return Number.isFinite(n) ? n : 0
    })
    if (nums.some((n) => n !== 0)) {
      series.push({ name: headers[col] || `Série ${col}`, values: nums })
    }
  }

  return {
    headers,
    labelColumn: headers[0] || "Item",
    valueColumns: series.map((s) => s.name),
    labels,
    series,
  }
}

export interface MindMapBranch {
  id: string
  title: string
  color: number
  children: Array<{ id: string; title: string }>
}

export interface KoreMindMap {
  root: string
  branches: MindMapBranch[]
}

export function buildMindMapFromText(text: string, fallbackTitle = "Mapa Mental"): KoreMindMap {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)

  let root = fallbackTitle
  const branches: MindMapBranch[] = []
  let currentBranch: MindMapBranch | null = null

  for (const line of lines) {
    if (/^#\s+/.test(line)) {
      root = line.replace(/^#\s+/, "").slice(0, 64)
      continue
    }
    if (/^#{2,3}\s+/.test(line) || (line.endsWith(":") && line.length <= 68)) {
      currentBranch = {
        id: "b-" + (branches.length + 1),
        title: line.replace(/^#{2,3}\s+/, "").replace(/:$/, "").slice(0, 64),
        color: branches.length % 5,
        children: [],
      }
      branches.push(currentBranch)
      continue
    }
    const clean = line.replace(/^[-*•\d.)]+\s+/, "").trim()
    if (!clean) continue
    if (!currentBranch) {
      if (branches.length === 0 && clean.length <= 56 && lines.length > 2) {
        root = clean
        continue
      }
      currentBranch = {
        id: "b-" + (branches.length + 1),
        title: clean.slice(0, 48),
        color: branches.length % 5,
        children: [],
      }
      branches.push(currentBranch)
    } else if (currentBranch.children.length < 6) {
      currentBranch.children.push({
        id: `${currentBranch.id}-${currentBranch.children.length + 1}`,
        title: clean.slice(0, 72),
      })
    } else {
      currentBranch = {
        id: "b-" + (branches.length + 1),
        title: clean.slice(0, 48),
        color: branches.length % 5,
        children: [],
      }
      branches.push(currentBranch)
    }
    if (branches.length >= 8) break
  }

  if (branches.length === 0 && lines.length > 0) {
    const sentences = text
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 8)
      .slice(0, 6)
    sentences.forEach((s, i) => {
      branches.push({
        id: `b-${i + 1}`,
        title: s.slice(0, 56),
        color: i % 5,
        children: [],
      })
    })
  }

  return { root, branches }
}

export interface ComparisonItem {
  name: string
  price?: string
  score: number
  pros: string[]
  cons: string[]
  verdict: string
}

export async function compareItems(
  input: Array<{ name: string; price?: string; score?: number; pros?: string[]; cons?: string[]; ticker?: string }>,
): Promise<ComparisonItem[]> {
  return Promise.all(
    input.map(async (item) => {
      let price = item.price || ""
      const pros = [...(item.pros ?? [])]
      const cons = [...(item.cons ?? [])]
      if (item.ticker?.trim()) {
        try {
          const q = await quote(item.ticker.trim())
          price = `${q.currency} ${q.price.toFixed(2)} (${q.exchange})`
          pros.unshift(`Cotação real consultada: ${price}`)
        } catch {
          cons.push(`Cotação indisponível para ${item.ticker}`)
        }
      }
      const score = Number.isFinite(item.score) ? Number(item.score) : Math.max(5, Math.min(10, 7 + pros.length - cons.length))
      return {
        name: item.name.trim(),
        price: price || "—",
        score,
        pros: pros.length ? pros : ["Bom custo-benefício geral"],
        cons: cons.length ? cons : ["Sem ressalvas cadastradas"],
        verdict: score >= 8 ? "Recomendado" : score >= 6.5 ? "Equilibrado" : "Avaliar com cautela",
      }
    }),
  )
}
