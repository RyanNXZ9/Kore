import type { RelayConfig } from "./config"

export interface KoreNetwork {
  ok?: boolean
  public_ip?: string
  verified_ip?: string
  verified_by?: string
  rotating?: boolean
  healing?: boolean
  phase?: string
  proxy_running?: boolean
  proxy_foreign_owner?: { pid: number; name?: string; exe?: string; cmdline?: string } | null
  warp_connected?: boolean
  last_message?: string
  last_error?: string
  last_rotate_ok?: boolean | null
  pending_chats?: number
}

export interface KoreStatus {
  ok?: boolean
  version?: string
  network?: KoreNetwork
}

export interface KoreRotate {
  ok: boolean
  ip?: string
  verified_by?: string
  message?: string
  error?: string
}

const STATUS_TIMEOUT_MS = 10_000
const ROTATE_TIMEOUT_MS = 130_000

export async function readStatus(config: RelayConfig): Promise<KoreStatus> {
  const res = await fetch(`${config.daemonUrl}/api/status`, {
    headers: headers(config),
    signal: AbortSignal.timeout(STATUS_TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(`GET /api/status -> HTTP ${res.status}`)
  return (await res.json()) as KoreStatus
}

export async function requestRotate(config: RelayConfig): Promise<KoreRotate> {
  const res = await fetch(`${config.daemonUrl}/api/rotate`, {
    method: "POST",
    headers: { ...headers(config), "Content-Type": "application/json" },
    body: "{}",
    signal: AbortSignal.timeout(ROTATE_TIMEOUT_MS),
  })
  const body = (await res.json().catch(() => ({}))) as KoreRotate
  if (!res.ok) return { ok: false, message: body.message ?? body.error ?? `HTTP ${res.status}` }
  return { ok: body.ok !== false, ip: body.ip, verified_by: body.verified_by, message: body.message }
}

function headers(config: RelayConfig): Record<string, string> {
  return config.token ? { "X-Kore-Token": config.token } : {}
}
