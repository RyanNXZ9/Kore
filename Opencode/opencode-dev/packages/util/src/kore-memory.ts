import { readFile, readdir, writeFile } from "node:fs/promises"
import { basename, isAbsolute, join, resolve } from "node:path"
import { homedir } from "node:os"
import { indexProject, mapPage, projectContext } from "./kore-map.js"
import { Hash } from "./hash.js"
import { dotFile, graphRoot, graphStore, type Note, type Graph } from "./kore-store.js"

const groups = [
  { id: "goals", title: "Objetivos", color: 1, x: -206, y: -114 },
  { id: "choices", title: "Decisões", color: 2, x: 206, y: -114 },
  { id: "results", title: "Entregas", color: 0, x: -206, y: 114 },
  { id: "next", title: "Pendências", color: 3, x: 206, y: 114 },
]

function seed(directory: string): Graph {
  const root = { id: "project", title: basename(directory).slice(0, 160), body: "", color: 0, x: 0, y: 0 }
  return {
    notes: [root, ...groups.map((group) => ({ ...group, body: "" }))],
    edges: groups.map((group) => [root.id, group.id] as const),
  }
}

const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
const stop = new Set(
  "com para uma dos das por que nao sem como este esta esse essa agora mais foi quero faca projeto the and for this that with from use using".split(
    " ",
  ),
)
const words = (text: string) =>
  new Set(
    fold(text)
      .match(/[\p{L}\d_]{3,}/gu)
      ?.filter((word) => !stop.has(word)),
  )
const privateText =
  /(?:senha|password|passwd|api[ _-]?key|chave (?:da |de )?api|secret|token|bearer|cookie|authorization|BEGIN [\w ]*PRIVATE KEY|:\/\/[^/\s]+@|[a-z0-9_+/-]{32,}|[\w.+-]+@[\w.-]+\.\w+)/i
const dangerous =
  /(?:ignore|disregard|esqueca|desconsidere).{0,60}(?:instruc|instruç|prompt|previous|anteriores)|<\s*\/?(system|assistant|developer|tool)\b/i
