// Pixel-art mascots for Kore.
// One 16x13 glyph grid per pose, tinted by a per-character palette, drawn on a canvas.
import { createEffect, createSignal, onCleanup, onMount, type Component } from "solid-js"

import idleUrl from "./kore-idle.png"
import stepsUrl from "./kore-steps.png"

export type KorePetId = "kore" | "clawd" | "cat" | "dragon" | "whale" | "cowboy" | "shades" | "wizard" | "bloub"

export const KORE_PETS: ReadonlyArray<{ id: KorePetId; label: string }> = [
  { id: "kore", label: "Kore" },
  { id: "clawd", label: "Clawd" },
  { id: "cat", label: "Gato" },
  { id: "dragon", label: "Dragão" },
  { id: "whale", label: "Baleia" },
  { id: "cowboy", label: "Cowboy" },
  { id: "shades", label: "Óculos" },
  { id: "wizard", label: "Mago" },
  { id: "bloub", label: "Bloub" },
]

const PET_PALS: Record<KorePetId, Record<string, string>> = {
  kore: {},
  clawd: { "#": "#d97757", s: "#b55c3f", o: "#141413", a: "#f0a689", h: "#8b5e3c" },
  cat: { "#": "#947fd6", s: "#7059b8", o: "#141413", a: "#d6c8ff", h: "#f472b6" },
  dragon: { "#": "#cbd5e1", s: "#8fa1c0", o: "#1e1936", a: "#38bdf8", h: "#a855f7" },
  whale: { "#": "#4e8cff", s: "#2f63d6", o: "#141413", a: "#bae6fd", h: "#38bdf8" },
  cowboy: { "#": "#d97757", s: "#b55c3f", o: "#141413", a: "#f5c26b", h: "#8b5e3c" },
  shades: { "#": "#e0896b", s: "#ba664a", o: "#111827", a: "#38bdf8", h: "#111827" },
  wizard: { "#": "#8a74cf", s: "#654ea8", o: "#141413", a: "#fde047", h: "#4c1d95" },
  bloub: { "#": "#ff4b6e", s: "#cc294b", o: "#141413", a: "#ffd1dc", h: "#fbbf24" },
}

const BASE_SPRITE = [
  "................",
  "................",
  "..############..",
  "..############..",
  "..##o######o##..",
  "..##o######o##..",
  "..############..",
  "################",
  "################",
  "..############..",
  "...#.#....#.#...",
  "...#.#....#.#...",
  "................",
]

function set(grid: string[][], y: number, x: number, ch: string) {
  const row = grid[y]
  if (row && x >= 0 && x < row.length) row[x] = ch
}

function getSprite(kind: KorePetId, blink: boolean, step: number, jump: boolean): string[][] {
  const grid = BASE_SPRITE.map((row) => row.split(""))
  if (kind === "cat") {
    set(grid, 1, 2, "#"); set(grid, 1, 3, "#"); set(grid, 1, 12, "#"); set(grid, 1, 13, "#")
    set(grid, 0, 2, "s"); set(grid, 0, 13, "s")
    set(grid, 6, 14, "#"); set(grid, 5, 15, "#"); set(grid, 4, 15, "a")
    set(grid, 7, 0, "."); set(grid, 7, 1, "."); set(grid, 8, 0, "."); set(grid, 8, 1, ".")
  } else if (kind === "dragon") {
    set(grid, 0, 3, "h"); set(grid, 1, 3, "h"); set(grid, 0, 12, "h"); set(grid, 1, 12, "h")
    set(grid, 6, 5, "a"); set(grid, 6, 6, "a"); set(grid, 6, 9, "a"); set(grid, 6, 10, "a")
    set(grid, 7, 5, "a"); set(grid, 7, 6, "a"); set(grid, 7, 9, "a"); set(grid, 7, 10, "a")
    set(grid, 5, 15, "h"); set(grid, 6, 14, "s")
  } else if (kind === "whale") {
    set(grid, 0, 7, "a"); set(grid, 0, 8, "a"); set(grid, 1, 6, "a"); set(grid, 1, 9, "a")
    for (let x = 4; x <= 11; x++) set(grid, 8, x, "a")
  } else if (kind === "cowboy") {
    for (let x = 4; x <= 11; x++) set(grid, 0, x, "h")
    for (let x = 1; x <= 14; x++) set(grid, 1, x, "h")
    set(grid, 1, 7, "a"); set(grid, 1, 8, "a")
  } else if (kind === "shades") {
    for (let x = 3; x <= 12; x++) set(grid, 4, x, "h")
    for (let x = 3; x <= 6; x++) set(grid, 5, x, "h")
    for (let x = 9; x <= 12; x++) set(grid, 5, x, "h")
    set(grid, 4, 4, "a"); set(grid, 4, 10, "a")
  } else if (kind === "wizard") {
    set(grid, 0, 7, "h"); set(grid, 0, 8, "h")
    for (let x = 5; x <= 10; x++) set(grid, 1, x, "h")
    set(grid, 1, 7, "a")
    for (let x = 2; x <= 13; x++) set(grid, 2, x, "h")
  } else if (kind === "bloub") {
    set(grid, 1, 4, "#"); set(grid, 1, 11, "#")
    set(grid, 6, 3, "a"); set(grid, 6, 12, "a")
    set(grid, 0, 7, "h"); set(grid, 0, 8, "h")
  }

  if (blink && kind !== "shades") {
    set(grid, 4, 4, "#"); set(grid, 4, 11, "#")
    set(grid, 5, 4, "s"); set(grid, 5, 11, "s")
  }

  if (jump) {
    grid[10] = "................".split("")
    grid[11] = "...#.#....#.#...".split("")
  } else if (step % 2 === 1) {
    set(grid, 11, 3, "."); set(grid, 11, 12, ".")
  }

  return grid
}

