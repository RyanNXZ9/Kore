import type { RelayConfig } from "./config"

export interface KoreNetwork {
  ok?: boolean
  public_ip?: string
  rotating?: boolean
  healing?: boolean
  phase?: string
  proxy_running?: boolean
  warp_connected?: boolean
  last_message?: string
}

export interface KoreStatus {
  ok?: boolean
  version?: string
  network?: KoreNetwork
}

export interface KoreRotate {
  ok: boolean
  ip?: string
  message?: string
}

const TIMEOUT_MS = 8000

export async function readStatus(config: RelayConfig): Promise<KoreStatus> {
  const res = await fetch(`${config.daemonUrl}/api/status`, { headers: headers(config), signal: AbortSignal.timeout(TIMEOUT_MS) })
  if (!res.ok) throw new Error(`GET /api/status -> HTTP ${res.status}`)
  return (await res.json()) as KoreStatus
}

export async function requestRotate(config: RelayConfig): Promise<KoreRotate> {
  const res = await fetch(`${config.daemonUrl}/api/rotate`, {
    method: "POST",
    headers: { ...headers(config), "Content-Type": "application/json" },
    body: "{}",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  const body = (await res.json().catch(() => ({}))) as KoreRotate
  if (!res.ok) return { ok: false, message: body.message ?? `HTTP ${res.status}` }
  return { ok: body.ok !== false, ip: body.ip, message: body.message }
}

function headers(config: RelayConfig): Record<string, string> {
  return config.token ? { "X-Kore-Token": config.token } : {}
}