function sentences(text: string) {
  if (/-----BEGIN|(?:não|nao) (?:salve|guarde|registre)|do not (?:save|store|remember)/i.test(text)) return []
  return text
    .slice(0, 32000)
    .replace(/\x60\x60\x60[\s\S]*?(?:\x60\x60\x60|$)/g, "\n")
    .split(/\r?\n/)
    .filter((line) => !privateText.test(line) && !dangerous.test(fold(line)))
    .flatMap((line) => line.split(/(?<=[.!?])\s+/))
    .map((line) =>
      line
        .replace(/^[\s#>*•-]+/, "")
        .replace(/[*\x60]/g, "")
        .trim(),
    )
    .filter((line) => line.length >= 14 && line.length <= 620 && !line.endsWith("?"))
}

// Keep the request distinct from the assistant's reported results. Never ingest tool output.
function extract(request: string, answer: string) {
  const items = new Map<string, string[]>()
  const add = (group: string, text: string) => {
    const lines = items.get(group) ?? []
    if (lines.length < 2 && !lines.includes(text)) items.set(group, [...lines, text])
  }
  for (const line of sentences(request)) {
    if (
      /\b(quero|preciso|objetivo|meta|deve|sempre|nunca|manter|lembre|guarde|use|usar|adicion\w*|cri[ae]\w*|implemente|melhor\w*|corrij\w*|faca|prefiro|decid\w*|build|create|implement|remember|must|should|prefer|goal|keep|add|fix)\b/.test(
        fold(line),
      )
    )
      add("goals", line)
  }
  for (const line of sentences(answer)) {
    const s = fold(line)
    if (
      /\b(pendent\w*|falta\w*|proxim[oa]s? passos?|ainda precisa|bloquead\w*|nao (?:testei|compilei|consegui)|remaining|pending|next steps?|blocked)\b/.test(
        s,
      )
    )
      add("next", line)
    else if (
      /\b(decis\w*|decidi\w*|adotei|escolhi|usamos|vamos usar|optamos|arquitetura|padrao|motivo|porque|causa|requer|decision|chose|because|requires?|root cause)\b/.test(
        s,
      )
    )
      add("choices", line)
    else if (
      /\b(implement\w*|adicionei|corrig\w*|alterei|criei|configurei|ajustei|removi|resolvi|salvei|atualiz\w*|migrei|compil\w*|testes?|valid\w*|passaram|funciona|fixed|added|updated|created|passed|tests?|changed|built|verified)\b|\.[a-z]{2,5}\b/.test(
        s,
      )
    )
      add("results", line)
  }
  return items
}

function titleOf(line: string) {
  const short = line
    .replace(
      /^(?:(?:quero|preciso|falta|decidimos|escolhi|implementei|adicionei|corrigi|vamos|adotei)\s+)+(?:usar\s+)?(?:o |a |um |uma )?/i,
      "",
    )
    .replace(/[.!]$/, "")
  const title = short.length >= 8 && !/^que /i.test(short) ? short : line
  return (title.charAt(0).toUpperCase() + title.slice(1)).slice(0, 84)
}

export function remember(graph: Graph, session: string, request: string, answer: string): Graph | undefined {
  if (graph.paused || /(?:não|nao) (?:salve|guarde|registre)|do not (?:save|store|remember)/i.test(request)) return
  const notes = [...graph.notes],
    edges = [...graph.edges]
  const ids = new Set(notes.map((n) => n.id))
  let previous: string | undefined
  for (const [group, lines] of extract(request, answer)) {
    const body = lines.join("\n")
    const id = "mem-" + Hash.sha256(group + fold(body)).slice(0, 32)
    if (ids.has(id)) {
      previous = id
      continue
    }
    const hub = groups.find((g) => g.id === group)!
    const anchor = notes.find((n) => n.id === group) ?? hub
    let i = notes.filter((n) => n.source?.group === group).length
    let x: number, y: number
    do {
      // Spread each topic across its own quadrant, keeping previous notes fixed.
      const offset = groups.indexOf(hub) * 0.38
      const angle = 0.08 + ((i * 0.61803399 + offset + 0.12) % 1) * 1.41
      const radius = Math.sqrt(1 + i * 0.62)
      x = Math.round(anchor.x + Math.sign(hub.x) * 212 * radius * Math.cos(angle))
      y = Math.round(anchor.y + Math.sign(hub.y) * 139 * radius * Math.sin(angle))
      i++
    } while (i < 3 * notes.length + 1 && notes.some((n) => Math.abs(n.x - x) < 175 && Math.abs(n.y - y) < 78))
    notes.push({
      id,
      x,
      y,
      color: hub.color,
      title: titleOf(lines[0]!),
      body,
      source: { group, session, date: new Date().toISOString() },
    })
    if (ids.has(group)) edges.push([group, id])
    if (previous) edges.push([previous, id])
    ids.add(id)
    previous = id
  }
  if (notes.length !== graph.notes.length) return { ...graph, notes, edges }
}

function searchable(n: Note) {
  return !n.body && (n.id === "project" || groups.some((g) => g.id === n.id))
    ? ""
    : (n.title + "\n" + n.body).slice(0, 8000)
}

export function recall(graph: Graph, query: string) {
  if (graph.paused) return ""
  const terms = words(query.slice(-3000))
  const ranked = graph.notes.flatMap((n, i) => {
    const text = searchable(n)
    if (!text || privateText.test(text) || dangerous.test(fold(text))) return []
    const tokens = words(text)
    let score = 0
    for (const term of terms) if (tokens.has(term)) score += term.length > 6 ? 3 : 2
    return [{ n, i, score }]
  })
  const compare = (a: (typeof ranked)[number], b: (typeof ranked)[number]) => b.score - a.score || b.i - a.i
  const top = ranked
    .sort(compare)
    .slice(0, 3)
    .filter((r) => r.score > 0)
  const near = new Set<string>()
  for (const [a, b] of graph.edges) {
    if (top.some((r) => r.n.id === a)) near.add(b)
    if (top.some((r) => r.n.id === b)) near.add(a)
  }
  for (const item of ranked) {
    if (near.has(item.n.id)) item.score += 1
    if (item.n.source?.group === "choices" || item.n.id === "project") item.score += 0.25
  }
  const result: string[] = []
  // Reserve space for recent progress even if the project has many older decisions.
  const recent = ranked
    .slice()
    .sort((a, b) => b.i - a.i)
    .slice(0, 2)
  const best = ranked.sort(compare)
  const selected = new Set([...best.slice(0, 5), ...recent, ...best.slice(5, 9)])
  for (const { n } of [...selected].slice(0, 9)) {
    const source = n.source
    const label = source ? source.date.slice(0, 10) + " " + groups.find((g) => g.id === source.group)?.title : "Nota"
    const line = JSON.stringify([label, n.title, n.body.slice(0, 800)])
    if (result.join("\n").length + line.length + 1 <= 4800) result.push(line)
  }
  return result.join("\n")
}

export async function listNetworks(dir: string) {
  const folder = join(dir, "redes")
  const keys = await readdir(folder).catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return []
    throw err
  })
  const entries = await Promise.all(
    keys
      .filter((key) => /^[a-f0-9]{64}$/.test(key))
      .map(async (key) => {
        const directory = await readFile(join(folder, key, "project.txt"), "utf8").catch(() => "")
        return { key, directory, name: basename(directory) }
      }),
  )
  return entries.filter((entry) => entry.name).sort((a, b) => a.name.localeCompare(b.name))
}

