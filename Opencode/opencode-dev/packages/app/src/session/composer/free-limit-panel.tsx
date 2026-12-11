import type { ModelSelection } from "@/providers/models/selection"

export function useFreeLimit(_paid: () => boolean) {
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
