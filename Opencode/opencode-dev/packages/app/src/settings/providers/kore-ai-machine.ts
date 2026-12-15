export type State =
  | { type: "ready" }
  | { type: "loading" | "saving" }
  | { type: "notice"; text: string; error: boolean }
  | { type: "disposed" }
export type Event = { type: "edit" | "load" | "save" | "dispose" } | { type: "result"; text: string; error: boolean }
export const busy = (state: State) => state.type === "loading" || state.type === "saving"
export function transition(state: State, event: Event): State {
  if (state.type === "disposed") return state
  if (event.type === "dispose") return { type: "disposed" }
  if (event.type === "result") return busy(state) ? { type: "notice", text: event.text, error: event.error } : state
  if (busy(state)) return state
  if (event.type === "edit") return { type: "ready" }
  return { type: event.type === "load" ? "loading" : "saving" }
}