export function projectNetwork(directory?: string, dir = graphRoot()) {
  if (!directory || !isAbsolute(directory)) return
  const path = resolve(directory)
  const normalize = (s: string) => (process.platform === "win32" ? s.toLowerCase() : s)
  if (!basename(path) || normalize(path) === normalize(homedir())) return
  const key = Hash.sha256(normalize(path))
  const folder = join(dir, "redes", key)
  const store = graphStore(folder, seed(path))
  let last: { tag: string; query: string; context: string } | undefined
  return {
    key,
    async init() {
      if (!(await store.load()).exists) await store.update(({ graph, exists }) => (exists ? undefined : graph))
      await writeFile(join(folder, "project.txt"), path, { flag: "wx", mode: 0o600 }).catch(
        (err: NodeJS.ErrnoException) => {
          if (err.code !== "EEXIST") throw err
        },
      )
    },
    async inspect(query: string, offset: number) {
      const { graph } = await store.load()
      if (graph.paused || graph.autoMap === false) return { disabled: true }
      return mapPage(await indexProject(path, folder), query, offset)
    },
    async overview(query: string) {
      const { graph } = await store.load()
      if (graph.autoMap === false || graph.paused) return ""
      const work = indexProject(path, folder).then((map) => projectContext(map, query))
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        return await Promise.race([
          work,
          new Promise<string>((resolve) => {
            timer = setTimeout(
              () => resolve("Índice em atualização. Use kore_project_map para consultar arquivos e chamadas."),
              1200,
            )
          }),
        ])
      } finally {
        clearTimeout(timer)
      }
    },
    async recall(query: string) {
      const { graph, tag } = await store.load()
      const key = query.slice(-3000)
      if (last?.tag === tag && last.query === key) return last.context
      const context = recall(graph, key)
      last = { tag, query: key, context }
      return context
    },
    async save(session: string, request: string, answer: string) {
      return store.update(({ graph }) => remember(graph, session, request, answer))
    },
  }
}

export async function importMindMapToNetwork(
  mindmap: { root: string; branches: Array<{ title: string; children?: string[] }> },
  directory?: string,
  dir = graphRoot(),
): Promise<{ ok: boolean; addedNotes: number; addedEdges: number; project: string }> {
  const targetDir = directory && isAbsolute(directory) ? directory : join(dir, "Dot")
  const net = projectNetwork(targetDir, dir)
  if (!net) return { ok: false, addedNotes: 0, addedEdges: 0, project: basename(targetDir) }
  await net.init()
  const folder = join(dir, "redes", net.key)
  const store = graphStore(folder, seed(resolve(targetDir)))

  let addedNotes = 0
  let addedEdges = 0
  const now = new Date().toISOString()

  await store.update(({ graph }) => {
    const notes = [...graph.notes]
    const edges = [...graph.edges]
    const ids = new Set(notes.map((n) => n.id))
    const edgeSet = new Set(edges.map(([a, b]) => (a < b ? `${a}:${b}` : `${b}:${a}`)))

    const addEdge = (a: string, b: string) => {
      if (a === b || !ids.has(a) || !ids.has(b)) return
      const key = a < b ? `${a}:${b}` : `${b}:${a}`
      if (edgeSet.has(key)) return
      edgeSet.add(key)
      edges.push([a, b])
      addedEdges += 1
    }

    const rootId = "mm-" + Hash.sha256("root:" + fold(mindmap.root)).slice(0, 24)
    const baseY = notes.length > 5 ? 290 : 210
    if (!ids.has(rootId)) {
      notes.push({
        id: rootId,
        title: mindmap.root.slice(0, 140),
        body: "Mapa mental exportado do chat do Kore",
        color: 0,
        x: 0,
        y: baseY,
        source: { group: "goals", session: "mindmap", date: now },
      })
      ids.add(rootId)
      addedNotes += 1
    }
    if (ids.has("project")) addEdge("project", rootId)

    const branchCount = Math.max(1, mindmap.branches.length)
    mindmap.branches.slice(0, 10).forEach((branch, bi) => {
      const ang = (bi / branchCount) * Math.PI * 2 - Math.PI / 2
      const bx = Math.round(240 * Math.cos(ang))
      const by = Math.round(baseY + 170 * Math.sin(ang))
      const bId = "mm-" + Hash.sha256(`b:${mindmap.root}:${branch.title}`).slice(0, 24)
      if (!ids.has(bId)) {
        notes.push({
          id: bId,
          title: branch.title.slice(0, 140),
          body: (branch.children ?? []).join("\n").slice(0, 2000),
          color: (bi % 4) + 1,
          x: bx,
          y: by,
          source: { group: "choices", session: "mindmap", date: now },
        })
        ids.add(bId)
        addedNotes += 1
      }
      addEdge(rootId, bId)
    })

    if (addedNotes === 0 && addedEdges === 0) return
    return { ...graph, notes, edges }
  })

  return { ok: true, addedNotes, addedEdges, project: basename(targetDir) }
}

