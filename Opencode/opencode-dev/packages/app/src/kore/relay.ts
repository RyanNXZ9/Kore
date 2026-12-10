import { uuid } from "@opencode/util/uuid"
import { getKoreBridge, triggerKoreAutoRotate, useKoreVisual } from "./api"

const PROBE_TIMEOUT_MS = 1500
const MAX_PROMPT_CHARS = 4000

const seenWalls = new Map<string, number>()

/**
 * Captures the user's actual pending prompt: prefers an unsent draft in the composer editor,
 * falling back to the last submitted user message in the active session timeline.
 */
export function capturePendingPrompt(): string {
  if (typeof document === "undefined") return ""
  const draft = document.querySelector<HTMLElement>('[data-slot="composer-content"] [contenteditable]')
  const draftText = (draft?.innerText ?? "").trim()
  if (draftText) return draftText.slice(0, MAX_PROMPT_CHARS)

  const messages = document.querySelectorAll<HTMLElement>(
    '[data-component="user-message"] [data-slot="user-message-body"]',
  )
  for (let i = messages.length - 1; i >= 0; i--) {
    const text = (messages[i]?.innerText ?? "").trim()
    if (text) return text.slice(0, MAX_PROMPT_CHARS)
  }
  return ""
}

/**
 * Routes a detected provider limit to the local kore-relay only when explicitly enabled,
 * otherwise calls the Kore daemon directly (POST /api/rotate). Deduplicates per sessionID + wallAt.
 */
export function notifyKoreRelay(
  reason: string,
  promptOrOpts?: string | { prompt?: string; sessionId?: string; wallAt?: number },
  maybeOpts?: { sessionId?: string; wallAt?: number },
): void {
  const explicitPrompt = typeof promptOrOpts === "string" ? promptOrOpts : promptOrOpts?.prompt
  const opts = typeof promptOrOpts === "object" && promptOrOpts !== null ? promptOrOpts : maybeOpts
  const now = Date.now()
  const sid = opts?.sessionId?.trim() || "global"
  const dedupeKey = opts?.wallAt ? `${sid}:${opts.wallAt}` : `${sid}:${Math.floor(now / 10_000)}`
  if (seenWalls.has(dedupeKey)) return
  seenWalls.set(dedupeKey, now)
  if (seenWalls.size > 100) {
    const oldest = seenWalls.keys().next().value
    if (oldest) seenWalls.delete(oldest)
  }

  const relayCfg = useKoreVisual()().relay
  if (!relayCfg.enabled) {
    triggerKoreAutoRotate(reason, opts)
    return
  }

  const prompt = (explicitPrompt?.trim() || capturePendingPrompt()).slice(0, MAX_PROMPT_CHARS)
  const jobId = uuid().slice(0, 8)

  void (async () => {
    try {
      const bridge = getKoreBridge()
      if (bridge?.relayLimit) {
        const res = await bridge.relayLimit({
          port: relayCfg.port,
          id: jobId,
          reason,
          prompt: prompt || undefined,
        })
        if (res.ok) return
      } else {
        const token = bridge?.relayToken ? await bridge.relayToken().catch(() => "") : ""
        if (token) {
          const res = await fetch(`http://127.0.0.1:${relayCfg.port}/limit`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Kore-Relay": token,
            },
            body: JSON.stringify({ id: jobId, reason, prompt: prompt || undefined }),
            signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
          })
          if (res.ok) return
        }
      }
    } catch {
      // Relay absent or unreachable: fall through to direct in-app rotation.
    }
    triggerKoreAutoRotate(reason, opts)
  })()
}
