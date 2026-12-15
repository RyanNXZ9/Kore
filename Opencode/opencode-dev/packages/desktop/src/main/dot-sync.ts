import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync, rmSync } from "node:fs"
import { randomUUID } from "node:crypto"
import { join, dirname } from "node:path"
import { Flock } from "@opencode/util/flock"

export type Item = {
  id: string
  kind: string
  text: string
  date?: string
  done: boolean
  updatedAt?: string
  createdAt?: string
}
type Snapshot = { revision: number; items: Item[] }
export type State = Snapshot & { enabled: boolean; synced?: string }
export function read<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(file, "utf8"))
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return fallback
    throw e
  }
}
export function atomic(file: string, value: string) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = file + "." + randomUUID()
  try {
    writeFileSync(tmp, value, { flag: "wx", mode: 0o600 })
    renameSync(tmp, file)
  } finally {
    rmSync(tmp, { force: true })
  }
}
function same(a?: Item, b?: Item) {
  return (
    a?.id === b?.id &&
    a?.text === b?.text &&
    a?.kind === b?.kind &&
    !!a?.done === !!b?.done &&
    a?.date === b?.date &&
    a?.updatedAt === b?.updatedAt
  )
}
export function merge(base: Item[], local: Item[], remote: Item[]) {
  const index = (rows: Item[]) => new Map(rows.map((x) => [x.id, x]))
  const b = index(base),
    l = index(local),
    r = index(remote)
  const out: Item[] = []
  for (const id of new Set([...r.keys(), ...l.keys()])) {
    const before = b.get(id),
      here = l.get(id),
      there = r.get(id)
    // Deletion propagates only against an unchanged copy. A concurrent edit survives.
    const chosen = same(here, before)
      ? there
      : same(there, before)
        ? here
        : !here
          ? there
          : !there
            ? here
            : (here.updatedAt || here.createdAt || "") > (there.updatedAt || there.createdAt || "")
              ? here
              : there
    if (chosen) out.push(chosen)
  }
  return out
}
export function paths(root: string, id: string) {
  if (!/^[a-f0-9]{32}$/.test(id)) throw Error("Conta inválida")
  return {
    file: join(root, "dots-" + id + ".json"),
    meta: join(root, "dot-cloud", id + ".json"),
    marker: join(root, "dot-active"),
  }
}
export const blank: State = { enabled: false, revision: -1, items: [] }
export async function synchronize(
  root: string,
  id: string,
  request: (payload: Partial<Snapshot>) => Promise<Partial<Snapshot>>,
  valid: () => boolean,
) {
  const { file, meta } = paths(root, id)
  const state = read(meta, blank)
  if (!state.enabled) return
  const local = read<Item[]>(file, state.items)
  const response = await request({ revision: state.revision })
  if (!valid()) return
  if (!Number.isSafeInteger(response.revision) || response.revision! < state.revision)
    throw Error("Histórico incompleto.")
  const remote = response.items ?? (response.revision === state.revision ? state.items : undefined)
  if (!Array.isArray(remote)) throw Error("Resposta inválida.")
  const items = merge(state.items, local, remote)
  const changed = items.length !== remote.length || items.some((item, i) => !same(item, remote[i]))
  const next = changed
    ? await request({ revision: response.revision, items })
    : { revision: response.revision, items: remote }
  if (!valid() || !Array.isArray(next.items) || !Number.isSafeInteger(next.revision)) return
  const synced = next.items
  await Flock.withLock(
    file,
    async () => {
      if (!valid()) return
      const current = read<Item[]>(file, local)
      const updated = merge(local, current, synced)
      if (!existsSync(file) || JSON.stringify(updated) !== JSON.stringify(current)) atomic(file, JSON.stringify(updated))
      atomic(
        meta,
        JSON.stringify({ enabled: true, revision: next.revision, items: synced, synced: new Date().toISOString() }),
      )
    },
    { dir: join(root, "locks"), timeoutMs: 3000 },
  )
}