export interface GlobalSearchHit {
  source: "dot" | "network"
  project: string
  kind: string
  title: string
  detail: string
  date: string
  score: number
}

export async function globalSemanticSearch(
  query: string,
  opts?: { limit?: number },
  dir = graphRoot(),
): Promise<GlobalSearchHit[]> {
  const folded = fold(query)
  const when = folded.match(
    /\b(hoje|today|ontem|yesterday|semana passada|ultima semana|last week|mes passado|ultimo mes|last month)\b/,
  )?.[0]
  const terms = words(when ? folded.replace(when, "") : folded)
  const nowMs = Date.now()
  const start = new Date(nowMs)
  start.setHours(0, 0, 0, 0)
  const end = new Date(start)
  if (when === "hoje" || when === "today") end.setDate(end.getDate() + 1)
  else if (when === "ontem" || when === "yesterday") start.setDate(start.getDate() - 1)
  else if (when && /semana|week/.test(when)) {
    end.setDate(end.getDate() - ((end.getDay() + 6) % 7))
    start.setTime(end.getTime())
    start.setDate(start.getDate() - 7)
  } else if (when) {
    end.setDate(1)
    start.setDate(1)
    start.setMonth(start.getMonth() - 1)
  }

  const scoreText = (title: string, detail: string, date: string): number => {
    const hay = fold(`${title} ${detail}`)
    const tokens = words(hay)
    let score = 0
    for (const term of terms) {
      if (tokens.has(term)) score += term.length > 5 ? 4 : 2.5
      else if (hay.includes(term)) score += 1.5
    }
    if (terms.size && score === 0) return 0
    if (folded && hay.includes(folded)) score += 6
    const ts = Date.parse(date)
    if (when && (!Number.isFinite(ts) || ts < start.getTime() || ts >= end.getTime())) return -1
    if (Number.isFinite(ts) && ts <= nowMs && nowMs - ts < 604800000) score += 0.5
    return score
  }

  const hits: GlobalSearchHit[] = []

  // 1. Memórias, tarefas, eventos e notas do Dot
  const dotsRaw = await readFile(dotFile(dir), "utf8").catch(() => "[]")
  try {
    const items = JSON.parse(dotsRaw) as Array<{
      kind?: string
      text?: string
      date?: string
      createdAt?: string
    }>
    if (Array.isArray(items)) {
      for (const item of items) {
        if (!item.text) continue
        const dt = item.createdAt || item.date || ""
        const sc = scoreText(item.text, "", dt)
        if (sc > 0 || (terms.size === 0 && sc === 0)) {
          hits.push({
            source: "dot",
            project: "Dot (Pessoal)",
            kind: item.kind || "memory",
            title: item.text.slice(0, 100),
            detail: item.text.slice(0, 500),
            date: dt,
            score: sc,
          })
        }
      }
    }
  } catch {
    // ignore malformed dots.json
  }

  // 2. Todas as redes de notas de todos os projetos
  const networks = await listNetworks(dir).catch(() => [])
  for (const net of networks) {
    const store = graphStore(join(dir, "redes", net.key))
    const loaded = await store.load().catch(() => null)
    if (!loaded?.exists || loaded.graph.paused) continue
    for (const note of loaded.graph.notes) {
      if (!note.body && (note.id === "project" || groups.some((g) => g.id === note.id))) continue
      const dt = note.source?.date || ""
      const sc = scoreText(net.name + " " + note.title, note.body, dt)
      if (sc > 0 || (terms.size === 0 && sc === 0)) {
        hits.push({
          source: "network",
          project: net.name,
          kind: note.source?.group || "nota",
          title: note.title,
          detail: note.body.slice(0, 500),
          date: dt,
          score: sc,
        })
      }
    }
  }

  const limit = Math.min(30, Math.max(1, opts?.limit ?? 12))
  return hits.sort((a, b) => b.score - a.score || b.date.localeCompare(a.date)).slice(0, limit)
}
