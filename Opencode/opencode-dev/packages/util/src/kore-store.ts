import { readFileSync } from "node:fs"
import { randomUUID } from "node:crypto"
import { mkdir, stat, readFile, rename, rm, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { Schema } from "effect"
import { Flock } from "./flock.js"
import { Hash } from "./hash.js"

const id = Schema.String.check(Schema.isPattern(/^[a-z0-9-]{1,64}$/i))
const note = Schema.Struct({
  id,
  title: Schema.String.check(Schema.isMaxLength(160)),
  body: Schema.String.check(Schema.isMaxLength(100_000)),
  color: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 })),
  x: Schema.Finite,
  y: Schema.Finite,
  source: Schema.optionalKey(
    Schema.Struct({
      session: Schema.String,
      date: Schema.String,
      group: id,
    }),
  ),
})
const decode = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      autoMap: Schema.optionalKey(Schema.Boolean),
      paused: Schema.optionalKey(Schema.Boolean),
      notes: Schema.Array(note),
      edges: Schema.Array(Schema.Tuple([id, id])),
    }),
  ),
)

export function parse(text: string) {
  const result = decode(text)
  if (result._tag === "None") return
  const graph = result.value
  const ids = new Set(graph.notes.map((n) => n.id))
  if (ids.size !== graph.notes.length) return
  const links = new Set<string>()
  for (const [a, b] of graph.edges) {
    if (a === b || !ids.has(a) || !ids.has(b)) return
    const key = a < b ? a + ":" + b : b + ":" + a
    if (links.has(key)) return
    links.add(key)
  }
  return graph
}

const base =
  process.platform === "win32"
    ? process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local")
    : process.env.XDG_DATA_HOME || join(homedir(), ".local", "share")

export const graphRoot = () => join(base, "Kore")
// All processes (including the bundled CLI) must read the same account partition.
export function dotFile(dir = graphRoot()) {
  try {
    const id = readFileSync(join(dir, "dot-active"), "utf8").trim()
    if (!/^[a-f0-9]{32}$/.test(id)) throw Error("Invalid Dot profile")
    return join(dir, "dots-" + id + ".json")
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err
    return join(dir, "dots.json")
  }
}
export const maxBytes = 8 * 1024 * 1024
export type Graph = NonNullable<ReturnType<typeof parse>>
export type Note = Graph["notes"][number]

function snapshot(graph: Graph) {
  const text = JSON.stringify(graph)
  return { graph, text, tag: '"' + Hash.sha256(text) + '"' }
}

export function graphStore(dir: string, initial: Graph = { notes: [], edges: [] }) {
  const path = join(dir, "rede.json")
  let cache: { stamp: string; value: ReturnType<typeof snapshot> } | undefined
  async function load() {
    const info = await stat(path, { bigint: true }).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== "ENOENT") throw err
    })
    if (!info) return { ...snapshot(initial), exists: false }
    const stamp = [info.ino, info.size, info.mtimeNs].join("/")
    if (cache?.stamp !== stamp) {
      const graph = parse(await readFile(path, "utf8"))
      if (!graph) throw new Error("rede.json inválida")
      cache = { stamp, value: snapshot(graph) }
    }
    return { ...cache.value, exists: true }
  }

  async function update(change: (value: Awaited<ReturnType<typeof load>>) => Graph | undefined) {
    await mkdir(dir, { recursive: true })
    return Flock.withLock(
      path,
      async () => {
        const graph = change(await load())
        if (!graph) return
        const next = snapshot(graph)
        if (Buffer.byteLength(next.text) > maxBytes) throw new Error("Rede acima de 8 MB")
        const tmp = path + "." + randomUUID()
        try {
          await writeFile(tmp, next.text, { mode: 0o600, flag: "wx" })
          await rename(tmp, path)
          cache = undefined
        } finally {
          await rm(tmp, { force: true })
        }
        return next
      },
      { dir: join(dir, "locks"), timeoutMs: 3000 },
    )
  }
  return { load, update }
}
