import { describe, expect, test } from "bun:test"
import { DEFAULT_CONFIG } from "../src/config"
import { resolveHandoffText } from "../src/handoff"
import { createLogger } from "../src/log"
import { transition, type LimitJob, type WatchEvent, type WatchState } from "../src/machine"
import { startServer } from "../src/server"

const job: LimitJob = { id: "job-1", reason: "ui-limit", prompt: "", receivedAt: 0 }

function run(events: WatchEvent[], start: WatchState = { type: "idle" }) {
  let state = start
  const effects: string[] = []
  for (const event of events) {
    const next = transition(state, event)
    state = next.state
    effects.push(...next.effects)
  }
  return { state, effects }
}

describe("limit relay machine", () => {
  test("a limit starts one rotation and claims the job before any await", () => {
    const { state, effects } = run([{ type: "limit", job }])
    expect(state.type).toBe("watching")
    expect(effects).toEqual(["rotate"])
  })

  test("a second limit while watching is ignored instead of starting a second rotation", () => {
    const { state, effects } = run([{ type: "limit", job }, { type: "limit", job: { ...job, id: "job-2" } }])
    expect(state.type).toBe("watching")
    expect("job" in state && state.job.id).toBe("job-1")
    expect(effects).toEqual(["rotate"])
  })

  test("hands off only after the rotation settles on a different public IP", () => {
    const { state, effects } = run([
      { type: "limit", job },
      { type: "baseline", publicIp: "1.1.1.1" },
      { type: "rotated", attempt: 1, deadline: 100 },
      { type: "settled", publicIp: "1.1.1.1", rotating: false },
      { type: "settled", publicIp: "", rotating: true },
      { type: "settled", publicIp: "2.2.2.2", rotating: false },
    ])
    expect(state.type).toBe("handing")
    expect("ip" in state && state.ip).toBe("2.2.2.2")
    expect(effects).toEqual(["rotate", "handoff"])
  })

  test("a settled poll with the same IP keeps waiting", () => {
    const { state, effects } = run([
      { type: "limit", job },
      { type: "baseline", publicIp: "1.1.1.1" },
      { type: "rotated", attempt: 1, deadline: 100 },
      { type: "settled", publicIp: "1.1.1.1", rotating: false },
    ])
    expect(state.type).toBe("watching")
    expect(effects).toEqual(["rotate"])
  })

  test("an expired attempt rotates again until the budget is spent, then gives up", () => {
    const { state, effects } = run([
      { type: "limit", job },
      { type: "baseline", publicIp: "1.1.1.1" },
      { type: "rotated", attempt: 1, deadline: 100 },
      { type: "timeout", now: 50, maxAttempts: 2 },
      { type: "timeout", now: 101, maxAttempts: 2 },
      { type: "timeout", now: 202, maxAttempts: 2 },
    ])
    expect(state.type).toBe("gave-up")
    expect(effects).toEqual(["rotate", "rotate"])
  })

  test("a failed handoff gives up instead of retrying the window forever", () => {
    const { state } = run([
      { type: "limit", job },
      { type: "baseline", publicIp: "1.1.1.1" },
      { type: "rotated", attempt: 1, deadline: 100 },
      { type: "settled", publicIp: "2.2.2.2", rotating: false },
      { type: "handoff", ok: false, reason: "no-window" },
    ])
    expect(state.type).toBe("gave-up")
    expect("reason" in state && state.reason).toBe("no-window")
  })

  test("stop aborts a watch without rotating and interrupts a handoff in flight", () => {
    const watching = run([{ type: "limit", job }, { type: "stop", reason: "stop solicitado" }])
    expect(watching.state.type).toBe("gave-up")
    expect(watching.effects).toEqual(["rotate"])

    const handing = run([
      { type: "limit", job },
      { type: "baseline", publicIp: "1.1.1.1" },
      { type: "rotated", attempt: 1, deadline: 100 },
      { type: "settled", publicIp: "2.2.2.2", rotating: false },
      { type: "stop", reason: "stop durante handoff" },
    ])
    expect(handing.state.type).toBe("gave-up")
    expect("reason" in handing.state && handing.state.reason).toBe("stop durante handoff")

    const idle = run([{ type: "stop", reason: "stop solicitado" }])
    expect(idle.state.type).toBe("idle")
  })

  test("gives up early with account-scoped after two prior rotations with distinct IPs", () => {
    const { state, effects } = run([
      { type: "limit", job, priorDistinctIps: ["2.2.2.2", "3.3.3.3"] },
    ])
    expect(state.type).toBe("gave-up")
    expect("reason" in state && state.reason).toBe("account-scoped")
    expect(effects).toEqual([])
  })

  test("crash recovery marks an unconfirmed handing job as gave-up without repeating handoff", () => {
    const { state, effects } = run([{ type: "recover", job, reason: "crash-recovery" }])
    expect(state.type).toBe("gave-up")
    expect("reason" in state && state.reason).toBe("crash-recovery")
    expect(effects).toEqual([])
  })

  test("job.prompt is preserved through transitions and beats the fallback template", () => {
    const withPrompt: LimitJob = { ...job, prompt: "Termine o refactor do parser em src/foo.ts" }
    const { state } = run([
      { type: "limit", job: withPrompt },
      { type: "baseline", publicIp: "1.1.1.1" },
      { type: "rotated", attempt: 1, deadline: 100 },
      { type: "settled", publicIp: "2.2.2.2", rotating: false },
    ])
    expect(state.type).toBe("handing")
    expect("job" in state && state.job.prompt).toBe("Termine o refactor do parser em src/foo.ts")
    expect(resolveHandoffText(DEFAULT_CONFIG, withPrompt, "2.2.2.2")).toBe("Termine o refactor do parser em src/foo.ts")
    expect(resolveHandoffText(DEFAULT_CONFIG, job, "2.2.2.2")).toContain("ui-limit")
  })
})

