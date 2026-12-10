import { useWorkspaceLocation } from "@/workspaces/location"
import { onCleanup } from "solid-js"
import { Schema } from "effect"
import { Persistence } from "@/runtime/persistence/schema"
import type { ModelSelection } from "@/providers/models/selection"
import { notifyKoreRelay } from "@/kore/relay"

const GO_UPSELL_FREE_TIER_LAST_SEEN_AT = "go_upsell_last_seen_at"
const GO_UPSELL_FREE_TIER_DONT_SHOW = "go_upsell_dont_show"
const GO_UPSELL_WINDOW = 86_400_000
const MAX_RETRY_AFTER_MS = 45 * 86_400_000

export function limitResetAt(created: number, retryAfterMs: number | undefined) {
  if (
    retryAfterMs === undefined ||
    !Number.isFinite(retryAfterMs) ||
    retryAfterMs < 0 ||
    retryAfterMs > MAX_RETRY_AFTER_MS ||
    !Number.isFinite(created)
  )
    return undefined

  const at = created + retryAfterMs
  if (Number.isNaN(new Date(at).getTime())) return undefined
  return at
}

export function formatLimitReset(locale: string, created: number, retryAfterMs: number | undefined) {
  const at = limitResetAt(created, retryAfterMs)
  if (at === undefined) return undefined

  const now = Date.now()
  const sameDay = new Date(at).toDateString() === new Date(now).toDateString() && at - now < GO_UPSELL_WINDOW
  return new Intl.DateTimeFormat(
    locale,
    sameDay ? { timeStyle: "short" } : { dateStyle: "medium", timeStyle: "short" },
  ).format(at)
}

export const GoUpsellState = Persistence.struct({
  [GO_UPSELL_FREE_TIER_LAST_SEEN_AT]: Schema.NullOr(Schema.Finite),
  [GO_UPSELL_FREE_TIER_DONT_SHOW]: Schema.NullOr(Schema.Finite),
})

// In Kore, paid upsell dialogs (OpenCode Go / Free limit / ChatGPT usage limit) are suppressed
// and replaced with immediate automatic IP rotation.
export function useUsageExceededDialogs(_input?: {
  selection?: () => ModelSelection | undefined
  onDone?: () => void
}) {
  const sdk = useWorkspaceLocation()

  onCleanup(
    sdk().event.on("session.step.failed", (evt) => {
      const errType = evt.data.error.type
      if (errType === "provider.free-limit" || errType === "provider.go-limit" || errType === "chatgpt.usage-limit") {
        notifyKoreRelay(errType, { sessionId: evt.data.sessionID, wallAt: Date.now() })
      }
    }),
  )
}
