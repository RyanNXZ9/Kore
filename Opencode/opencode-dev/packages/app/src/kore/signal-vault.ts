// Signal Vault — tile coordinates, clockwise angles in radians, one ray per canvas column.
const maze = [
  "###############",
  "#.....#.......#",
  "#.##..#..##.#.#",
  "#.........#.#.#",
  "###.#.###...#.#",
  "#...#.....#...#",
  "#.#...#.#...#.#",
  "#.............#",
  "#.#...#.#...#.#",
  "#...#.....#...#",
  "#.###.###.#.###",
  "#...#.....#...#",
  "#.#...#.#...#.#",
  "#...#.....#...#",
  "###############",
]
const wall = (x: number, y: number) => maze[Math.floor(y)]?.[Math.floor(x)] !== "."
const { sin, cos, floor, min, max, abs, hypot } = Math

export function ray(x: number, y: number, dx: number, dy: number) {
  let a = floor(x),
    b = floor(y)
  const sx = dx < 0 ? -1 : 1,
    sy = dy < 0 ? -1 : 1
  const stepX = 1 / max(0.000001, abs(dx)),
    stepY = 1 / max(0.000001, abs(dy))
  let u = (dx < 0 ? x - a : a + 1 - x) * stepX,
    v = (dy < 0 ? y - b : b + 1 - y) * stepY
  for (;;) {
    const side = u > v
    const distance = side ? v : u
    if (side) {
      b += sy
      v += stepY
    } else {
      a += sx
      u += stepX
    }
    if (wall(a, b)) return { distance, side, tile: a + b, fraction: (side ? x + dx * distance : y + dy * distance) % 1 }
  }
}

type Point = { x: number; y: number }
function move(p: Point, x: number, y: number) {
  const clear = (a: number, b: number) =>
    !wall(a - 0.19, b - 0.19) && !wall(a + 0.19, b - 0.19) && !wall(a - 0.19, b + 0.19) && !wall(a + 0.19, b + 0.19)
  if (clear(p.x + x, p.y)) p.x += x
  if (clear(p.x, p.y + y)) p.y += y
}

