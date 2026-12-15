import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { createHash } from "node:crypto"
import { join } from "node:path"
import { mkdir, readFile, appendFile, realpath, writeFile, stat as info } from "node:fs/promises"
import { graphRoot } from "./kore-store.js"

export function relevant(paths: string[], goal: string, changed: string[]) {
  const terms = [
    ...new Set(
      goal
        .toLowerCase()
        .split(/[^\p{L}\d_-]+/u)
        .filter((s) => s.length > 2),
    ),
  ]
  const edits = new Set(changed)
  return paths
    .filter(
      (p) =>
        p && !/(^|\/)(\.env|\.git|node_modules|dist|build|vendor|secrets?|credentials)|\.pem$|\.key$|\.lock$/i.test(p),
    )
    .map((path) => ({
      path,
      score: terms.reduce(
        (sum, t) => sum + (path.toLowerCase().includes(t) ? 5 : 0),
        edits.has(path) ? 3 : /README|package.json|Cargo.toml|pyproject.toml|AGENTS.md/i.test(path) ? 2 : 0,
      ),
    }))
    .filter((p) => p.score)
    .sort((a, b) => b.score - a.score)
    .slice(0, 16)
    .map((p) => p.path)
}
export async function flight(dir: string, input: Record<string, any>, base = graphRoot()) {
  const root = await realpath(dir)
  const hash = createHash("sha256")
    .update(process.platform === "win32" ? root.toLowerCase() : root)
    .digest("hex")
  const folder = join(base, "dev", "flights", hash)
  const file = join(folder, "events.jsonl")
  const archive = join(folder, "replay.json")
  if (input.action === "flight.chats") {
    if (!Array.isArray(input.events) || input.events.length > 5000) throw Error("Histórico grande demais.")
    const events = input.events.map((e) => ({
      at: Number(e.at),
      title: String(e.title).slice(0, 180),
      body: String(e.body).slice(0, 1800),
    }))
    await mkdir(folder, { recursive: true })
    await writeFile(archive, JSON.stringify(events), { mode: 0o600 })
    return events.length
  }
  if (input.action === "flight.replay") {
    const chats = JSON.parse(await readFile(archive, "utf8").catch(() => "[]"))
    return Array.isArray(chats) ? chats : []
  }
  if (input.action === "flight.log") {
    await mkdir(folder, { recursive: true })
    const event = { at: Date.now(), title: String(input.title).slice(0, 160), body: String(input.body).slice(0, 4000) }
    await appendFile(file, JSON.stringify(event) + "\n", { mode: 0o600 })
    return event
  }
  if (input.action === "flight.forget") {
    await mkdir(folder, { recursive: true })
    await writeFile(file, "")
    await writeFile(archive, "[]")
    return []
  }
  if (input.action === "flight.history") {
    const lines = (await readFile(file, "utf8").catch(() => "")).trim().split("\n").slice(-1000)
    return lines.flatMap((line) => {
      try {
        return [JSON.parse(line)]
      } catch {
        return []
      }
    })
  }
  async function git(args: string[]) {
    const { stdout } = await promisify(execFile)("git", ["-C", root, ...args], {
      timeout: 12000,
      windowsHide: true,
      maxBuffer: 16000000,
    })
    return stdout
  }
  const diff = await git(["status", "--porcelain=v1", "-z", "--untracked-files=all", "--", "."])
  const changed = diff
    .split("\0")
    .filter(Boolean)
    .map((p) => p.slice(3))
  if (input.action === "flight.watch") {
    const stat = await git(["diff", "--no-ext-diff", "--no-textconv", "HEAD", "--", "."]).catch(() => "")
    const times = await Promise.all(
      changed
        .slice(0, 100)
        .filter((p) => !p.includes(".."))
        .map((p) =>
          info(join(root, p))
            .then((s) => s.mtimeMs)
            .catch(() => 0),
        ),
    )
    return createHash("sha256")
      .update(diff + stat + times.join(","))
      .digest("hex")
  }
  const files = (await git(["ls-files", "-z", "-co", "--exclude-standard", "--", "."])).split("\0")
  return relevant(files, String(input.goal), changed)
}
