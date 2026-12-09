// One job at a time, four observable phases: watching the rotation, handing the work off, done, gave up.
export interface LimitJob {
  id: string
  reason: string
  prompt: string
  receivedAt: number
}

export type WatchState =
  | { type: "idle" }
  | { type: "watching"; job: LimitJob; baseIp: string; attempt: number; deadline: number }
  | { type: "handing"; job: LimitJob; ip: string }
  | { type: "done"; job: LimitJob; ip: string }
  | { type: "gave-up"; job: LimitJob; attempt: number; reason: string }

export type WatchEvent =
  | { type: "limit"; job: LimitJob; priorDistinctIps?: readonly string[] }
  | { type: "baseline"; publicIp: string }
  | { type: "rotated"; attempt: number; deadline: number }
  | { type: "settled"; publicIp: string; rotating: boolean }
  | { type: "timeout"; now: number; maxAttempts: number }
  | { type: "handoff"; ok: boolean; reason?: string }
  | { type: "recover"; job: LimitJob; reason?: string }
  | { type: "stop"; reason: string }

export type WatchEffect = "rotate" | "handoff"

const NOTHING: WatchEffect[] = []

export function transition(state: WatchState, event: WatchEvent): { state: WatchState; effects: WatchEffect[] } {
  if (event.type === "stop") {
    if (state.type === "idle" || state.type === "done" || state.type === "gave-up") return { state, effects: NOTHING }
    const attempt = state.type === "watching" ? state.attempt : 0
    return { state: { type: "gave-up", job: state.job, attempt, reason: event.reason }, effects: NOTHING }
  }

  if (event.type === "recover") {
    return {
      state: { type: "gave-up", job: event.job, attempt: 0, reason: event.reason ?? "crash-recovery" },
      effects: NOTHING,
    }
  }

  if (event.type === "limit") {
    if (state.type !== "idle") return { state, effects: NOTHING }
    // Two consecutive limits after two rotations with distinct IPs indicate an account-scoped quota, not an IP block.
    const distinct = new Set((event.priorDistinctIps ?? []).map((ip) => ip.trim()).filter(Boolean))
    if (distinct.size >= 2) {
      return {
        state: { type: "gave-up", job: event.job, attempt: 0, reason: "account-scoped" },
        effects: NOTHING,
      }
    }
    return {
      state: { type: "watching", job: event.job, baseIp: "", attempt: 1, deadline: 0 },
      effects: ["rotate"],
    }
  }

  if (state.type !== "watching") {
    if (state.type === "handing" && event.type === "handoff") {
      return event.ok
        ? { state: { type: "done", job: state.job, ip: state.ip }, effects: NOTHING }
        : { state: { type: "gave-up", job: state.job, attempt: 0, reason: event.reason ?? "handoff failed" }, effects: NOTHING }
    }
    return { state, effects: NOTHING }
  }

  switch (event.type) {
    case "baseline":
      if (state.baseIp) return { state, effects: NOTHING }
      return { state: { ...state, baseIp: event.publicIp.trim() }, effects: NOTHING }

    case "rotated":
      return { state: { ...state, attempt: event.attempt, deadline: event.deadline }, effects: NOTHING }

    case "settled": {
      const ip = event.publicIp.trim()
      if (event.rotating || !ip || !state.baseIp || ip === state.baseIp) return { state, effects: NOTHING }
      return { state: { type: "handing", job: state.job, ip }, effects: ["handoff"] }
    }

    case "timeout": {
      if (event.now < state.deadline) return { state, effects: NOTHING }
      if (state.attempt >= event.maxAttempts)
        return {
          state: { type: "gave-up", job: state.job, attempt: state.attempt, reason: `IP did not change in ${state.attempt} attempts` },
          effects: NOTHING,
        }
      return { state: { ...state, attempt: state.attempt + 1, deadline: 0 }, effects: ["rotate"] }
    }

    default:
      return { state, effects: NOTHING }
  }
}
