import { expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { saveProvider, listModels } from "./kore-ai"

test("preserves other providers, merges models and never persists a user's key in provider settings", () => {
  const dir = mkdtempSync(join(tmpdir(), "kore-ai-"))
  try {
    const file = join(dir, "opencode.json")
    writeFileSync(file, JSON.stringify({ providers: { other: { name: "Other" } } }))
    const data = {
      name: "NVIDIA",
      url: "https://integrate.api.nvidia.com/v1",
      model: "openai/gpt-oss-120b",
      local: false,
      key: "test-only",
    }
    const id = saveProvider(data, dir)
    expect(saveProvider({ ...data, model: "another/model" }, dir)).toBe(id)
    expect(saveProvider({ ...data, url: "https://example.com/v1" }, dir)).not.toBe(id)
    const text = readFileSync(file, "utf8")
    expect(text).not.toContain("test-only")
    const providers = JSON.parse(text).providers
    expect(providers.other.name).toBe("Other")
    expect(Object.keys(providers[id].models)).toHaveLength(2)
    for (const url of [
      "http://test.example.com",
      "https://user:key@example.com",
      "https://example.com/?token=x",
      "file:///C:/",
    ])
      expect(() => saveProvider({ ...data, url }, dir)).toThrow()
    expect(() => saveProvider({ ...data, local: true }, dir)).toThrow()
    writeFileSync(file, "{")
    expect(() => saveProvider(data, dir)).toThrow()
    expect(readFileSync(file, "utf8")).toBe("{")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("discovers models from a local compatible endpoint", async () => {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      return req.url.endsWith("/v1/models")
        ? Response.json({ data: [{ id: "tiny:latest" }, { id: "__proto__" }] })
        : new Response("missing", { status: 404 })
    },
  })
  try {
    expect(await listModels(server.url + "v1")).toEqual(["tiny:latest"])
  } finally {
    server.stop(true)
  }
})