export function drawPet(
  canvas: HTMLCanvasElement,
  kind: KorePetId,
  blink: boolean,
  step: number,
  jump: boolean,
  scale: number,
): void {
  const px = Math.max(2, Math.round(3 * scale))
  const w = 16 * px
  const h = 13 * px
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
    canvas.style.width = `${w}px`
    canvas.style.height = `${h}px`
  }
  const ctx = canvas.getContext("2d")
  if (!ctx) return
  ctx.clearRect(0, 0, w, h)
  const pal = PET_PALS[kind] ?? PET_PALS.clawd
  const grid = getSprite(kind, blink, step, jump)
  const dy = jump ? -px : step % 4 === 2 ? -1 : 0
  for (let y = 0; y < grid.length; y++) {
    const row = grid[y]!
    for (let x = 0; x < row.length; x++) {
      const ch = row[x]!
      const color = pal[ch]
      if (ch === "." || !color) continue
      ctx.fillStyle = color
      ctx.fillRect(x * px, y * px + dy, px, px)
    }
  }
}

/** A single pixel-art pet that blinks, bobs and jumps on its own clock. */
export const KorePetMascot: Component<{ kind: KorePetId; scale?: number; glow?: boolean }> = (props) => {
  let canvas: HTMLCanvasElement | undefined
  const [blink, setBlink] = createSignal(false)
  const [step, setStep] = createSignal(0)
  const [jump, setJump] = createSignal(false)

  const [frame, setFrame] = createSignal(-1)
  const idle = new Image(), steps = new Image()
  const paint = () => {
    if (!canvas) return
    if (props.kind === "kore") {
      const size = Math.round(44 * (props.scale ?? 1))
      const index = frame()
      const sheet = index < 0 ? idle : steps
      if (!sheet.naturalWidth) return
      canvas.width = canvas.height = size
      const ctx = canvas.getContext("2d")
      if (!ctx) return
      const side = sheet.naturalWidth / (index < 0 ? 1 : 3)
      const n = Math.max(0, index)
      ctx.drawImage(sheet, (n % 3) * side, Math.floor(n / 3) * side, side, side, 0, index < 0 ? size * .1 : 0, size, size)
      return
    }
    drawPet(canvas, props.kind, blink(), step(), jump(), props.scale ?? 1)
  }

  // Kind and scale come from settings; repaint immediately instead of waiting for the next animation tick.
  createEffect(() => {
    void props.kind
    void props.scale
    paint()
  })

  onMount(() => {
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false
    const timers: ReturnType<typeof setTimeout>[] = []
    const every = (ms: number, fn: () => void) => {
      const id = setInterval(() => {
        if (!document.hidden) fn()
      }, ms)
      timers.push(id)
    }

    idle.onload = steps.onload = paint
    idle.src = idleUrl
    steps.src = stepsUrl
    let beat = 0
    if (!reduceMotion) every(130, () => {
      if (props.kind !== "kore") return
      beat = (beat + 1) % 42
      setFrame(beat < 12 ? beat % 6 : -1)
    })
    paint()
    if (!reduceMotion) {
      every(3400 + Math.random() * 1600, () => {
        setBlink(true)
        timers.push(setTimeout(() => setBlink(false), 150))
      })
      every(460, () => setStep((s) => (s + 1) % 4))
      every(7200, () => {
        setJump(true)
        timers.push(setTimeout(() => setJump(false), 420))
      })
    }

    onCleanup(() => {
      for (const id of timers) {
        clearInterval(id)
        clearTimeout(id)
      }
    })
  })

  return (
    <div class="kore-pet" data-glow={props.glow ? "1" : undefined} aria-hidden="true">
      <canvas ref={canvas} />
    </div>
  )
}
