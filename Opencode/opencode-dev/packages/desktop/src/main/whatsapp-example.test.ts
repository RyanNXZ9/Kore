import { expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { installExample, whatsappExample } from "./whatsapp-example"

test("WhatsApp preview has no credentials, automatic trigger or enabled sender", () => {
  const flow = whatsappExample()
  expect(flow.nodes.filter(n => n.type.endsWith("Trigger")).map(n => n.type)).toEqual(["n8n-nodes-base.manualTrigger"])
  expect(flow.nodes.filter(n => n.type === "CUSTOM.koreConnectors")).toMatchObject([
    { disabled: true, parameters: { provider: "whatsapp", action: "send" } },
  ])
  expect(JSON.stringify(flow)).not.toContain("credentials")
  expect(flow.nodes.filter(n => n.type.endsWith("stickyNote"))).toHaveLength(2)
})

test("installation is idempotent and respects deletion", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kore-example-"))
  let posts = 0
  const request = async (path: string, method?: string) => {
    if (path === "login") return { id: "local-test" }
    if (method === "POST") return { id: ++posts }
    return []
  }
  try {
    await Promise.all([installExample(dir, request), installExample(dir, request)])
    await installExample(dir, request)
    expect(posts).toBe(1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
