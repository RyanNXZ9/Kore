import { describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

const RELAY_ENTRY = resolve(import.meta.dir, "..", "src", "index.ts")

interface StubDaemonOptions {
  ips: string[]
}

function startStubDaemon(opts: StubDaemonOptions) {
  let idx = 0
  let rotating = false
  let rotateCalls = 0
  const token = "stub-daemon-token"

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const url = new URL(req.url)
      if (url.pathname === "/api/status") {
        return Response.json({
          network: {
            public_ip: opts.ips[Math.min(idx, opts.ips.length - 1)] ?? null,
            rotating,
          },
        })
      }
      if (url.pathname === "/api/rotate" && req.method === "POST") {
        if (req.headers.get("X-Kore-Token") !== token) {
          return new Response("forbidden", { status: 403 })
        }
        rotateCalls++
        rotating = true
        setTimeout(() => {
          if (idx + 1 < opts.ips.length) idx++
          rotating = false
        }, 120)
        return Response.json({ ok: true })
      }
      return new Response("not found", { status: 404 })
    },
  })

  return {
    url: `http://127.0.0.1:${server.port}`,
    token,
    getRotateCalls: () => rotateCalls,
    stop: () => server.stop(true),
  }
}

async function waitForRelay(port: number) {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/health`)
      if (r.ok) return true
    } catch {
      // retry
    }
    await Bun.sleep(100)
  }
  return false
}

async function spawnRelay(port: number, tempDir: string, extraArgs: string[]) {
  const tokenFile = join(tempDir, "relay.token")
  const proc = Bun.spawn(
    [
      process.execPath,
      RELAY_ENTRY,
      "--port",
      String(port),
      "--relay-token-file",
      tokenFile,
      "--state-file",
      join(tempDir, "state.json"),
      "--log-file",
      join(tempDir, "relay.log"),
      "--log-level",
      "debug",
      ...extraArgs,
    ],
    { stdout: "pipe", stderr: "pipe" },
  )
  const ready = await waitForRelay(port)
  if (!ready) {
    proc.kill()
    throw new Error(`relay did not start on port ${port}`)
  }
  const relayToken = readFileSync(tokenFile, "utf8").trim()
  return { proc, relayToken }
}

describe("kore-relay E2E with stub daemon", () => {
  test("success: rotates to a new IP with --handoff none and exits 0", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kore-e2e-ok-"))
    const stub = startStubDaemon({ ips: ["10.0.0.1", "10.0.0.2"] })
    const port = 47892
    const { proc, relayToken } = await spawnRelay(port, dir, [
      "--daemon",
      stub.url,
      "--token",
      stub.token,
      "--handoff",
      "none",
      "--max-attempts",
      "3",
      "--rotate-timeout-ms",
      "2000",
      "--poll-ms",
      "250",
    ])
    try {
      const res = await fetch(`http://127.0.0.1:${port}/limit`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Kore-Relay": relayToken },
        body: JSON.stringify({ id: "e2e-ok-1", reason: "e2e-ok", prompt: "continuar tarefa real" }),
      })
      expect(res.status).toBe(202)
      const exitCode = await proc.exited
      expect(exitCode).toBe(0)
      expect(stub.getRotateCalls()).toBeGreaterThanOrEqual(1)
    } finally {
      try {
        proc.kill()
      } catch {
        // already exited
      }
      stub.stop()
      rmSync(dir, { recursive: true, force: true })
    }
  }, 15_000)

  test("budget exhausted: IP never changes → exits 2", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kore-e2e-budget-"))
    const stub = startStubDaemon({ ips: ["10.0.0.1"] })
    const port = 47893
    const { proc, relayToken } = await spawnRelay(port, dir, [
      "--daemon",
      stub.url,
      "--token",
      stub.token,
      "--handoff",
      "none",
      "--max-attempts",
      "2",
      "--rotate-timeout-ms",
      "1000",
      "--poll-ms",
      "250",
    ])
    try {
      const res = await fetch(`http://127.0.0.1:${port}/limit`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Kore-Relay": relayToken },
        body: JSON.stringify({ id: "e2e-budget-1", reason: "e2e-budget" }),
      })
      expect(res.status).toBe(202)
      const exitCode = await proc.exited
      expect(exitCode).toBe(2)
      expect(stub.getRotateCalls()).toBe(2)
    } finally {
      try {
        proc.kill()
      } catch {
        // already exited
      }
      stub.stop()
      rmSync(dir, { recursive: true, force: true })
    }
  }, 15_000)

  test("missing window: rotates IP then fails to locate target window → exits 2", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kore-e2e-win-"))
    const stub = startStubDaemon({ ips: ["10.0.0.1", "10.0.0.9"] })
    const port = 47894
    const { proc, relayToken } = await spawnRelay(port, dir, [
      "--daemon",
      stub.url,
      "--token",
      stub.token,
      "--handoff",
      "antigravity",
      "--window-title",
      "^KORE_WINDOW_DOES_NOT_EXIST_987654$",
      "--max-attempts",
      "2",
      "--rotate-timeout-ms",
      "2000",
      "--poll-ms",
      "250",
    ])
    try {
      const res = await fetch(`http://127.0.0.1:${port}/limit`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Kore-Relay": relayToken },
        body: JSON.stringify({ id: "e2e-win-1", reason: "e2e-missing-window" }),
      })
      expect(res.status).toBe(202)
      const exitCode = await proc.exited
      expect(exitCode).toBe(2)
      expect(stub.getRotateCalls()).toBe(1)
    } finally {
      try {
        proc.kill()
      } catch {
        // already exited
      }
      stub.stop()
      rmSync(dir, { recursive: true, force: true })
    }
  }, 20_000)

  test("rejects invalid token (401) and foreign Origin (403)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kore-e2e-srv-"))
    const stub = startStubDaemon({ ips: ["10.0.0.1", "10.0.0.3"] })
    const port = 47895
    const { proc, relayToken } = await spawnRelay(port, dir, [
      "--daemon",
      stub.url,
      "--token",
      stub.token,
      "--handoff",
      "none",
      "--no-exit-when-idle",
    ])
    try {
      expect(relayToken.length).toBeGreaterThanOrEqual(32)

      // Invalid token → 401
      const badTok = await fetch(`http://127.0.0.1:${port}/limit`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Kore-Relay": "wrong-token",
        },
        body: JSON.stringify({ reason: "test" }),
      })
      expect(badTok.status).toBe(401)

      // Foreign Origin → 403
      const badOrigin = await fetch(`http://127.0.0.1:${port}/status`, {
        headers: { Origin: "https://evil.example" },
      })
      expect(badOrigin.status).toBe(403)

      // Stop cleanly with valid token
      const stopRes = await fetch(`http://127.0.0.1:${port}/stop`, {
        method: "POST",
        headers: { "X-Kore-Relay": relayToken },
      })
      expect(stopRes.status).toBe(200)
      await proc.exited
    } finally {
      try {
        proc.kill()
      } catch {
        // already exited
      }
      stub.stop()
      rmSync(dir, { recursive: true, force: true })
    }
  }, 15_000)
})
