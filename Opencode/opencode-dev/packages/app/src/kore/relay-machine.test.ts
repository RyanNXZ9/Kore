import { describe, expect, test } from "bun:test"
import {
  INITIAL_RELAY_UI_STATE,
  isRelayActive,
  relayPhaseLabel,
  transitionRelayUi,
} from "./relay-machine"

describe("relay-machine", () => {
  test("starts in off and moves to starting then idle", () => {
    let s = INITIAL_RELAY_UI_STATE
    expect(s.kind).toBe("off")
    expect(isRelayActive(s)).toBe(false)

    s = transitionRelayUi(s, { type: "start-requested" })
    expect(s.kind).toBe("starting")
    expect(relayPhaseLabel(s)).toBe("Subindo")

    // While starting, an offline poll does not kick it back to off prematurely.
    s = transitionRelayUi(s, { type: "snapshot", data: { running: false } })
    expect(s.kind).toBe("starting")

    s = transitionRelayUi(s, {
      type: "snapshot",
      data: { running: true, phase: "idle", queued: 0 },
    })
    expect(s.kind).toBe("idle")
    expect(isRelayActive(s)).toBe(true)
    expect(relayPhaseLabel(s)).toBe("Ativo (sem job)")
  })

  test("maps watching/handing to running and preserves gave-up reason", () => {
    let s = transitionRelayUi(INITIAL_RELAY_UI_STATE, {
      type: "snapshot",
      data: {
        running: true,
        phase: "watching",
        job: { id: "j1", reason: "rate-limit" },
        attempt: 2,
        baseIp: "1.1.1.1",
        currentIp: "2.2.2.2",
        queued: 1,
      },
    })
    expect(s.kind).toBe("running")
    expect(relayPhaseLabel(s)).toBe("Girando IP")

    s = transitionRelayUi(s, {
      type: "snapshot",
      data: {
        running: true,
        phase: "idle",
        lastPhase: "gave-up",
        reason: "account-scoped",
      },
    })
    expect(s.kind).toBe("gave-up")
    expect(relayPhaseLabel(s)).toBe("Desistiu")
    expect(s.detail).toContain("conta")
  })

  test("reports unavailable when relay_unavailable arrives", () => {
    const s = transitionRelayUi(INITIAL_RELAY_UI_STATE, {
      type: "start-failed",
      error: "relay_unavailable",
    })
    expect(s.kind).toBe("unavailable")
    expect(relayPhaseLabel(s)).toBe("Relay ausente")
  })
})
