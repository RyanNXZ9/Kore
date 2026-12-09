#!/usr/bin/env bun
// The app posts a provider limit here; this process owns the whole loop: rotate through the Kore daemon, wait for
// the public IP to actually change, then hand the work to Antigravity and exit.
import { existsSync } from "node:fs"
import { randomUUID } from "node:crypto"
import { ensureRelayToken, readDaemonTokenFromDisk } from "./auth"
import { loadConfig, usage } from "./config"
import { readStatus, requestRotate } from "./daemon"
import { resolveHandoffText, runHandoff } from "./handoff"
import { createLogger } from "./log"
import { transition, type LimitJob, type WatchEffect, type WatchEvent, type WatchState } from "./machine"
import { startServer } from "./server"
import { loadPersistedState, savePersistedState } from "./state"

const config = (() => {
  try {
    return loadConfig(Bun.argv.slice(2))
  } catch (error) {
    console.error(`kore-relay: ${error instanceof Error ? error.message : String(error)}`)
    console.error(usage())
    process.exit(3)
  }
})()

if (config.help) {
  console.log(usage())
  process.exit(0)
}

if (!config.token) {
  config.token = readDaemonTokenFromDisk()
}

const relayToken = ensureRelayToken(config.relayTokenFile)
const log = createLogger(config.logLevel, config.logFile)
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const describe = (error: unknown) => (error instanceof Error ? error.message : String(error))

let state: WatchState = { type: "idle" }
let lastOutcome: Extract<WatchState, { type: "done" | "gave-up" }> | null = null
let lastObservedIp = ""
const queue: LimitJob[] = []
const knownJobIds = new Set<string>()
let seenRotatedIps: string[] = []
let stopping = false

// Crash recovery on boot: never blindly repeat an unconfirmed handoff.
const persisted = loadPersistedState(config.stateFile)
if (persisted) {
  if (persisted.jobId) knownJobIds.add(persisted.jobId)
  seenRotatedIps = persisted.seenIps.slice(-4)
  if (persisted.phase === "handing" && persisted.jobId) {
    const recoveredJob: LimitJob = {
      id: persisted.jobId,
      reason: persisted.reason || "rate-limit",
      prompt: persisted.prompt || "",
      receivedAt: persisted.updatedAt || Date.now(),
    }
    const next = transition({ type: "idle" }, { type: "recover", job: recoveredJob, reason: "crash-recovery" })
    if (next.state.type === "gave-up") {
      lastOutcome = next.state
      log.error(`crash-recovery: previous job ${recoveredJob.id} was in handing; marked gave-up without repeating handoff`)
      savePersistedState(next.state, seenRotatedIps, config.stateFile)
    }
  }
}

function persist() {
  savePersistedState(state, seenRotatedIps, config.stateFile)
}

function dispatch(event: WatchEvent): WatchEffect[] {
  const next = transition(state, event)
  state = next.state
  persist()
  return next.effects
}

function jitteredMs(baseMs: number, spreadMs = 500): number {
  return Math.max(250, baseMs + Math.floor(Math.random() * spreadMs))
}

async function apply(effects: WatchEffect[]): Promise<void> {
  for (const effect of effects) {
    if (effect === "rotate") await beginRotation()
    if (effect === "handoff") await deliver()
  }
}

async function beginRotation(): Promise<void> {
  if (state.type !== "watching") return
  const attempt = state.attempt
  if (attempt > 1) {
    // Add jitter between retry attempts to avoid lockstep retries against upstream.
    await sleep(500 + Math.floor(Math.random() * 1000))
    if (state.type !== "watching") return
  }

  if (!config.token) config.token = readDaemonTokenFromDisk()

  try {
    const status = await readStatus(config)
    const ip = (status.network?.public_ip ?? "").trim()
    if (ip) lastObservedIp = ip
    dispatch({ type: "baseline", publicIp: ip })
  } catch (error) {
    log.warn(`/api/status unavailable: ${describe(error)}`)
  }

  if (state.type !== "watching") return

  try {
    const result = await requestRotate(config)
    if (result.ok) log.info(`rotation ${attempt}/${config.maxAttempts} requested${result.ip ? ` (ip ${result.ip})` : ""}`)
    else log.warn(`rotation ${attempt}/${config.maxAttempts} refused: ${result.message ?? "no reason"}`)
  } catch (error) {
    log.error(`rotation failed: ${describe(error)}`)
  }

  dispatch({ type: "rotated", attempt, deadline: Date.now() + config.rotateTimeoutMs })
}

async function deliver(): Promise<void> {
  if (state.type !== "handing") return
  const job = state.job
  const ip = state.ip
  lastObservedIp = ip
  if (ip && !seenRotatedIps.includes(ip)) {
    seenRotatedIps = [...seenRotatedIps.slice(-3), ip]
  }
  const result = await runHandoff(config, job, ip, log).catch((error) => ({ ok: false, message: describe(error) }))
  dispatch({ type: "handoff", ok: result.ok, reason: result.message })
}