describe("relay http server security", () => {
  test("enforces X-Kore-Relay token, rejects foreign origins, and answers CORS preflight", async () => {
    const token = "relay-test-secret-token-1234567890"
    const received: Array<{ reason: string; prompt?: string }> = []
    let stopped = false
    const server = startServer(
      { ...DEFAULT_CONFIG, port: 0, logFile: "" },
      token,
      {
        onLimit: (input) => {
          received.push({ reason: input.reason, prompt: input.prompt })
          return { accepted: true, queued: 1, jobId: input.id ?? "j1" }
        },
        onStop: () => {
          stopped = true
        },
        snapshot: () => ({ ok: true, phase: "idle" }),
      },
      createLogger("error", ""),
    )

    try {
      const base = `http://127.0.0.1:${server.port}`

      // Open endpoints on loopback
      const health = await fetch(`${base}/health`)
      expect(health.status).toBe(200)
      const status = await fetch(`${base}/status`)
      expect(status.status).toBe(200)

      // Token required on POST /limit and POST /stop
      const noTok = await fetch(`${base}/limit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "429" }),
      })
      expect(noTok.status).toBe(401)

      const badTok = await fetch(`${base}/stop`, {
        method: "POST",
        headers: { "X-Kore-Relay": "wrong" },
      })
      expect(badTok.status).toBe(401)

      // Valid token succeeds and preserves prompt
      const okLimit = await fetch(`${base}/limit`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Kore-Relay": token },
        body: JSON.stringify({ reason: "provider.free-limit", prompt: "Continue tarefa X" }),
      })
      expect(okLimit.status).toBe(202)
      expect(received[0]).toEqual({ reason: "provider.free-limit", prompt: "Continue tarefa X" })

      // Foreign origin rejected with 403
      const evil = await fetch(`${base}/health`, { headers: { Origin: "https://evil.example" } })
      expect(evil.status).toBe(403)

      // Allowed origin preflight
      const preflight = await fetch(`${base}/limit`, {
        method: "OPTIONS",
        headers: { Origin: "http://localhost:4444" },
      })
      expect(preflight.status).toBe(204)
      expect(preflight.headers.get("access-control-allow-origin")).toBe("http://localhost:4444")
      expect(preflight.headers.get("access-control-allow-headers")).toContain("X-Kore-Relay")

      // Valid stop
      const okStop = await fetch(`${base}/stop`, {
        method: "POST",
        headers: { "X-Kore-Relay": token },
      })
      expect(okStop.status).toBe(200)
      expect(stopped).toBe(true)
    } finally {
      server.stop(true)
    }
  })
})
