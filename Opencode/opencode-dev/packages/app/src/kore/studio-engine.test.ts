import { expect, test } from "bun:test"
import {
  base,
  teams,
  boardFor,
  fromChat,
  validate,
  due,
  execute,
  importAssistants,
  type Services,
} from "./studio-engine"
import { authorize, registry } from "./studio-connect"

test("catalogs contain distinct templates with valid references", () => {
  expect(new Set(registry.map((r) => r.id)).size).toBe(registry.length)
  expect(new Set(registry.map((r) => r.url || r.command?.join(" "))).size).toBe(registry.length)
  expect(registry.length).toBeGreaterThanOrEqual(147)
  expect(new Set(registry.map((r) => r.category)).size).toBe(16)
  expect(new Set(base.map((a) => a.id)).size).toBe(71)
  expect(base.filter((a) => a.source)).toHaveLength(39)
  expect(teams.filter((t) => t.permanent)).toHaveLength(7)
  expect(teams).toHaveLength(62)
  for (const t of teams) validate(boardFor("abc", t), base)
})
test("chat cannot redirect a project or enable a schedule, invalid edges fail", () => {
  const b = boardFor("elsewhere", teams[0])
  b.weekly = { day: 1, clock: "09:00" }
  const now = new Date(2026, 11, 14, 10)
  b.weekly.last = due(b, now)
  expect(b.weekly.last).toBeTruthy()
  expect(due(b, now)).toBeUndefined()
  const from = fromChat(JSON.stringify(b), "here", base)
  expect(from.directory).toBe("here")
  expect(from.weekly).toBeUndefined()
  b.nodes[1].next = "missing"
  expect(() => fromChat(JSON.stringify(b), "here", base)).toThrow()
  expect(importAssistants(JSON.stringify(base))).toHaveLength(71)
  expect(() => importAssistants("[{}]")).toThrow()
})
const services = (events: string[]): Services => ({
  check() {},
  log() {},
  async clone() {
    return { path: "clone", id: "id" }
  },
  async patch(id, v) {
    events.push("patch")
    return v
  },
  async merge() {
    events.push("merge")
  },
  async approve() {
    events.push("approve")
  },
  async ask(a, text, path) {
    events.push(path ?? "ask")
    return text.includes("APROVADO") ? "APROVADO\nFeito" : "texto"
  },
})
test("cross-review, conditions, Best-of-3 and bounded retries", async () => {
  const events: string[] = []
  const b = boardFor("here", teams[0])
  b.goal = "teste"
  b.mode = "best"
  await execute(b, base, services(events))
  expect(events).toHaveLength(9)
  b.mode = "auto"
  const s = services(events)
  s.ask = async () => "REVISAR"
  await expect(execute(b, base, s)).rejects.toThrow("quatro")
  b.nodes[3].type = "condition"
  b.nodes[3].task = "revisar"
  expect(await execute(b, base, s)).toBe("REVISAR")
})
test("code approval must succeed before applying to project", async () => {
  const events: string[] = []
  const b = boardFor("here", teams[0])
  b.goal = "teste"
  b.nodes[1].type = "code"
  b.mode = "spec"
  await execute(b, base, services(events))
  expect(events.slice(0, 6)).toEqual(["ask", "approve", "clone", "patch", "approve", "merge"])
  events.length = 0
  b.mode = "auto"
  const s = services(events)
  s.approve = async () => {
    throw Error("reject")
  }
  await expect(execute(b, base, s)).rejects.toThrow("reject")
  expect(events).toEqual(["clone", "patch"])
})
for (const mode of ["auto","code"]) test("MCP completes OAuth with optional paste in " + mode + " mode", async () => {
  const events: string[] = []
  const m = registry[1]
  let status = ""
  const integration = {
    get: async () => ({ data: { methods: [{ type: "oauth", id: "sign" }] } }),
    oauth: {
      connect: async () => ({
        data: { url: "https://example.org/oauth", mode, paste: true, time: { expires: Date.now() + 5000 } },
      }),
      complete: async ({ code }: { code: string }) => events.push(code),
      status: async () => ({ data: { status: "complete" } }),
      cancel: async () => {},
    },
  }
  const api = {
    mcp: { list: async () => ({ data: status ? [{ name: m.id, integrationID: "id", status: { status } }] : [] }) },
    experimental: {
      mcp: {
        add: async () => {
          status = "needs_auth"
        },
        connect: async () => {
          status = "connected"
        },
      },
    },
    integration,
  }
  const mock = {
    sdk: { api },
    data: { location: { mcp: { server: { invalidate() {}, sync: async () => {} }, resource: { invalidate() {} } } } },
  }
  const result = await authorize(mock as unknown as Parameters<typeof authorize>[0], "here", m, {
    progress() {},
    open: (u) => events.push(u),
    paste: async () => mode === "code" ? "ok" : new Promise<string>(() => {}),
    signal: new AbortController().signal,
  })
  expect(events).toEqual(mode === "code" ? ["https://example.org/oauth", "ok"] : ["https://example.org/oauth"])
  expect(result.status).toBe("connected")
})

test("team instructions cover handoff, deliverable and independent review", () => {
  const advanced = new Set<string>()
  for (const team of teams) {
    const b = boardFor("fixture", team)
    const roles = b.nodes.slice(1, -1)
    for (const node of roles) {
      expect(node.task).toContain(team.name)
      expect(node.task.length).toBeGreaterThan(320)
      if (node.agent.startsWith("lab-")) advanced.add(node.agent)
    }
    expect(roles[0].task).toContain("critérios de aceite")
    expect(roles.at(-1)?.task).toContain("contraexemplo")
    expect(roles.at(-1)?.alt).toBe(roles[1].id)
  }
  expect(advanced.size).toBe(4)
})
import { areas, tools } from "@opencode/util/kore-tools"

test("creative tools have valid launch targets and registered MCP connectors", () => {
  expect(new Set(tools.map((t) => t.name)).size).toBe(45)
  expect(areas.map((a) => tools.filter((t) => t.area === a).length)).toEqual([9, 6, 6, 5, 14, 5])
  expect(tools.filter((t) => t.mcp)).toHaveLength(11)
  for (const t of tools) {
    expect(new URL(t.url).protocol).toBe("https:")
    if (t.mcp) expect(registry.filter((r) => r.name === t.mcp && r.url?.startsWith("https://"))).toHaveLength(1)
  }
})
