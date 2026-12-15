// This renderer runs inside the graph page. Positions are independent of the 2D force layout.
function createBrain(canvas, actions) {
  const ctx = canvas.getContext("2d")
  const { sin, cos, PI, abs, pow, min, max } = Math
  const tau = 2 * PI
  const clamp = (x, lo, hi) => max(lo, min(hi, x))
  const reduced = matchMedia("(prefers-reduced-motion: reduce)")
  function random(seed) {
    return () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return seed / 4294967296
    }
  }
  const rng = random(71403)
  const sprites = new Map()
  function glow(color) {
    if (sprites.has(color)) return sprites.get(color)
    const tile = document.createElement("canvas")
    tile.width = tile.height = 96
    const c = tile.getContext("2d")
    const light = c.createRadialGradient(48, 48, 0, 48, 48, 48)
    light.addColorStop(0, "#ffffff")
    light.addColorStop(0.075, color + "ff")
    light.addColorStop(0.17, color + "90")
    light.addColorStop(0.38, color + "32")
    light.addColorStop(0.66, color + "0e")
    light.addColorStop(1, color + "00")
    c.fillStyle = light
    c.fillRect(0, 0, 96, 96)
    sprites.set(color, tile)
    return tile
  }
  const palette = { accent: "#71e9bb", ink: "#e8f0f4", deep: "#080c13", light: false }
  let pulseTile = glow("#ffd563")
  let flare = glow(palette.accent)
  function theme(colors) {
    if (Object.keys(colors).every((key) => palette[key] === colors[key])) return
    Object.assign(palette, colors)
    // Tint the shell once. Per-particle multiply forces destination reads on light themes.
    const tint = palette.accent.slice(1).match(/../g).map((hex) => parseInt(hex, 16))
    const brightness = tint[0] * 0.299 + tint[1] * 0.587 + tint[2] * 0.114
    const factor = min(1, 84 / max(1, brightness))
    palette.shell = palette.light
      ? "#" + tint.map((v) => Math.round(v * factor).toString(16).padStart(2, "0")).join("")
      : palette.accent
    sprites.clear()
    flare = glow(palette.shell)
    pulseTile = glow(palette.connection)
    for (const p of points) p.tile = glow(p.color)
    request()
  }
  const fibers = [],
    sparks = [],
    dust = []
  // Two rounded cortical halves separated by a narrow medial fissure.
  function cortex(side, u, v) {
    const lat = v + 0.088 * sin(6 * u + 3 * v) * cos(v) + 0.034 * sin(17 * u - 5 * v) * cos(v)
    const lon = u + (0.12 * sin(7 * v + 2 * u) + 0.05 * sin(14 * v - 5 * u)) * sin(u)
    const lateral = abs(sin(lon) * cos(lat))
    const z = cos(lon) * cos(lat)
    const fold = 1 + 0.021 * sin(11 * lon + 4 * lat) * cos(8 * lat) + 0.015 * sin(17 * lat - 3 * lon)
    const x = 0.014 + 0.945 * pow(lateral, 0.84) * fold * (1 - 0.08 * sin(lat))
    const y =
      -0.255 - 0.605 * sin(lat) * fold + 0.058 * z + 0.09 * Math.exp(-x * 10) + 0.046 * cos(7 * lon) * max(0, -sin(lat))
    return [side * x, y, 0.8 * z * fold]
  }
  function strand(count, path, strength) {
    for (let i = 0; i < count; i++) {
      const phase = i / count
      const [x, y, z] = path(phase)
      const noise = rng() < 0.86 ? 0.005 : 0.032
      const p = {
        x: x + (rng() - 0.5) * noise,
        y: y + (rng() - 0.5) * noise,
        z: z + (rng() - 0.5) * noise,
        light: strength * (0.18 + 0.82 * rng()),
        size: 0.64 + rng() * 1.03,
      }
      fibers.push(p)
      if (strength > 0.45 && count > 60 && rng() < 0.013) sparks.push(p)
    }
  }
  for (const s of [-1, 1]) {
    for (let i = 0; i < 10; i++) {
      const u = (i * PI) / 9
      strand(210, (t) => cortex(s, u, -1.55 + t * 3.1), 0.6 + rng() * 0.4)
    }
    for (let i = 0; i < 9; i++) {
      const v = (i - 4) * 0.316
      strand(230, (t) => cortex(s, t * PI, v + 0.106 * sin(t * 11 + i)), 0.6 + rng() * 0.38)
    }
    for (let i = 0; i < 32; i++) {
      const u = 0.47 + rng() * 2.2,
        v = rng() * 2 - 1,
        a = rng() * tau
      strand(104, (t) => cortex(s, u + 0.34 * sin(a + 4 * t), v + 0.235 * cos(a + 4 * t)), 0.45 + rng() * 0.5)
    }
  }
  // A second set of folded, deeper tracts remains visible when rotating inside the shell.
  for (const side of [-1, 1]) {
    for (let i = 0; i < 11; i++) {
      const depth = 0.42 + rng() * 0.43
      const offset = rng() * tau
      strand(
        144,
        (t) => {
          const [x, y, z] = cortex(side, 0.1 + t * 2.94, 0.48 * sin(offset + t * 8) + 0.25 * cos(t * 12) + 0.22)
          return [x * depth, y * depth - 0.06, z * depth]
        },
        0.7,
      )
    }
  }
  for (let i = 0; i < 26; i++) {
    const a = (tau * i) / 26
    strand(
      56,
      (t) => {
        const r = 0.46 - 0.24 * Math.sqrt(t) + 0.026 * sin(t * 6 + a)
        return [r * sin(a + t * 0.35), 0.15 + 0.89 * t, 0.7 * r * cos(a + t * 0.35) - 0.23 + t * 0.16]
      },
      0.68,
    )
  }
  for (let i = 0; i < 1200; i++) {
    dust.push({
      x: 3.4 * rng() - 1.7,
      y: 2.2 * rng() - 1.15,
      z: 2 * rng() - 1,
      light: rng() * 0.32,
      size: 0.45 + rng() * 0.7,
    })
  }

  let width = 0,
    height = 0,
    dpr = 1,
    frame = 0,
    last = 0,
    yaw = -0.2,
    pitch = -0.085,
    idle = 0
  let scale = 1,
    target = 1,
    panX = 0,
    panY = 0,
    pivotX = 0,
    pivotY = 0,
    time = 0
  let active = false,
    drag = null,
    hover = null,
    wave = null,
    points = [],
    links = [],
    labels = [],
    chosen = null
  let byNode = new Map(),
    focused = false,
    adaptAt = 0,
    stride = 3
  function resize() {
    width = canvas.clientWidth
    height = canvas.clientHeight
    dpr = min(1.5, window.devicePixelRatio || 1, Math.max(1, Math.sqrt(2400000 / max(1, width * height))))
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    request()
  }
  new ResizeObserver(resize).observe(canvas)
  let burstStart = -Infinity
  let galaxy = false,
    clouds = [],
    cores = [],
    highlights = null,
    live = false
  function layout(nodes, edges, byArea, universe = false) {
    if (galaxy !== universe) {
      galaxy = universe
      reset()
    }
    const systems = new Map()
    const folders = new Map()
    const primary = nodes.find((n) => n.system || n.members?.[0]?.system)
    if (galaxy)
      for (const n of nodes) {
        const file = n.members?.[0] ?? n
        const key = file.system || primary?.system || primary?.members?.[0]?.system || "Memórias"
        if (!systems.has(key)) systems.set(key, { center: systems.size, groups: new Map() })
        const system = systems.get(key)
        const path = file.name.slice(0, file.name.lastIndexOf("/") + 1)
        if (!system.groups.has(path)) system.groups.set(path, { order: system.groups.size, count: 0, system })
        const folder = system.groups.get(path)
        folder.count++
        folders.set(n, folder)
      }
    const cols = Math.ceil(Math.sqrt(systems.size)),
      rows = Math.ceil(systems.size / cols)
    function spiral(system, r, arm, noise, thickness) {
      const a = (arm * tau) / 4 + 4.9 * r + noise
      const scale = 1.04 / cols
      return {
        x: (((system.center % cols) - (cols - 1) / 2) * 2.35) / cols + scale * r * cos(a),
        y: thickness * scale,
        z: ((Math.floor(system.center / cols) - (rows - 1) / 2) * 2.35) / cols + scale * r * sin(a),
      }
    }
    clouds = []
    cores = []
    const seed = random(514)
    for (const system of systems.values()) {
      cores.push({ ...spiral(system, 0, 0, 0, 0), light: 1 })
      for (let i = 0; i < 10500 / systems.size; i++) {
        const r = seed() ** 0.78
        clouds.push({
          ...spiral(
            system,
            r,
            Math.floor(seed() * 4),
            (seed() + seed() - 1) * 0.32,
            (seed() + seed() - 1) * (0.1 - 0.07 * r),
          ),
          size: 0.45 + seed(),
          light: 0.28 + 0.68 * seed(),
        })
      }
    }
    clearHover()
    const buckets = new Map()
    for (const n of nodes) {
      const key = byArea ? n.group : n.kind
      if (!buckets.has(key)) buckets.set(key, { name: key, count: 0, list: [] })
      const bucket = buckets.get(key)
      bucket.count += n.members?.length ?? 1
      bucket.list.push(n)
    }
    let cursor = 0
    // Allocate angular sectors in proportion to the number of visible points.
    for (const group of buckets.values()) {
      group.start = cursor
      group.span = (tau * (group.list.length + 5)) / (nodes.length + 5 * buckets.size)
      cursor += group.span
    }
    const grouped = nodes.some((n) => n.members) || (byArea && buckets.size > 1)
    const list = nodes.map((node) => {
      const id = node.note ? node.note.id : node.members ? node.name + node.index : node.name
      let hash = 2166136261
      for (let j = 0; j < id.length; j++) hash = Math.imul(hash ^ id.charCodeAt(j), 16777619)
      const rand = random(hash)
      const spread = () => rand() + rand() + rand() - 1.5
      if (galaxy) {
        const folder = folders.get(node)
        const count = folder.system.groups.size
        const r = node.note
          ? rand() * 0.12
          : count <= 4 || folder.count > nodes.length * 0.12
            ? Math.sqrt(rand())
            : clamp(Math.sqrt((folder.order + 0.5) / count) + spread() * 0.12, 0.04, 1)
        const arm = count < 4 ? Math.floor(rand() * 4) : folder.order
        return {
          node,
          ...spiral(folder.system, r, arm, spread() * 0.21, spread() * (0.12 - 0.08 * r)),
          phase: rand() * tau,
          peers: new Set(),
          visible: false,
        }
      }
      const group = buckets.get(byArea ? node.group : node.kind)
      const angle = grouped ? group.start + (0.055 + 0.89 * rand()) * group.span : tau * rand()
      const radius = 0.14 + 0.78 * Math.sqrt(rand())
      const x = sin(angle) * radius
      const y = -0.235 - cos(angle) * radius * 0.62 + 0.037 * spread()
      const z = max(0.18, Math.sqrt(1 - radius * radius)) * 0.77 * (rand() * 2 - 1)
      return { node, x, y, z, phase: rand() * tau, peers: new Set(), visible: false }
    })
    // Separate very close neighbours in world space, without changing the source data.
    const cell = min(0.12, 0.45 / Math.cbrt(max(1, list.length)))
    const grid = new Map()
    for (const p of list) {
      const key = () => Math.floor(p.x / cell) * 1000000 + Math.floor(p.y / cell) * 1000 + Math.floor(p.z / cell)
      for (let i = 0; !galaxy && i < 6 && grid.has(key()); i++) {
        p.y += (i % 2 ? -1 : 1) * (i + 1) * cell * 0.84
      }
      grid.set(key(), p)
    }
    if (galaxy) {
      const groups = new Map()
      for (const star of list) {
        const first = star.node.members?.[0] ?? star.node
        if (first.note) continue
        const folder = folders.get(star.node)
        const path = first.name.slice(0,first.name.lastIndexOf("/") + 1)
        if (!groups.has(folder)) groups.set(folder,{path,stars:[],members:[]})
        const g = groups.get(folder)
        g.stars.push(star)
        for (const f of star.node.members ?? [star.node]) {
          if (f.name.slice(0,f.name.lastIndexOf("/") + 1) === path) g.members.push(f)
        }
      }
      for (const [folder,g] of [...groups].sort((a,b)=>b[1].members.length-a[1].members.length).slice(0,48)) {
        if (g.members.length===nodes.length && nodes.every(n=>!n.members)) continue
        const base=g.members[0]
        const center=spiral(folder.system,Math.sqrt((folder.order+.5)/folder.system.groups.size),folder.order,0,0)
        const planet={...center,node:{...base,name:g.path||"Raiz",members:g.members,planet:true},peers:new Set(g.stars),phase:folder.order,visible:false}
        for(const star of g.stars) star.peers.add(planet)
        list.push(planet)
      }
    }
    points = list
    byNode = new Map(points.map((p) => [p.node, p]))
    links = []
    for (const [a, b] of edges) {
      const p = byNode.get(a),
        q = byNode.get(b)
      p.peers.add(q)
      q.peers.add(p)
      links.push([p, q])
    }
    for (const p of points) p.weight = min(2.4, Math.log2(1 + p.peers.size) * 0.42)
    labels = grouped
      ? [...buckets.values()]
          .sort((a, b) => b.count - a.count)
          .map((group) => ({
            name: group.name,
            total: group.count,
            points: group.list.map((n) => byNode.get(n)),
          }))
      : []
    request()
  }
  function update(selection, color, filtered) {
    chosen = byNode.get(selection)
    focused = filtered
    clearHover()
    for (const p of points) {
      p.color = color(p.node)
      p.tile = glow(p.color)
    }
    request()
  }
  function request() {
    if (active && !frame && !document.hidden) frame = requestAnimationFrame(render)
  }
  function render(now) {
    frame = 0
    if (!active || document.hidden || !width || !height) return
    if (!reduced.matches && now - last < 30 && !drag) return request()
    const start = performance.now()
    const dt = min(0.065, (now - last) / 1000)
    last = now
    if (!reduced.matches) {
      time += dt
      if (!drag && !hover && !chosen && now > idle && target < 1.45) yaw += dt * 0.046
    }
    if (scale !== target) {
      const next = reduced.matches || abs(target - scale) < 0.002 ? target : scale + (target - scale) * min(1, dt * 14)
      panX = pivotX + ((panX - pivotX) * next) / scale
      panY = pivotY + ((panY - pivotY) * next) / scale
      scale = next
      actions.zoom(Math.round(scale * 100))
    }
    const size = min(width * 0.44, height * 0.49)
    const cx = width / 2 + panX,
      cy = height * 0.482 + panY
    const ca = cos(yaw),
      sa = sin(yaw),
      cb = cos(pitch),
      sb = sin(pitch)
    const camera = 4.2 / scale
    function project(p, dx = 0, dy = 0) {
      const x = p.x + dx,
        y = p.y + dy
      const z = p.z * ca - x * sa
      const depth = z * cb + y * sb
      const diff = camera - depth
      if (diff < 0.15) return false
      const k = 4.2 / diff
      p.sx = cx + (x * ca + p.z * sa) * size * k
      p.sy = cy + (y * cb - z * sb) * size * k
      p.k = k
      p.depth = depth
      return p.sx > -40 && p.sx < width + 40 && p.sy > -40 && p.sy < height + 40
    }
    ctx.clearRect(0, 0, width, height)
    ctx.globalCompositeOperation = "source-over"
    const pulse = wave && (now - wave.start) / 1150
    if (pulse >= 1) wave = null
    const amount = (p) =>
      wave
        ? max(0, 1 - abs(Math.hypot(p.sx - wave.x, p.sy - wave.y) - pulse * max(width, height) * 1.2) / 56) *
          (1 - pulse)
        : 0
    ctx.fillStyle = palette.shell || palette.accent
    for (let i = 0; i < dust.length; i += 3) {
      const p = dust[i]
      if (project(p, 0.022 * sin(time * 0.65 + i), 0.033 * cos(time * 0.53 + i))) {
        ctx.globalAlpha = p.light
        ctx.fillRect(p.sx, p.sy, p.size, p.size)
      }
    }
    const intensity = (focused || chosen || hover ? 0.26 : 0.56) * (palette.light ? 1.48 : 1)
    ctx.fillStyle = palette.shell || palette.accent
    const field = galaxy ? clouds : fibers
    for (let i = 0; i < field.length; i += stride) {
      const p = field[i]
      if (!project(p)) continue
      const r = (palette.light ? max(1.1, p.size) : p.size) * min(1.9, p.k) * Math.sqrt(stride * 0.75)
      ctx.globalAlpha = min(1, intensity * p.light * (0.74 + 0.39 * p.depth) * 1.15 + amount(p))
      ctx.fillRect(p.sx, p.sy, r, r)
    }
    for (const p of galaxy ? cores : sparks)
      if (project(p)) {
        const r = (galaxy ? 60 : 6 + 11 * p.light) * min(1.7, p.k)
        ctx.globalAlpha = min(1, intensity * (0.46 + 0.36 * sin(time * 2 + p.x * 40 + p.y * 10)) + amount(p))
        ctx.drawImage(flare, p.sx - r, p.sy - r, 2 * r, 2 * r)
      }
    const focus = hover || chosen
    for (const p of points) {
      if (p.dx === undefined || (focus !== p && drag?.p !== p)) {
        p.dx = reduced.matches ? 0 : 0.017 * sin(time * 1.1 + p.phase * 3)
        p.dy = reduced.matches ? 0 : 0.017 * cos(time * 0.93 + p.phase * 2)
      }
      p.visible = project(p, p.dx, p.dy)
      if (!p.visible) continue
      p.near = focus && (focus === p || focus.peers.has(p))
      p.opacity = (focus && !p.near) || (highlights && !highlights.has(p.node)) ? 0.16 : 1
    }
    ctx.lineWidth = 0.8
    if (focus) {
      ctx.strokeStyle = focus.color
      for (const p of focus.peers) {
        if (!p.visible || !focus.visible) continue
        ctx.globalAlpha = 0.6
        ctx.beginPath()
        ctx.moveTo(focus.sx, focus.sy)
        ctx.lineTo(p.sx, p.sy)
        ctx.stroke()
        const t = (time * 0.43 + p.phase) % 1
        ctx.fillStyle = p.color
        ctx.fillRect(focus.sx + (p.sx - focus.sx) * t - 1, focus.sy + (p.sy - focus.sy) * t - 1, 2, 2)
      }
    } else {
      ctx.strokeStyle = palette.connection || palette.ink
      ctx.globalAlpha = live ? 0.82 : clamp(16 / max(1, links.length), palette.light ? 0.14 : 0.068, palette.light ? 0.28 : 0.19)
      ctx.beginPath()
      for (let i = 0; i < links.length; i += max(1, Math.ceil(links.length / 500))) {
        const [a, b] = links[i]
        if (!a.visible || !b.visible || !a.node.match || !b.node.match) continue
        ctx.moveTo(a.sx, a.sy)
        ctx.lineTo(b.sx, b.sy)
      }
      ctx.stroke()
    }
    // Travelling impulses only follow real dependency paths.
    if (!focus && links.length) {
      const step = max(1, Math.ceil(links.length / 42))
      for (let i = 0; i < links.length; i += step) {
        const [a, b] = links[i]
        if (!a.visible || !b.visible) continue
        const t = (time * 0.35 + a.phase + i * 0.17) % 1
        const x = a.sx + (b.sx - a.sx) * t,
          y = a.sy + (b.sy - a.sy) * t
        ctx.globalAlpha = 0.72
        ctx.drawImage(pulseTile, x - 9, y - 9, 18, 18)
        ctx.fillStyle = palette.connection || palette.ink
        ctx.fillRect(x - 1.25, y - 1.25, 2.5, 2.5)
      }
    }
    // Keep individual colours legible at low zoom and on high-density displays.
    const density = points.length / Math.pow(max(0.38, (size * scale) / 400), 2)
    const exposure = clamp(Math.sqrt(980 / max(1, density)), 0.23, 1)
    const base = clamp(10 / Math.pow(max(1, points.length), 0.3), 1.25, 3.8)
    let flashes=0
    for (const p of points) {
      if (!p.visible) continue
      if (p.node.planet) {
        const radius=clamp((5+Math.log2(p.node.members.length+1))*Math.sqrt(p.k),5,17)
        ctx.globalAlpha=p.opacity
        const fill=ctx.createRadialGradient(p.sx-radius*.36,p.sy-radius*.45,0,p.sx,p.sy,radius)
        fill.addColorStop(0,"#ffffff");fill.addColorStop(.36,p.color);fill.addColorStop(1,"#142047")
        ctx.fillStyle=fill;ctx.beginPath();ctx.arc(p.sx,p.sy,radius,0,tau);ctx.fill()
        ctx.strokeStyle=p.color;ctx.lineWidth=1.25;ctx.beginPath()
        ctx.ellipse(p.sx,p.sy,radius*1.65,radius*.45,-.38,0,tau);ctx.stroke()
        continue
      }
      const age=(now-burstStart)/1350
      if (age>=0 && age<1 && highlights?.has(p.node) && !reduced.matches && flashes++<24) {
        const radius=(12+age*50)*min(1.4,p.k)
        ctx.globalAlpha=(1-age)*.9
        ctx.drawImage(flare,p.sx-radius,p.sy-radius,2*radius,2*radius)
        ctx.strokeStyle=p.color;ctx.lineWidth=1.6;ctx.beginPath();ctx.arc(p.sx,p.sy,radius*.7,0,tau);ctx.stroke()
      }
      const boost = amount(p)
      const light = p.near || (focused && p.node.match) ? 1 : exposure
      const r =
        ((base + 0.68 * p.weight) * (0.64 + 0.36 * light) + boost * 2 + (focus === p ? 3 : 0)) *
        clamp(Math.sqrt(p.k), 0.68, 2.6)
      const opacity = p.opacity * clamp(0.75 + 0.3 * p.depth + 0.13 * sin(time * 2 + p.phase) + boost, palette.light ? 0.72 : 0.2, 1)
      const halo = r * (p.near ? 7.2 : 6.2)
      ctx.globalAlpha = opacity * light
      if (p.near || (!palette.light && r >= 1.25)) {
        ctx.drawImage(p.tile, p.sx - halo, p.sy - halo, halo * 2, halo * 2)
      }
      ctx.fillStyle = p.color
      ctx.beginPath()
      ctx.arc(p.sx, p.sy, r, 0, tau)
      ctx.fill()
      if (p.node.members || p.weight >= 2 || focus === p) {
        ctx.strokeStyle = p.color
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.arc(p.sx, p.sy, r + 3, 0, tau)
        ctx.stroke()
      }
    }
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = "source-over"
    if (!focus && labels.length && width > 500) {
      const placed = []
      ctx.font = "500 12px system-ui"
      ctx.textAlign = "center"
      ctx.lineWidth = 3.5
      ctx.strokeStyle = palette.deep
      ctx.fillStyle = palette.ink
      for (const group of labels) {
        let x = 0,
          y = 0,
          count = 0
        for (const p of group.points) {
          if (!p.visible) continue
          x += p.sx
          y += p.sy
          count++
        }
        if (!count) continue
        x /= count
        y = y / count - 18
        if (y < 90 || y > height - 94 || x < 98 || x > width - 98) continue
        if (placed.some((q) => abs(x - q.x) < 195 && abs(y - q.y) < 40)) continue
        const label =
          (group.name.length > 19 ? group.name.slice(0, 18) + "…" : group.name) +
          " · " +
          group.total.toLocaleString("pt-BR")
        ctx.strokeText(label, x, y)
        ctx.fillText(label, x, y)
        placed.push({ x, y })
        if (placed.length === 7) break
      }
    }
    const cost = performance.now() - start
    if (now > adaptAt) {
      if (cost > 18) stride = min(6, stride + 1)
      else if (cost < 7) stride = max(2, stride - 1)
      adaptAt = now + 1200
    }
    if (!reduced.matches || scale !== target) request()
  }

  function pick(e) {
    let best = 12,
      found = null
    for (const p of points) {
      if (!p.visible) continue
      const d = Math.hypot(p.sx - e.offsetX, p.sy - e.offsetY)
      if (d < best) {
        found = p
        best = d
      }
    }
    return found
  }
  function clearHover() {
    hover = null
    actions.tooltip(null)
    canvas.style.cursor = "grab"
  }
  function reset() {
    yaw = -0.2
    pitch = galaxy ? -0.82 : -0.085
    target = scale = 1
    panX = panY = 0
    wave = null
    actions.zoom(100)
    clearHover()
    idle = performance.now() + 2800
    request()
  }
  function zoom(factor, x = width / 2, y = height * 0.482) {
    target = clamp(target * factor, 0.54, 8)
    pivotX = x - width / 2
    pivotY = y - height * 0.482
    clearHover()
    request()
  }
  canvas.onwheel = (e) => {
    e.preventDefault()
    zoom(Math.exp(-clamp(e.deltaY, -200, 200) * 0.0017), e.offsetX, e.offsetY)
  }
  canvas.onpointerdown = (e) => {
    if (e.button !== 0 || drag) return
    canvas.focus({ preventScroll: true })
    drag = { id: e.pointerId, x: e.offsetX, y: e.offsetY, yaw, pitch, panX, panY, pan: e.shiftKey, p: pick(e) }
    canvas.setPointerCapture(e.pointerId)
    clearHover()
    canvas.style.cursor = "grabbing"
  }
  canvas.onpointermove = (e) => {
    if (drag) {
      if (e.pointerId !== drag.id) return
      const dx = e.offsetX - drag.x,
        dy = e.offsetY - drag.y
      if (!drag.moved && Math.hypot(dx, dy) < 4) return
      drag.moved = true
      if (drag.pan) {
        panX = drag.panX + dx
        panY = drag.panY + dy
      } else {
        yaw = drag.yaw + (dx * 0.007) / Math.sqrt(scale)
        pitch = clamp(drag.pitch - (dy * 0.007) / Math.sqrt(scale), -1.55, 1.55)
      }
    } else {
      const p = pick(e)
      if (p === hover) return
      hover = p
      canvas.style.cursor = p ? "pointer" : "grab"
      actions.tooltip(p)
    }
    request()
  }
  canvas.onpointerup = (e) => {
    if (drag?.id !== e.pointerId) return
    const prev = drag
    drag = null
    clearHover()
    idle = performance.now() + 3600
    if (!prev.moved && Math.hypot(prev.x - e.offsetX, prev.y - e.offsetY) < 5) {
      if (!prev.p && !reduced.matches) wave = { x: e.offsetX, y: e.offsetY, start: performance.now() }
      actions.select(prev.p?.node)
    }
    request()
  }
  canvas.onlostpointercapture = canvas.onpointercancel = (e) => {
    if (drag?.id === e.pointerId) {
      drag = null
      clearHover()
      request()
    }
  }
  canvas.onpointerleave = () => {
    if (!drag) {
      clearHover()
      request()
    }
  }
  window.addEventListener("keydown", (e) => {
    if (
      !active ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      e.target.closest("input, select, textarea, dialog, button, [contenteditable]")
    )
      return
    switch (e.key) {
      case "ArrowLeft":
        yaw -= 0.1
        break
      case "ArrowRight":
        yaw += 0.1
        break
      case "ArrowUp":
        pitch = min(1.55, pitch + 0.1)
        break
      case "ArrowDown":
        pitch = max(-1.55, pitch - 0.1)
        break
      case "+":
      case "=":
        zoom(1.22)
        break
      case "-":
        zoom(0.82)
        break
      case "0":
        reset()
        break
      default:
        return
    }
    e.preventDefault()
    idle = performance.now() + 3600
    clearHover()
    request()
  })
  document.addEventListener("visibilitychange", request)
  reduced.addEventListener("change", request)
  return {
    theme,
    burst(){burstStart=performance.now();request()},
    highlight(set, isLive) {
      highlights = set
      live = isLive
      request()
    },
    layout,
    update,
    zoom,
    reset,
    show(value) {
      active = value
      canvas.hidden = !active
      clearHover()
      drag = null
      if (active) resize()
      else {
        cancelAnimationFrame(frame)
        frame = 0
      }
    },
  }
}
