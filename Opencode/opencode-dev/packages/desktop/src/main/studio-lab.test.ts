import { expect, test } from "bun:test"
import { cleanSlides } from "./studio-lab"
import { template } from "./studio-templates"
import { comfy } from "./studio-native"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

test("Slidev inputs cannot insert Vue tags or expressions", () => {
  expect(cleanSlides("# Árvore\n---\n<script>{{bad}}</script>")).not.toMatch(/[<{}]/)
  expect(cleanSlides("# Árvore\n---\n## A")).toBe("# Árvore\n---\n## A")
})
test("templates serialize input as data", () => {
  for (const tool of ["fabric", "motion", "remotion", "excalidraw", "manim"])
    expect(Object.values(template(tool, 'a "b"')).join("\n")).toContain(JSON.stringify(['a "b"']))
})
test("Comfy local API selects checkpoint, polls and saves PNG", async () => {
  const dir = await mkdtemp(join(tmpdir(), "studio-test-"))
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const url = new URL(req.url)
      if (url.pathname.startsWith("/object_info"))
        return Response.json({ CheckpointLoaderSimple: { input: { required: { ckpt_name: [["demo"]] } } } })
      if (url.pathname === "/prompt") {
        const { prompt } = await req.json()
        expect(prompt[1].inputs.ckpt_name).toBe("demo")
        expect(prompt[2].inputs.text).toBe("Kore")
        return Response.json({ prompt_id: "job" })
      }
      if (url.pathname === "/history/job")
        return Response.json({ job: { outputs: { 7: { images: [{ filename: "test.png" }] } } } })
      return new Response(Buffer.from("89504e470d0a1a0a", "hex"))
    },
  })
  try {
    await comfy("run", "Kore", "demo", dir, "http://127.0.0.1:" + server.port)
    expect((await readFile(join(dir, "Kore.png"))).length).toBe(8)
  } finally {
    server.stop(true)
    await rm(dir, { recursive: true, force: true })
  }
})
