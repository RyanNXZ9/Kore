import { expect, test } from "bun:test"
import { modelTree } from "./kore-hf-tree"

test("coalesces requests, serves Ornith during throttling and resumes after reset", async () => {
  const realFetch = globalThis.fetch
  const realNow = Date.now
  let now = realNow()
  let requests = 0
  try {
    Date.now = () => now
    Reflect.set(globalThis, "fetch", async () => {
      requests++
      return requests === 2
        ? new Response(null, { status: 429, headers: { RateLimit: '"api";r=0;t=120', "Retry-After": "30" } })
        : Response.json([{ type: "file", path: "model.gguf", size: 10 }])
    })
    await Promise.all([modelTree("demo/model"), modelTree("demo/model")])
    await modelTree("demo/model")
    expect(requests).toBe(1)
    const repo = "mradermacher/Ornith-1.5-9B-uncensored-GGUF"
    const cached = await modelTree(repo)
    expect(cached.cached).toBe(true)
    expect(cached.entries?.length).toBe(12)
    expect((await modelTree("demo/other")).retryAt).toBe(now + 120500)
    expect(requests).toBe(2)
    now += 121000
    expect((await modelTree("demo/other")).entries?.length).toBe(1)
    expect(requests).toBe(3)
  } finally {
    globalThis.fetch = realFetch
    Date.now = realNow
  }
})
