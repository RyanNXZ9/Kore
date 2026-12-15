import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { openGraph } from "./kore-graph.js"
import { projectNetwork, recall, remember } from "./kore-memory.js"
import { parse, type Graph } from "./kore-store.js"

test("separates requests, decisions, results and follow-ups without copying credentials, code or duplicates", () => {
  const request = "Quero manter a busca local por projeto."
  const answer =
    "Decidimos usar índices por projeto.\nCorrigi a busca em local.ts.\nFalta verificar a migração.\nUse a senha secreta.\n\x60\x60\x60\nAdicionei dados privados no script.\n\x60\x60\x60"
  const graph = remember({ notes: [], edges: [] }, "a", request, answer)!
  expect(graph.notes.map((n) => n.source?.group)).toEqual(["goals", "choices", "results", "next"])
  expect(JSON.stringify(graph)).not.toMatch(/secreta|privados/)
  expect(parse(JSON.stringify(graph))).toEqual(graph)
  expect(remember(graph, "b", request, answer)).toBeUndefined()
  expect(remember(graph, "b", "Não salve isso", "Corrigi o arquivo oculto.")).toBeUndefined()
  expect(remember(graph, "b", "Oi!", "Tudo bem?")).toBeUndefined()
})

test("retrieval retains old matches and their neighbors within budget", () => {
  const notes = Array.from({ length: 100 }, (_, i) => ({
    id: String(i),
    x: i,
    y: 0,
    color: 0,
    title: i === 0 ? "Catálogo" : i === 1 ? "Vizinhança" : "Outros",
    body: "arquivo ".repeat(170),
  }))
  const graph: Graph = { notes, edges: [["0", "1"]] }
  const context = recall(graph, "catalogo")
  expect(context).toContain("Catálogo")
  expect(context).toContain("Vizinhança")
  expect(context.length).toBeLessThanOrEqual(4800)
})

test("multiple writers share the desktop map and respect pause, edits and global isolation", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kore-net-"))
  const project = join(dir, "Alpha")
  const a = projectNetwork(project, dir)!,
    b = projectNetwork(project, dir)!
  const server = await openGraph("Kore", dir, project)
  try {
    const { active, projects } = (await (await fetch(server.url + "projects")).json()) as {
      active: string
      projects: unknown[]
    }
    expect(projects).toHaveLength(1)
    expect(active).toBe(a.key)
    const url = server.url + "data/" + active
    await Promise.all([
      a.save("a", "Quero lembrar do modo noturno.", ""),
      b.save("b", "Preciso de um cache permanente.", ""),
    ])
    const r = await fetch(url)
    const graph = (await r.json()) as Graph
    expect(graph.notes).toHaveLength(7)
    expect(await (await fetch(server.url + "data")).json()).toEqual({ notes: [], edges: [] })
    const res = await fetch(url, {
      method: "PUT",
      headers: { "if-match": r.headers.get("etag")!, origin: new URL(url).origin },
      body: JSON.stringify({ ...graph, paused: true }),
    })
    expect(res.status).toBe(204)
    expect(await b.recall("cache")).toBe("")
    expect(await a.save("a", "Preciso de outro cache agora.", "")).toBeUndefined()
  } finally {
    server.close()
    await rm(dir, { recursive: true, force: true })
  }
})
