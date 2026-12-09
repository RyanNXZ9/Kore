import { onCleanup } from "solid-js"
import { useWorkspaceLocation } from "@/workspaces/location"
import type { ModelSelection } from "@/providers/models/selection"
import { notifyKoreRelay } from "@/kore/relay"

// In Kore, Go/subscription limit trays are removed; any go-limit error notifies the relay (or rotates IP).
export function SessionGoLimitTray(props: {
  sessionID: string | undefined
  selection: () => ModelSelection | undefined
}) {
  const location = useWorkspaceLocation()

  onCleanup(
    location().event.on("session.step.failed", (event) => {
      if (!props.sessionID || event.data.sessionID !== props.sessionID) return
      if (event.data.error.type === "provider.go-limit") {
        notifyKoreRelay("provider.go-limit")
      }
    }),
  )

  return null
}