function finish(): void {
  if (state.type !== "done" && state.type !== "gave-up") return
  const outcome = state
  lastOutcome = outcome
  if (outcome.type === "done") log.info(`job ${outcome.job.id} handed off with ip ${outcome.ip}`)
  else log.error(`job ${outcome.job.id} gave up: ${outcome.reason}`)

  const code = outcome.type === "done" ? 0 : 2
  if (config.exitWhenIdle && queue.length === 0) {
    log.info("queue empty, exiting")
    server.stop(true)
    process.exit(code)
  }
  state = { type: "idle" }
  persist()
}

async function loop(): Promise<void> {
  while (true) {
    if (!stopping && config.stopFile && existsSync(config.stopFile)) {
      log.warn(`stop file present: ${config.stopFile}`)
      stopping = true
    }
    if (stopping) {
      if (state.type === "done" || state.type === "gave-up" || state.type === "idle") {
        log.info("stopped")
        server.stop(true)
        process.exit(state.type === "done" ? 0 : 2)
      }
      dispatch({ type: "stop", reason: "stop solicitado" })
      continue
    }

    if (state.type === "idle") {
      const job = queue.shift()
      if (!job) {
        await sleep(200)
        continue
      }
      log.info(`job ${job.id} started (${job.reason})`)
      await apply(dispatch({ type: "limit", job, priorDistinctIps: seenRotatedIps }))
      continue
    }

    if (state.type === "watching") {
      if (state.deadline === 0) {
        await apply(dispatch({ type: "timeout", now: 0, maxAttempts: config.maxAttempts }))
        continue
      }
      if (Date.now() >= state.deadline) {
        log.warn(`attempt ${state.attempt} produced no new IP in ${Math.round(config.rotateTimeoutMs / 1000)}s`)
        await apply(dispatch({ type: "timeout", now: Date.now(), maxAttempts: config.maxAttempts }))
        continue
      }
      try {
        const status = await readStatus(config)
        const ip = (status.network?.public_ip ?? "").trim()
        if (ip) lastObservedIp = ip
        await apply(
          dispatch({
            type: "settled",
            publicIp: ip,
            rotating: status.network?.rotating === true,
          }),
        )
      } catch (error) {
        log.debug(`poll failed: ${describe(error)}`)
      }
      await sleep(jitteredMs(config.pollMs, Math.min(400, Math.floor(config.pollMs * 0.2))))
      continue
    }

    if (state.type === "done" || state.type === "gave-up") {
      finish()
      continue
    }

    await sleep(200)
  }
}

const server = startServer(
  config,
  relayToken,
  {
    onLimit: (input) => {
      const jobId = input.id || randomUUID().slice(0, 8)
      if (knownJobIds.has(jobId)) {
        return { accepted: false, queued: queue.length, jobId, duplicate: true }
      }
      knownJobIds.add(jobId)
      const busy = state.type !== "idle" && state.type !== "done" && state.type !== "gave-up"
      queue.push({
        id: jobId,
        reason: input.reason,
        prompt: input.prompt ?? "",
        receivedAt: Date.now(),
      })
      return { accepted: !busy, queued: queue.length, jobId }
    },
    onStop: () => {
      stopping = true
    },
    onTestHandoff: (input) => {
      const fakeJob: LimitJob = {
        id: "dry-run",
        reason: input.reason?.trim() || "teste-manual",
        prompt: input.prompt ?? "",
        receivedAt: Date.now(),
      }
      const text = resolveHandoffText(config, fakeJob, lastObservedIp || "0.0.0.0")
      return {
        ok: true,
        text,
        windowTitle: config.windowTitle,
        handoff: config.handoff,
      }
    },
    snapshot: () => {
      const effective = state.type === "idle" && lastOutcome ? lastOutcome : state
      return {
        ok: true,
        pid: process.pid,
        phase: state.type,
        lastPhase: effective.type,
        queued: queue.length,
        handoff: config.handoff,
        windowTitle: config.windowTitle,
        dryRun: config.dryRun,
        maxAttempts: config.maxAttempts,
        rotateTimeoutMs: config.rotateTimeoutMs,
        job: "job" in effective ? { id: effective.job.id, reason: effective.job.reason } : null,
        attempt: state.type === "watching" ? state.attempt : effective.type === "gave-up" ? effective.attempt : null,
        baseIp: state.type === "watching" ? state.baseIp : null,
        currentIp: lastObservedIp || null,
        ip: effective.type === "done" || effective.type === "handing" ? effective.ip : null,
        reason: effective.type === "gave-up" ? effective.reason : null,
      }
    },
  },
  log,
)

log.info(
  `relay on http://${config.host}:${config.port} -> ${config.daemonUrl} (handoff=${config.handoff}${config.dryRun ? ", dry-run" : ""})`,
)

process.on("SIGINT", () => {
  stopping = true
})
process.on("SIGTERM", () => {
  stopping = true
})

void loop().catch((error) => {
  log.error(`loop died: ${describe(error)}`)
  server.stop(true)
  process.exit(1)
})
