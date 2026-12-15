import { snapshot } from "./kore-gguf-snapshot"

type Entry = { type: string; path: string; size?: number }
type Tree = { entries?: Entry[]; cached?: boolean; retryAt?: number }
const saved = new Map<string, { at: number; entries: Entry[] }>()
const pending = new Map<string, Promise<Tree>>()
let blockedUntil = 0

function resetTime(headers: Headers) {
  const retry = headers.get("retry-after")?.trim()
  const seconds = headers.get("ratelimit")?.match(/;\s*t\s*=\s*(\d+)/i)?.[1]
  const now = Date.now()
  const until = retry && !/^\d+$/.test(retry) ? Date.parse(retry) : now + Number(retry || 0) * 1000
  return Math.max(now + 1000, until || 0, now + Number(seconds ?? (until > now ? 0 : 60)) * 1000) + 500
}

async function read(repo: string, key: string): Promise<Tree> {
  if (Date.now() >= blockedUntil) {
    const res = await fetch("https://huggingface.co/api/models/" + repo + "/tree/main?recursive=true", {
      headers: { "User-Agent": "Kore-Desktop" },
      signal: AbortSignal.timeout(15_000),
    })
    if (res.ok) {
      const entries = (await res.json()) as Entry[]
      if (!Array.isArray(entries)) throw Error("Lista de arquivos inválida.")
      if (saved.size >= 64) saved.delete(saved.keys().next().value!)
      saved.set(key, { at: Date.now(), entries })
      return { entries }
    }
    if (res.status !== 429) throw Error("Hugging Face retornou HTTP " + res.status + ".")
    blockedUntil = Math.max(blockedUntil, resetTime(res.headers))
  }
  const entries = saved.get(key)?.entries ?? snapshot[key]?.map(([path, size]) => ({ type: "file", path, size }))
  return entries ? { entries, cached: true } : { retryAt: blockedUntil }
}

export function modelTree(repo: string): Promise<Tree> {
  const key = repo.toLowerCase()
  const hit = saved.get(key)
  if (hit && Date.now() - hit.at < 30 * 60_000) return Promise.resolve({ entries: hit.entries })
  const existing = pending.get(key)
  if (existing) return existing
  const task = read(repo, key).finally(() => pending.delete(key))
  pending.set(key, task)
  return task
}
