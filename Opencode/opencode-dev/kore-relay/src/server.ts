import { isAllowedOrigin, timingSafeTokenEqual } from "./auth"
import type { RelayConfig } from "./config"
import type { Logger } from "./log"

export interface LimitInput {
  id?: string
  reason: string
  prompt?: string
}

export interface ServerHooks {
  onLimit: (input: LimitInput) => { accepted: boolean; queued: number; jobId: string; duplicate?: boolean }
  onStop: () => void
  onTestHandoff?: (input: { reason?: string; prompt?: string }) => {
    ok: boolean
    text: string
    windowTitle: string
    handoff: string
  }
  snapshot: () => Record<string, unknown>
}

function corsHeaders(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Kore-Relay",
    "Cache-Control": "no-store",
  }
  if (origin && isAllowedOrigin(origin)) {
    headers["Access-Control-Allow-Origin"] = origin
    headers["Vary"] = "Origin"
  }
  return headers
}

export function startServer(config: RelayConfig, relayToken: string, hooks: ServerHooks, log: Logger) {
  return Bun.serve({
    hostname: config.host,
    port: config.port,
    async fetch(request) {
      const origin = request.headers.get("origin")
      if (!isAllowedOrigin(origin)) {
        return json({ ok: false, error: "origin not allowed" }, 403, origin)
      }

      const url = new URL(request.url)

      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: corsHeaders(origin) })
      }

      if (request.method === "GET" && url.pathname === "/health") {
        return json({ ok: true, version: 2 }, 200, origin)
      }

      if (request.method === "GET" && url.pathname === "/status") {
        return json(hooks.snapshot(), 200, origin)
      }

      if (request.method === "POST") {
        const provided = (request.headers.get("x-kore-relay") ?? "").trim()
        if (!timingSafeTokenEqual(provided, relayToken)) {
          log.warn(`unauthorized POST ${url.pathname}`)
          return json({ ok: false, error: "unauthorized" }, 401, origin)
        }

        if (url.pathname === "/limit") {
          const body = (await request.json().catch(() => ({}))) as Partial<LimitInput>
          const reason = typeof body.reason === "string" && body.reason.trim() ? body.reason.trim() : "rate-limit"
          const id = typeof body.id === "string" && body.id.trim() ? body.id.trim().slice(0, 64) : undefined
          const prompt = typeof body.prompt === "string" ? body.prompt : undefined
          const result = hooks.onLimit({ id, reason, prompt })
          log.info(
            `POST /limit id=${result.jobId} reason="${reason}"${result.duplicate ? " (duplicate)" : result.accepted ? "" : " (busy, queued)"}`,
          )
          return json({ ok: true, ...result }, 202, origin)
        }

        if (url.pathname === "/stop") {
          hooks.onStop()
          log.warn("POST /stop")
          return json({ ok: true }, 200, origin)
        }

        if (url.pathname === "/test-handoff" && hooks.onTestHandoff) {
          const body = (await request.json().catch(() => ({}))) as { reason?: string; prompt?: string }
          const res = hooks.onTestHandoff({
            reason: typeof body.reason === "string" ? body.reason : undefined,
            prompt: typeof body.prompt === "string" ? body.prompt : undefined,
          })
          return json(res, 200, origin)
        }
      }

      return json({ ok: false, error: "not found" }, 404, origin)
    },
  })
}

function json(body: unknown, status: number, origin: string | null) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(origin), "Content-Type": "application/json" },
  })
}
