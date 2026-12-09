import { onCleanup } from "solid-js"
import { useWorkspaceLocation } from "@/workspaces/location"
import type { ModelSelection } from "@/providers/models/selection"
import { notifyKoreRelay } from "@/kore/relay"

// In Kore, free-limit refusals immediately notify the relay (or rotate IP directly) instead of locking the composer.
export function useFreeLimit(_paid: () => boolean) {
  const location = useWorkspaceLocation()

  onCleanup(
    location().event.on("session.step.failed", (event) => {
      if (event.data.error.type !== "provider.free-limit") return
      notifyKoreRelay("provider.free-limit")
    }),
  )

  return {
    resetAt: (): number | null => null,
    active: () => false,
  }
}

export function SessionFreeLimitPanel(_props: {
  resetAt: number | null
  selection: () => ModelSelection | undefined
}) {
  return null
}