export function arena(canvas: HTMLCanvasElement) {
  const c = canvas.getContext("2d")!
  const keys = new Set<string>()
  const depth = new Float32Array(360)
  const player = { x: 2.5, y: 7.5 }
  const bots: Point[] = []
  const sparks: (Point & { dx: number; dy: number; life: number })[] = []
  let angle = 0,
    energy = 100,
    score = 0,
    wave = 0,
    blast = 0,
    hurt = 0,
    walking = 0,
    paused = false,
    firing = false,
    pendingPulse = false
  let frame = 0,
    last = performance.now(),
    time = 0
  const rect = (x: number, y: number, w: number, h: number, color: string) => {
    c.fillStyle = color
    c.fillRect(floor(x), floor(y), Math.ceil(w), Math.ceil(h))
  }
  const text = (value: string, x: number, y: number, color = "#dbfff6") => {
    c.fillStyle = color
    c.font = "bold 10px monospace"
    c.fillText(value, x, y)
  }
  function spawn() {
    wave++
    const spots: Point[] = []
    for (let y = 1; y < 14; y++)
      for (let x = 1; x < 14; x++) {
        if (!wall(x, y) && hypot(player.x - x - 0.5, player.y - y - 0.5) > 4) spots.push({ x: x + 0.5, y: y + 0.5 })
      }
    if (wave === 1) bots.push({ x: 7.5, y: 7.5 })
    while (bots.length < 2 + wave) {
      const point = spots.splice(floor(Math.random() * spots.length), 1)[0]
      if (point && !bots.some((b) => b.x === point.x && b.y === point.y)) bots.push({ ...point })
    }
  }
  spawn()
  function update(dt: number) {
    time += dt
    const key = (k: string) => Number(keys.has(k))
    angle += (key("ArrowRight") - key("ArrowLeft")) * dt * 2.35
    const x = cos(angle),
      y = sin(angle)
    const f = key("KeyW") - key("KeyS") + key("ArrowUp") - key("ArrowDown"),
      s = key("KeyD") - key("KeyA")
    const speed = (dt * 3) / max(1, hypot(f, s))
    move(player, (x * f - y * s) * speed, (y * f + x * s) * speed)
    if (f || s) walking += dt * 11
    hurt = max(0, hurt - dt)
    blast = max(0, blast - dt)
    let target = -1,
      nearest = ray(player.x, player.y, x, y).distance
    for (const [i, bot] of bots.entries()) {
      const a = bot.x - player.x,
        b = bot.y - player.y,
        d = hypot(a, b) || 0.001
      const along = a * x + b * y
      if (along > 0 && along < nearest && abs(a * y - b * x) < 0.32) {
        target = i
        nearest = along
      }
      if (d < 0.72 && !hurt) {
        energy = max(0, energy - 12)
        hurt = 0.65
      }
      if (d > 0.57 && ray(player.x, player.y, a / d, b / d).distance > d) {
        const rate = ((0.48 + wave * 0.13) * dt) / d
        move(bot, -a * rate, -b * rate)
      }
    }
    if ((pendingPulse || firing || key("Space")) && !blast) {
      pendingPulse = false
      blast = 0.24
      if (target >= 0) {
        bots.splice(target, 1)
        score += 100
        for (let i = 0; i < 18; i++)
          sparks.push({ x: 180, y: 101, dx: (Math.random() - 0.5) * 170, dy: (Math.random() - 0.5) * 160, life: 0.35 })
      }
    }
    for (let i = sparks.length - 1; i >= 0; i--) {
      const p = sparks[i]
      p.x += p.dx * dt
      p.y += p.dy * dt
      p.dy += 220 * dt
      p.life -= dt
      if (p.life <= 0) sparks.splice(i, 1)
    }
    if (!bots.length && wave < 3) {
      energy = min(100, energy + 20)
      spawn()
    }
    if (!energy || !bots.length) paused = true
  }
  function draw() {
    const dx = cos(angle),
      dy = sin(angle)
    const horizon = 101 + floor(sin(walking) * 1.4)
    rect(0, 0, 360, 204, "#0a0e1b")
    for (let i = 0; i < 105; i++) {
      const l = floor(10 + i * 0.35)
      rect(0, horizon + i, 360, 1, "rgb(" + l + "," + (l + 5) + "," + (l + 13) + ")")
      if (i && (160 / i) % 1 < 0.035) rect(0, horizon + i, 360, 1, "#0c1120")
    }
    for (let i = 0; i < 360; i++) {
      const side = (i - 180) / 182
      const r = ray(player.x, player.y, dx - side * dy, dy + side * dx)
      depth[i] = r.distance
      const h = 182 / r.distance,
        top = horizon - h / 2,
        col = floor(r.fraction * 32)
      const light = r.tile % 3 ? "#3dd6c1" : "#fe9264"
      c.globalAlpha = min(1, 1.65 / (1 + r.distance * 0.46))
      rect(i, top, 1, h, r.side ? "#394053" : "#52596a")
      rect(i, top + h * 0.08, 1, h * 0.82, col < 2 || col > 29 ? "#171c29" : "#242d42")
      if (col > 3 && col < 28) {
        rect(i, top + h * 0.2, 1, h * 0.58, r.side ? "#343d54" : "#465369")
        rect(i, top + h * 0.12, 1, h * 0.026, light)
        if (col % 3) rect(i, top + h * 0.65, 1, h * 0.06, "#202535")
      }
      rect(i, top + h * 0.94, 1, max(1, h * 0.018), light)
      c.globalAlpha = 1
    }
    const sprites = bots
      .map((b) => {
        const a = b.x - player.x,
          d = b.y - player.y
        return { z: a * dx + d * dy, side: d * dx - a * dy }
      })
      .sort((a, b) => b.z - a.z)
    for (const b of sprites) {
      if (b.z < 0.15) continue
      const cx = 180 + (182 * b.side) / b.z,
        w = 56 / b.z,
        cy = horizon + sin(time * 4 + b.z) * w * 0.12
      for (let i = max(0, floor(cx - w)); i <= min(359, cx + w); i++) {
        if (depth[i] < b.z) continue
        const p = abs(i - cx) / w,
          h = w * (p < 0.58 ? 0.68 : p < 0.84 ? 0.39 : 0.22)
        rect(i, cy - h, 1, h * 2, "#230f22")
        rect(i, cy - h * 0.9, 1, h * 1.55, p > 0.7 ? "#b53b57" : "#e25a62")
        if (p < 0.65) rect(i, cy - w * 0.23, 1, w * 0.44, "#371531")
        if (p < 0.28) rect(i, cy - w * 0.14, 1, w * 0.23, "#ffed92")
        if (p < 0.39) rect(i, cy + h, 1, w * 0.18, "#ff8d52")
      }
    }
    for (const p of sparks) rect(p.x, p.y, 3, 3, "#ffcc61")
    for (const sign of [-1, 1]) {
      rect(179 + sign * 8, 101, 4, 1, "#c6fff2")
      rect(180, 100 + sign * 8, 1, 4, "#c6fff2")
      const x = sign < 0 ? 102 : 212,
        y = 167 + sin(walking) * 3 + blast * 40
      rect(x, y, 46, 55, "#101321")
      rect(x + 4, y + 4, 38, 48, "#50516a")
      rect(x + 9, y + 7, 28, 38, "#212338")
      rect(x + 12, y + 10, 22, 5, blast > 0.12 ? "#fff6b9" : "#57e2cb")
      if (blast > 0.16) {
        c.strokeStyle = "#fff5a4"
        c.lineWidth = 2
        c.beginPath()
        c.moveTo(x + 23, y)
        c.lineTo(180, 101)
        c.stroke()
      }
    }
    if (hurt > 0.47) rect(0, 0, 360, 204, "#ef335c44")
    rect(7, 7, 139, 20, "#070e1bdb")
    text("ENERGIA", 13, 21)
    rect(62, 13, 76, 8, "#384155")
    rect(62, 13, 0.76 * energy, 8, energy > 30 ? "#53eac8" : "#ff7367")
    rect(217, 7, 136, 20, "#070e1bdb")
    text("ONDA " + wave + "/3  " + score + " PTS", 226, 21)
    rect(7, 138, 60, 60, "#070e1bd9")
    maze.forEach((row, y) =>
      row.split("").forEach((cell, x) => {
        if (cell === "#") rect(7 + x * 4, 138 + y * 4, 4, 4, "#4f586b")
      }),
    )
    bots.forEach((b) => rect(6 + b.x * 4, 137 + b.y * 4, 3, 3, "#ff6667"))
    rect(6 + player.x * 4, 137 + player.y * 4, 3, 3, "#61ffde")
    rect(6 + player.x * 4 + dx * 4, 137 + player.y * 4 + dy * 4, 2, 2, "#ffffff")
    if (paused) {
      rect(0, 0, 360, 204, "#050814c9")
      c.textAlign = "center"
      text(!energy ? "SEM ENERGIA" : !bots.length ? "SETOR CONCLUÍDO" : "PAUSA", 180, 96)
      text(!energy || !bots.length ? "ENTER  /  JOGAR DE NOVO" : "P  /  CONTINUAR", 180, 116, "#5ceacf")
      c.textAlign = "start"
    }
  }
  function tick(now: number) {
    if (!paused) update(min(0.05, (now - last) / 1000))
    last = now
    draw()
    if (!paused) frame = requestAnimationFrame(tick)
  }
  function pause() {
    keys.clear()
    firing = pendingPulse = false
    paused = true
    cancelAnimationFrame(frame)
    draw()
  }
  function key(e: KeyboardEvent) {
    if (
      ![
        "KeyW",
        "KeyA",
        "KeyS",
        "KeyD",
        "KeyP",
        "Space",
        "Enter",
        "ArrowLeft",
        "ArrowRight",
        "ArrowUp",
        "ArrowDown",
      ].includes(e.code)
    )
      return
    e.stopPropagation()
    e.preventDefault()
    if (e.type === "keyup") {
      keys.delete(e.code)
      return
    }
    if (e.repeat) return
    if (e.code === "Enter" && (!energy || !bots.length)) {
      Object.assign(player, { x: 2.5, y: 7.5 })
      wave = score = angle = blast = hurt = walking = 0
      energy = 100
      bots.length = sparks.length = 0
      spawn()
    } else if (e.code === "KeyP" && energy && bots.length) {
      if (!paused) return pause()
    } else {
      keys.add(e.code)
      return
    }
    keys.clear()
    firing = pendingPulse = false
    paused = false
    last = performance.now()
    frame = requestAnimationFrame(tick)
  }
  canvas.onkeydown = canvas.onkeyup = key
  canvas.onblur = pause
  canvas.onpointerdown = (e) => {
    canvas.focus()
    canvas.setPointerCapture(e.pointerId)
    firing = pendingPulse = true
  }
  canvas.onpointermove = (e) => {
    if (firing) angle += e.movementX * 0.006
  }
  canvas.onpointerup =
    canvas.onpointercancel =
    canvas.onlostpointercapture =
      () => {
        firing = false
      }
  window.addEventListener("blur", pause)
  frame = requestAnimationFrame(tick)
  return {
    pause,
    dispose() {
      cancelAnimationFrame(frame)
      window.removeEventListener("blur", pause)
    },
  }
}
