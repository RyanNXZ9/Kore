import { test, expect } from "bun:test"
import { transition } from "./kore-ai-machine"
test("prevents duplicate submits and ignores stale feedback", () => {
  const saved = { type: "result" as const, text: "salvo", error: false }
  for (const type of ["load", "save"] as const) {
    const active = transition({ type: "ready" }, { type })
    expect(transition(active, { type: "save" })).toBe(active)
    const done = transition(active, saved)
    expect(done.type).toBe("notice")
    expect(transition(done, { type: "edit" })).toEqual({ type: "ready" })
    expect(transition(active, { ...saved, error: true })).toMatchObject({ type: "notice", error: true })
    const disposed = transition(active, { type: "dispose" })
    expect(transition(disposed, saved)).toBe(disposed)
  }
})
