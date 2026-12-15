import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"

test("light themes keep the shell distinct without per-particle blend passes", () => {
  const noop = () => {}
  let frame: (time: number) => void = noop
  const modes = new Set<string>()
  const fibers = new Map<string, number>()
  const ctx = {
    fillStyle: "",
    set globalCompositeOperation(mode: string) {
      modes.add(mode)
    },
    fillRect() {
      fibers.set(this.fillStyle, (fibers.get(this.fillStyle) || 0) + 1)
    },
    createRadialGradient: () => ({ addColorStop: noop }),
    setTransform: noop,
    clearRect: noop,
    drawImage: noop,
    beginPath: noop,
    stroke: noop,
    arc: noop,
    fill: noop,
    moveTo: noop,
    lineTo: noop,
  }
  const canvas = { getContext: () => ctx, clientWidth: 1880, clientHeight: 890, style: {} }
  const brain = runInNewContext(
    readFileSync(new URL("./kore-brain.js", import.meta.url), "utf8") + "\ncreateBrain(canvas,actions)",
    {
      canvas,
      actions: { tooltip: noop, zoom: noop },
      performance,
      window: { addEventListener: noop },
      document: { addEventListener: noop, createElement: () => canvas },
      ResizeObserver: class {
        observe() {}
      },
      matchMedia: () => ({ matches: false, addEventListener: noop }),
      requestAnimationFrame: (cb: typeof frame) => {
        frame = cb
        return 1
      },
    },
  )
  const nodes = Array.from({ length: 320 }, (_, index) => ({
    index,
    name: "src/" + index + ".ts",
    group: "src",
    kind: "code",
    match: true,
  }))
  brain.show(true)
  brain.layout(
    nodes,
    nodes.slice(0, 98).map((n, i) => [n, nodes[i + 1]]),
    false,
    false,
  )
  brain.update(null, () => "#b21957", false)
  let time = 100
  for (const light of [true, false, true]) {
    const accent = "#88d7ee"
    brain.theme({ light, accent, connection: "#006544" })
    fibers.clear()
    frame((time += 50))
    const [color, count] = [...fibers].sort((a, b) => b[1] - a[1])[0]
    expect(count).toBeGreaterThan(1000)
    expect(color === accent).toBe(!light)
  }
  expect([...modes]).toEqual(["source-over"])
})
