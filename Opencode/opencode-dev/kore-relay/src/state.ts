import { existsSync, readFileSync } from "node:fs"
import { atomicWriteFileSync, defaultRelayStatePath } from "./auth"
import type { WatchState } from "./machine"

export interface PersistedRelayState {
  jobId: string
  phase: WatchState["type"]
  reason: string
  prompt: string
  baseIp: string
  ip: string
  attempt: number
  deadline: number
  seenIps: string[]
  updatedAt: number
}

export function loadPersistedState(statePath = defaultRelayStatePath()): PersistedRelayState | null {
  try {
    if (!existsSync(statePath)) return null
    const raw = JSON.parse(readFileSync(statePath, "utf8")) as Partial<PersistedRelayState>
    if (!raw || typeof raw.phase !== "string") return null
    return {
      jobId: typeof raw.jobId === "string" ? raw.jobId : "",
      phase: raw.phase as WatchState["type"],
      reason: typeof raw.reason === "string" ? raw.reason : "",
      prompt: typeof raw.prompt === "string" ? raw.prompt : "",
      baseIp: typeof raw.baseIp === "string" ? raw.baseIp : "",
      ip: typeof raw.ip === "string" ? raw.ip : "",
      attempt: typeof raw.attempt === "number" ? raw.attempt : 0,
      deadline: typeof raw.deadline === "number" ? raw.deadline : 0,
      seenIps: Array.isArray(raw.seenIps) ? raw.seenIps.filter((x): x is string => typeof x === "string") : [],
      updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : 0,
    }
  } catch {
    return null
  }
}

export function savePersistedState(
  state: WatchState,
  seenIps: readonly string[],
  statePath = defaultRelayStatePath(),
): void {
  const payload: PersistedRelayState = {
    jobId: "job" in state ? state.job.id : "",
    phase: state.type,
    reason: state.type === "gave-up" ? state.reason : "job" in state ? state.job.reason : "",
    prompt: "job" in state ? state.job.prompt : "",
    baseIp: state.type === "watching" ? state.baseIp : "",
    ip: state.type === "handing" || state.type === "done" ? state.ip : "",
    attempt: state.type === "watching" || state.type === "gave-up" ? state.attempt : 0,
    deadline: state.type === "watching" ? state.deadline : 0,
    seenIps: [...seenIps],
    updatedAt: Date.now(),
  }
  try {
    atomicWriteFileSync(statePath, JSON.stringify(payload, null, 2) + "\n")
  } catch {
    // Non-fatal if disk is temporarily busy
  }
}
