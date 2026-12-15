import { expect, test } from "bun:test"
import { ray, arena } from "./signal-vault"

test("rays hit the first solid tile in front of the spawn", () => {
  expect(ray(2.5, 7.5, 1, 0).distance).toBeCloseTo(11.5)
  expect(ray(2.5, 7.5, -1, 0).distance).toBeCloseTo(1.5)
  expect(ray(2.5, 7.5, 0, 1).distance).toBeCloseTo(0.5)
})

test("arena pauses, resumes and releases its animation and blur listener", () => {
  const old = Object.getOwnPropertyDescriptors(globalThis)
  let frame: FrameRequestCallback | undefined
  const labels: string[] = []
  const noop = () => {}
  let removed = false
  const ctx = {
    fillRect: noop,
    beginPath: noop,
    stroke: noop,
    moveTo: noop,
    lineTo: noop,
    fillText: (text: string) => labels.push(text),
  }
  const canvas = { getContext: () => ctx } as unknown as HTMLCanvasElement
  try {
    Object.assign(globalThis, {
      requestAnimationFrame: (fn: FrameRequestCallback) => {
        frame = fn
        return 1
      },
      cancelAnimationFrame: () => {
        frame = undefined
      },
      window: {
        addEventListener: noop,
        removeEventListener: () => {
          removed = true
        },
      },
    })
    const game = arena(canvas)
    const press = (code: string) =>
      canvas.onkeydown?.({ code, type: "keydown", preventDefault: noop, stopPropagation: noop } as KeyboardEvent)
    press("Space")
    frame?.(performance.now() + 20)
    expect(labels.some((text) => text.includes("100 PTS"))).toBe(true)
    game.pause()
    expect(labels).toContain("PAUSA")
    expect(frame).toBeUndefined()
    press("KeyP")
    expect(frame).toBeDefined()
    game.dispose()
    expect(frame).toBeUndefined()
    expect(removed).toBe(true)
  } finally {
    for (const key of ["requestAnimationFrame", "cancelAnimationFrame", "window"]) {
      if (old[key]) Object.defineProperty(globalThis, key, old[key])
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})
