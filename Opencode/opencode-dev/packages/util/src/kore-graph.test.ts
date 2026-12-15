import { expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { openGraph } from "./kore-graph.js"

test("Kore keeps the last saved map when a stale window or invalid edge tries to replace it", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kore-graph-"))
  const first = await openGraph("Kore", dir)
  const second = await openGraph("Kore", dir)
  try {
    const old = await fetch(first.url + "data")
    const tag = old.headers.get("etag")!
    const notes = ["a", "b"].map((id, x) => ({ id, title: "ação", body: "texto", color: 1, x, y: -2 }))
    const graph = { notes, edges: [["a", "b"]] }
    const save = (url: string, body: unknown, origin = new URL(url).origin) =>
      fetch(url + "data", { method: "PUT", headers: { origin, "if-match": tag }, body: JSON.stringify(body) })
    expect((await save(first.url, graph, "https://example.com")).status).toBe(403)
    for (const edges of [
      [["a", "a"]],
      [["a", "c"]],
      [
        ["b", "a"],
        ["a", "b"],
      ],
    ])
      expect((await save(first.url, { notes, edges })).status).toBe(400)
    expect((await save(first.url, graph)).status).toBe(204)
    expect((await save(second.url, { notes: [], edges: [] })).status).toBe(412)
    expect(await (await fetch(second.url + "data")).json()).toEqual(graph)
    await writeFile(join(dir, "rede.json"), "{")
    expect((await fetch(second.url + "data")).status).toBe(500)
  } finally {
    first.close()
    second.close()
    await rm(dir, { recursive: true, force: true })
  }
})
test("indexed files drive health, timeline and instrumented calls", async () => {
  const root = await mkdtemp(join(tmpdir(), "kore-lens-"))
  const project = join(root, "app")
  const { mkdir } = await import("node:fs/promises")
  await mkdir(project)
  const graph = await openGraph("Kore", join(root, "graph"), project, "http://localhost")
  try {
    for (const file of ["a.ts", "b.ts"]) await writeFile(join(project, file), "export const a=1")
    for (const args of [
      ["init"],
      ["add", "."],
      ["-c", "user.name=Test", "-c", "user.email=test@example.org", "commit", "-m", "Initial"],
    ]) {
      const git = Bun.spawnSync(["git", ...args], { cwd: project })
      expect(git.exitCode).toBe(0)
    }
    const { active } = await (await fetch(graph.url + "projects")).json()
    const url = graph.url + "files/" + active + "?"
    const { token, files } = await (await fetch(url + "manual")).json()
    const read = async (name: string) => (await fetch(url + name + "=" + token)).json()
    expect((await read("health")).duplicates.length).toBe(1)
    const events=await read("timeline")
    expect(events[0].files.length).toBe(2)
    expect(events[0].changed).toBe(2)
    expect(await (await fetch(url+"timeline="+token+":1")).json()).toEqual([])
    await writeFile(
      join(project, ".kore-flow.jsonl"),
      JSON.stringify({ from: "a.ts", to: "b.ts", time: Date.now() }) + "\n",
    )
    expect(await read("flow")).toEqual([[files.indexOf("a.ts"), files.indexOf("b.ts")]])
    expect((await fetch(url + "health=invalid")).status).toBe(403)
  } finally {
    graph.close()
    await rm(root, { recursive: true, force: true })
  }
})
