import { flight } from "./kore-flight.js"
import { indexProject, savedIndex, projectFiles, summaryFile, writeSummaries } from "./kore-map.js"
import { realpath, open, readFile, mkdir, writeFile, rename, rm } from "node:fs/promises"
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { createHash, randomUUID } from "node:crypto"
import { basename, join, dirname, relative, isAbsolute, sep } from "node:path"
import { graphStore, graphRoot, parse, maxBytes } from "./kore-store.js"
import { projectNetwork, listNetworks } from "./kore-memory.js"

export async function openGraph(html: string, dir = graphRoot(), project?: string, parent?: string) {
  const active = projectNetwork(project, dir)
  await active?.init()
  const route = "/" + randomUUID() + "/"
  const sources = new Map<
    string,
    { root: string; files: string[]; allowed: string[]; lookup?: { root: string; ids: Map<string, number> } }
  >()
  const directories = new Map<string, string>()
  const noteTags = new Map<string, string>()
  const mirrored = new Map<string, Map<string, string>>()
  async function syncNotes(url: string, graph: NonNullable<ReturnType<typeof parse>>, tag: string) {
    if (!parent || noteTags.get(url) === tag) return
    const key = url.slice((route + "data/").length)
    const folder = key ? join(dir, "redes", key, "markdown", "notas") : join(dir, "markdown", "notas")
    await mkdir(folder, { recursive: true })
    const next = new Map<string, string>()
    for (const note of graph.notes) {
      const file = join(folder, "nota-" + note.id + ".md")
      const text = "# " + note.title + "\n\n" + note.body + "\n"
      const old = await readFile(file, "utf8").catch(() => "")
      next.set(file, text)
      if (old === text) continue
      const temp = file + "." + randomUUID()
      await writeFile(temp, text, { mode: 0o600 })
      await rename(temp, file)
    }
    for (const [file, content] of mirrored.get(url) ?? []) {
      if (!next.has(file) && (await readFile(file, "utf8").catch(() => null)) === content)
        await rm(file, { force: true })
    }
    mirrored.set(url, next)
    noteTags.set(url, tag)
  }
  const stores = new Map([["data", graphStore(dir)]])
  async function handle(req: IncomingMessage, res: ServerResponse) {
    const send = (code: number, body = "") => {
      res.writeHead(code)
      res.end(body)
    }
    res.setHeader("Cache-Control", "no-store")
    res.setHeader("Referrer-Policy", "no-referrer")
    res.setHeader("X-Content-Type-Options", "nosniff")
    if (req.headers.host !== host) return send(403)
    if (req.url === route && req.method === "GET") {
      res.setHeader("Content-Type", "text/html; charset=utf-8")
      res.setHeader(
        "Content-Security-Policy",
        `default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors ${parent ?? "'none'"}; base-uri 'none'`,
      )
      return send(200, html)
    }
    if (req.url === route + "projects" && req.method === "GET") {
      const projects = await listNetworks(dir)
      if (parent)
        for (const entry of projects) {
          if (projectNetwork(entry.directory, dir)?.key === entry.key)
            directories.set(route + "files/" + entry.key, entry.directory)
        }
      for (const { key } of projects) stores.set("data/" + key, graphStore(join(dir, "redes", key)))
      res.setHeader("Content-Type", "application/json")
      return send(200, JSON.stringify({ active: active?.key, projects }))
    }
    const [pathname, mode] = (req.url ?? "").split("?")
    const directory = directories.get(pathname!)
    if (directory && req.method === "GET") {
      res.setHeader("Content-Type", "application/json")
      const key = pathname!.slice((route + "files/").length)
      const folder = join(dir, "redes", key)
      const state = await graphStore(folder).load()
      async function publish(root: string, allowed: string[], map: Awaited<ReturnType<typeof projectFiles>>) {
        if (allowed.length > 1) await writeSummaries(map, folder)
        const token = randomUUID()
        sources.clear()
        sources.set(token, { root, allowed, files: map.files })
        send(
          200,
          JSON.stringify({
            ...map,
            token,
            systems: allowed.map((path) => ({
              name: basename(path),
              prefix: relative(root, path).split(sep).join("/"),
            })),
          }),
        )
      }
      if (mode && /^(timeline|health|flow)=/.test(mode)) {
        const [action, value] = mode.split("=")
        const [id, offset] = (value??"").split(":")
        if(offset!==undefined && (action!=="timeline"||!/^\d{1,8}$/.test(offset)))return send(400)
        const skip=Number(offset||0)
        const source = sources.get(id!)
        if (!source || !source.allowed.includes(directory)) return send(403)
        const root = await realpath(directory)
        if (source.lookup?.root !== root) {
          source.lookup = {
            root,
            ids: new Map(
              source.files.map((file, index) => [relative(root, join(source.root, file)).split(sep).join("/"), index]),
            ),
          }
        }
        const ids = source.lookup.ids
        if (action === "timeline") {
          const journal = skip ? [] : (
            await Promise.all(["flight.history", "flight.replay"].map((action) => flight(root, { action }, dir)))
          ).flatMap((rows) => (Array.isArray(rows) ? rows : []))
          const { stdout } = await promisify(execFile)(
            "git",
            [
              "-C",
              root,
              "-c",
              "core.quotePath=false",
              "log",
              "--relative",
              "--no-ext-diff",
              "--no-renames",
              "--format=%x1e%ct %h %s",
              "-500",
              "--skip="+skip,
              "--name-only",
              "--",
              ".",
            ],
            { timeout: 8000, maxBuffer: 16000000, windowsHide: true },
          ).catch(() => ({ stdout: "" }))
          return send(
            200,
            JSON.stringify([
              ...stdout
                .split("\x1e")
                .slice(1)
                .reverse()
                .map((entry) => {
                  const [title, ...paths] = entry.trim().split(/\r?\n/)
                  return {
                    at: Number(title?.split(" ")[0]) * 1000,
                    title: title?.slice(title.indexOf(" ") + 1),
                    changed: paths.filter(Boolean).length,
                    files: paths.map((path) => ids.get(path)).filter((id) => id !== undefined),
                  }
                }),
              ...(Array.isArray(journal) ? journal : []).map((event: any) => ({ ...event, files: [] })),
            ]),
          )
        }
        async function local(name: string) {
          const path = join(root, name)
          if (
            relative(root, await realpath(path)) !== relative(root, path) ||
            relative(root, path).startsWith("..") ||
            isAbsolute(relative(root, path))
          )
            throw Error("Invalid path")
          return open(path, "r")
        }
        if (action === "flow") {
          const handle = await local(".kore-flow.jsonl").catch(() => undefined)
          if (!handle) return send(200, "[]")
          try {
            const size = (await handle.stat()).size
            const buffer = Buffer.alloc(Math.min(size, 32768))
            await handle.read(buffer, 0, buffer.length, size - buffer.length)
            const events = []
            for (const line of buffer.toString().split("\n").slice(-100)) {
              try {
                const { from, to, time } = JSON.parse(line)
                if (ids.has(from) && ids.has(to) && Math.abs(Date.now() - Number(time)) < 3000)
                  events.push([ids.get(from), ids.get(to)])
              } catch {}
            }
            return send(200, JSON.stringify(events))
          } finally {
            await handle.close()
          }
        }
        const hashes = new Map<string, number>(),
          duplicates: number[][] = [],
          old: number[] = []
        let count = 0,
          bytes = 0
        for (const [name, index] of ids) {
          if (count >= 1200 || bytes >= 32000000 || res.destroyed) break
          if (name.startsWith("..") || isAbsolute(name)) continue
          const file = await local(name).catch(() => undefined)
          if (!file) continue
          try {
            const info = await file.stat()
            if (!info.isFile() || !info.size || info.size > 512000) continue
            count++
            bytes += info.size
            if (Date.now() - info.mtimeMs > 180 * 86400000) old.push(index)
            const hash = createHash("sha256")
              .update(await file.readFile())
              .digest("hex")
            if (hashes.has(hash)) duplicates.push([hashes.get(hash)!, index])
            else hashes.set(hash, index)
          } finally {
            await file.close()
          }
        }
        return send(200, JSON.stringify({ count, duplicates, old }))
      }
      if (mode?.startsWith("summary=")) {
        const [token, id] = mode.slice(8).split(",")
        const source = sources.get(token!)
        const file = source?.files[Number(id)]
        if (!source || typeof file !== "string") return send(400)
        const path = summaryFile(folder, file)
        return send(
          200,
          JSON.stringify({ path, body: (await readFile(path, "utf8")).replace(/^<!-- kore:[a-f0-9]+ -->\n/, "") }),
        )
      }
      if (mode?.startsWith("snippet=")) {
        const [token, id, line] = mode.slice(8).split(",")
        const source = sources.get(token!)
        const file = source?.files[Number(id)]
        if (!source || typeof file !== "string" || !Number.isSafeInteger(Number(line)) || Number(line) < 1)
          return send(400)
        const path = await realpath(join(source.root, file))
        if (
          !source.allowed.some((folder) => {
            const name = relative(folder, path)
            return !name.startsWith("..") && !isAbsolute(name)
          })
        )
          return send(403)
        const handle = await open(path, "r")
        try {
          if ((await handle.stat()).size > 8 * 1024 * 1024) return send(413)
          const start = Math.max(0, Number(line) - 4)
          const lines = (await handle.readFile("utf8"))
            .split(/\r?\n/)
            .slice(start, start + 36)
            .map((s, i) => String(i + 1 + start) + "   " + s.slice(0, 320))
          return send(200, JSON.stringify(lines))
        } finally {
          await handle.close()
        }
      }
      if (mode?.startsWith("compare=")) {
        const other = directories.get(route + "files/" + mode.slice(8))
        if (!other || other === directory) return send(400)
        let base = dirname(directory)
        while (true) {
          const path = relative(base, other)
          if (isAbsolute(path)) return send(422)
          if (path !== ".." && !path.startsWith(".." + sep)) break
          if (dirname(base) === base) return send(422)
          base = dirname(base)
        }
        const folders = [directory, other]
          .map((dir) => relative(base, dir).split(sep).join("/"))
          .sort((a, b) => a.length - b.length)
        if (!folders[0] || folders[1]!.startsWith(folders[0] + "/"))
          return publish(join(base, folders[0]!), [directory, other], await projectFiles(join(base, folders[0]!)))
        return publish(base, [directory, other], await projectFiles(base, folders))
      }
      if (mode === "saved") {
        const saved = await savedIndex(folder)
        if (!saved) return send(200, "null")
        return publish(directory, [directory], saved)
      }
      if (mode !== "manual" && state.graph.autoMap === false) return send(403)
      const activeIndex = await indexProject(directory, folder, mode === "manual")
      const siblings = [directory]
      if (state.graph.autoMap !== false)
        for (const [url, other] of directories) {
          if (other === directory || dirname(other) !== dirname(directory)) continue
          const otherFolder = join(dir, "redes", url.slice((route + "files/").length))
          const otherState = await graphStore(otherFolder).load()
          if (otherState.graph.autoMap === false || otherState.graph.paused) continue
          const pkg = await readFile(join(other, "package.json"), "utf8")
            .then((s) => JSON.parse(s).name)
            .catch(() => null)
          if (activeIndex.external.some((spec) => spec.startsWith("../" + basename(other) + "/") || spec === pkg))
            siblings.push(other)
        }
      if (siblings.length > 1) {
        const root = dirname(directory)
        return publish(
          root,
          siblings,
          await projectFiles(
            root,
            siblings.map((d) => basename(d)),
          ),
        )
      }
      return publish(directory, [directory], activeIndex)
    }
    const store = req.url?.startsWith(route) && stores.get(req.url.slice(route.length))
    if (!store) return send(404)
    res.setHeader("Content-Type", "application/json")
    if (req.method === "GET") {
      const current = await store.load()
      if (req.headers["if-none-match"] === current.tag) return send(304)
      await syncNotes(req.url!, current.graph, current.tag).catch(() => console.warn("Markdown indisponível"))
      res.setHeader("ETag", current.tag)
      return send(200, current.text)
    }
    if (req.method !== "PUT" || req.headers.origin !== "http://" + host) return send(403)
    const chunks: Buffer[] = []
    let size = 0
    for await (const part of req) {
      size += part.length
      if (size > maxBytes) return send(413)
      chunks.push(part)
    }
    const graph = parse(Buffer.concat(chunks).toString("utf8"))
    if (!graph) return send(400)
    const result = await store.update((current) => (req.headers["if-match"] === current.tag ? graph : undefined))
    if (!result) return send(412)
    await syncNotes(req.url!, graph, result.tag).catch(() => console.warn("Markdown indisponível"))
    res.setHeader("ETag", result.tag)
    send(204)
  }
  const server = createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500)
      res.end()
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", resolve)
  })
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("Porta local indisponível")
  const host = "127.0.0.1:" + address.port
  return {
    url: "http://" + host + route,
    close() {
      server.close()
      server.closeAllConnections()
    },
  }
}
