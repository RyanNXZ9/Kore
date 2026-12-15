import { parseChartSource, type ChartData } from "./kore-data"
const PALETTE = ["#82efd5", "#7ab8ff", "#ffbd87", "#b9a4ff", "#ff86a8", "#6ee7b7"]

function esc(s: unknown): string {
  return String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] || c,
  )
}

function buildChartSvg(data: ChartData, mode: "bar" | "line" | "pie"): string {
  const W = 580
  const H = 250
  const padL = 46
  const padR = 20
  const padT = 22
  const padB = 34
  const values = data.series.flatMap((s) => s.values)
  const minVal = Math.min(0, ...values)
  const maxVal = Math.max(0, ...values) || (minVal === 0 ? 1 : 0)
  const range = maxVal - minVal
  const format = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumSignificantDigits: 4 })
  const interval = Math.ceil(data.labels.length / 8)
  let svg = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;" xmlns="http://www.w3.org/2000/svg">`

  if (mode === "pie") {
    const vals = data.series[0]?.values ?? []
    const total = vals.reduce((a, b) => a + Math.max(0, b), 0) || 1
    let acc = 0
    const cx = 155
    const cy = 125
    const r = 88
    vals.forEach((v, i) => {
      const start = (acc / total) * Math.PI * 2 - Math.PI / 2
      acc += Math.max(0, v)
      const end = (acc / total) * Math.PI * 2 - Math.PI / 2
      const x1 = cx + r * Math.cos(start)
      const y1 = cy + r * Math.sin(start)
      const x2 = cx + r * Math.cos(end)
      const y2 = cy + r * Math.sin(end)
      const large = end - start > Math.PI ? 1 : 0
      const col = PALETTE[i % PALETTE.length]
      if (v === total) svg += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${col}"/>`
      else
        svg += `<path d="M${cx},${cy} L${x1},${y1} A${r},${r} 0 ${large},1 ${x2},${y2} Z" fill="${col}" opacity="0.92"/>`
      svg += `<rect x="290" y="${24 + i * 22}" width="11" height="11" rx="3" fill="${col}"/>`
      svg += `<text x="308" y="${34 + i * 22}" fill="#e6ebff" font-size="11.5">${esc(data.labels[i])} (${v})</text>`
    })
  } else {
    // Grid horizontal
    for (let g = 0; g <= 4; g++) {
      const y = padT + ((H - padT - padB) * g) / 4
      const v = format.format(maxVal - (range * g) / 4)
      svg += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="rgba(255,255,255,0.08)" stroke-dasharray="3 3"/>`
      svg += `<text x="${padL - 8}" y="${y + 4}" text-anchor="end" fill="#8e9bb8" font-size="10">${v}</text>`
    }
    const innerW = W - padL - padR
    const innerH = H - padT - padB
    if (mode === "line") {
      const stepX = innerW / Math.max(1, data.labels.length - 1)
      data.series.forEach((s, si) => {
        const col = PALETTE[si % PALETTE.length]
        const pts = s.values
          .map((v, i) => `${padL + i * stepX},${padT + innerH - ((v - minVal) / range) * innerH}`)
          .join(" ")
        svg += `<polyline fill="none" stroke="${col}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" points="${pts}"/>`
        s.values.forEach((v, i) => {
          const x = padL + i * stepX
          const y = padT + innerH - ((v - minVal) / range) * innerH
          svg += `<circle cx="${x}" cy="${y}" r="4" fill="${col}"><title>${esc(data.labels[i])} · ${esc(s.name)}: ${v}</title></circle>`
        })
      })
      data.labels.forEach((l, i) => {
        if (i % interval) return
        svg += `<text x="${padL + i * stepX}" y="${H - 10}" text-anchor="middle" fill="#9aa7c5" font-size="10.5">${esc(l.slice(0, 9))}</text>`
      })
    } else {
      const groupW = innerW / data.labels.length
      const barW = Math.min(44, (groupW * 0.85) / data.series.length)
      data.labels.forEach((l, i) => {
        const gx = padL + i * groupW + (groupW - barW * data.series.length) / 2
        data.series.forEach((s, si) => {
          const v = s.values[i] ?? 0
          const bh = Math.abs(v / range) * innerH
          const x = gx + si * barW
          const y = padT + ((maxVal - Math.max(v, 0)) / range) * innerH
          const col = PALETTE[si % PALETTE.length]
          svg += `<rect x="${x}" y="${y}" width="${barW * 0.88}" height="${bh}" rx="5" fill="${col}" opacity="0.92"><title>${esc(l)} · ${esc(s.name)}: ${v}</title></rect>`
        })
        if (i % interval) return
        svg += `<text x="${padL + i * groupW + groupW / 2}" y="${H - 10}" text-anchor="middle" fill="#9aa7c5" font-size="10.5">${esc(l.slice(0, 9))}</text>`
      })
    }
  }
  svg += "</svg>"
  return svg
}

export function renderChartCard(source: string): HTMLElement | null {
  const data = parseChartSource(source)
  if (!data) return null
  const card = document.createElement("div")
  card.setAttribute("data-component", "kore-viz-card")
  card.style.cssText =
    "border:1px solid rgba(130,239,213,0.25);background:rgba(12,17,28,0.88);border-radius:14px;padding:14px 16px;margin:8px 0;backdrop-filter:blur(12px);"

  const pie =
    data.labels.length <= 10 &&
    data.series.length === 1 &&
    data.series[0]!.values.every((v) => v >= 0) &&
    data.series[0]!.values.some((v) => v > 0)
  let currentMode: "bar" | "line" | "pie" = data.type === "pie" && !pie ? "bar" : data.type
  const header = document.createElement("div")
  header.style.cssText =
    "display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px;flex-wrap:wrap;"
  header.innerHTML = `<div style="display:flex;align-items:center;gap:8px;"><strong style="font-size:13.5px;color:#eef2ff;">${esc(data.title)}</strong></div>`

  const switcher = document.createElement("div")
  switcher.style.cssText = "display:flex;gap:5px;"
  const stage = document.createElement("div")
  const legend = document.createElement("div")
  legend.style.cssText = "display:flex;flex-wrap:wrap;gap:12px;margin-top:8px;font-size:11.5px;color:#9aa7c5;"
  legend.innerHTML = data.series
    .map(
      (s, i) =>
        `<span style="display:inline-flex;align-items:center;gap:5px;"><i style="width:9px;height:9px;border-radius:3px;background:${PALETTE[i % PALETTE.length]};display:inline-block;"></i>${esc(s.name)}</span>`,
    )
    .join("")

  const redraw = () => {
    stage.innerHTML = buildChartSvg(data, currentMode)
    switcher.querySelectorAll("button").forEach((b) => {
      const active = b.dataset.mode === currentMode
      b.setAttribute("aria-pressed", String(active))
      b.style.background = active ? "rgba(130,239,213,0.22)" : "rgba(255,255,255,0.06)"
      b.style.color = active ? "#82efd5" : "#9aa7c5"
    })
  }

  for (const [m, label] of [
    ["bar", "Barras"],
    ["line", "Linha"],
    ["pie", "Pizza"],
  ] as const) {
    const btn = document.createElement("button")
    btn.type = "button"
    if (m === "pie" && !pie) continue
    btn.dataset.mode = m
    btn.textContent = label
    btn.style.cssText =
      "border:1px solid rgba(255,255,255,0.1);border-radius:999px;padding:3px 10px;font-size:11px;font-weight:600;cursor:pointer;"
    btn.addEventListener("click", () => {
      currentMode = m
      redraw()
    })
    switcher.appendChild(btn)
  }

  header.appendChild(switcher)
  const details = document.createElement("details")
  details.style.cssText = "margin-top:10px;color:#d5e2f2;font-size:12px;overflow:auto;max-height:210px"
  details.innerHTML = `<summary style="cursor:pointer">Ver dados · ${data.labels.length} categorias</summary><table style="width:100%"><thead><tr><th>Categoria</th>${data.series.map((s) => "<th>" + esc(s.name) + "</th>").join("")}</tr></thead><tbody>${data.labels.map((label, i) => "<tr><td>" + esc(label) + "</td>" + data.series.map((s) => "<td>" + s.values[i] + "</td>").join("") + "</tr>").join("")}</tbody></table>`
  card.append(header, stage, legend, details)
  redraw()
  return card
}

function renderCompareCard(source: string): HTMLElement | null {
  try {
    const parsed = JSON.parse(source.trim()) as {
      title?: string
      items?: Array<{
        name: string
        price?: string
        score?: number
        pros?: string[]
        cons?: string[]
        verdict?: string
      }>
    }
    const items = Array.isArray(parsed) ? parsed : parsed.items
    if (!Array.isArray(items) || items.length === 0) return null
    const card = document.createElement("div")
    card.setAttribute("data-component", "kore-viz-card")
    card.style.cssText =
      "border:1px solid rgba(130,239,213,0.25);background:rgba(12,17,28,0.88);border-radius:14px;padding:14px 16px;margin:8px 0;overflow-x:auto;"
    const title = !Array.isArray(parsed) && parsed.title ? parsed.title : "Comparativo"
    card.innerHTML = `
      <div style="font-size:13.5px;font-weight:700;color:#eef2ff;margin-bottom:10px;">${esc(title)}</div>
      <table style="width:100%;border-collapse:collapse;font-size:12.5px;color:#e6ebff;">
        <thead>
          <tr style="border-bottom:1px solid rgba(255,255,255,0.1);color:#9aa7c5;text-align:left;">
            <th style="padding:7px 8px;">Item</th>
            <th style="padding:7px 8px;">Preço / Valor</th>
            <th style="padding:7px 8px;">Nota</th>
            <th style="padding:7px 8px;">Prós</th>
            <th style="padding:7px 8px;">Contras</th>
            <th style="padding:7px 8px;">Veredito</th>
          </tr>
        </thead>
        <tbody>
          ${items
            .map(
              (it) => `<tr style="border-bottom:1px solid rgba(255,255,255,0.06);">
                <td style="padding:8px;font-weight:700;">${esc(it.name)}</td>
                <td style="padding:8px;">${esc(it.price || "—")}</td>
                <td style="padding:8px;"><span style="background:rgba(130,239,213,0.18);color:#82efd5;padding:2px 8px;border-radius:999px;font-weight:700;">${esc(it.score ?? "—")}</span></td>
                <td style="padding:8px;color:#82efd5;">${(it.pros ?? []).map((p: string) => "+ " + esc(p)).join("<br/>")}</td>
                <td style="padding:8px;color:#ff86a8;">${(it.cons ?? []).map((c: string) => "− " + esc(c)).join("<br/>")}</td>
                <td style="padding:8px;font-weight:600;">${esc(it.verdict || "—")}</td>
              </tr>`,
            )
            .join("")}
        </tbody>
      </table>`
    return card
  } catch {
    return null
  }
}

function renderMindMapCard(source: string): HTMLElement | null {
  const lines = source
    .trim()
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  if (!lines.length) return null
  let root = "Mapa Mental"
  const branches: Array<{ title: string; children: string[] }> = []
  let cur: { title: string; children: string[] } | null = null
  for (const line of lines) {
    if (/^#\s+/.test(line)) {
      root = line.replace(/^#\s+/, "")
      continue
    }
    if (/^#{2,3}\s+/.test(line)) {
      cur = { title: line.replace(/^#{2,3}\s+/, ""), children: [] }
      branches.push(cur)
      continue
    }
    const clean = line.replace(/^[-*•]+\s+/, "")
    if (!cur) {
      cur = { title: clean, children: [] }
      branches.push(cur)
    } else {
      cur.children.push(clean)
    }
  }
  if (!branches.length) return null

  const W = 620
  const H = 320
  const cx = W / 2
  const cy = H / 2
  let svg = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;" xmlns="http://www.w3.org/2000/svg">`
  branches.slice(0, 8).forEach((b, i) => {
    const ang = (i / Math.min(8, branches.length)) * Math.PI * 2 - Math.PI / 2
    const bx = cx + 145 * Math.cos(ang)
    const by = cy + 96 * Math.sin(ang)
    const col = PALETTE[i % PALETTE.length]
    svg += `<line x1="${cx}" y1="${cy}" x2="${bx}" y2="${by}" stroke="${col}" stroke-opacity="0.6" stroke-width="2"/>`
    b.children.slice(0, 4).forEach((c, ci) => {
      const sa = ang + (ci - (Math.min(4, b.children.length) - 1) / 2) * 0.3
      const sx = bx + 92 * Math.cos(sa)
      const sy = by + 56 * Math.sin(sa)
      svg += `<line x1="${bx}" y1="${by}" x2="${sx}" y2="${sy}" stroke="${col}" stroke-opacity="0.35" stroke-width="1.4"/>`
      svg += `<circle cx="${sx}" cy="${sy}" r="4" fill="${col}"/>`
      svg += `<text x="${sx + (sx >= bx ? 8 : -8)}" y="${sy + 3}" text-anchor="${sx >= bx ? "start" : "end"}" fill="#d6def8" font-size="9.5">${esc(c.slice(0, 22))}</text>`
    })
    svg += `<rect x="${bx - 56}" y="${by - 13}" width="112" height="26" rx="13" fill="#131c2e" stroke="${col}" stroke-width="1.5"/>`
    svg += `<text x="${bx}" y="${by + 4}" text-anchor="middle" fill="#eef2ff" font-size="10.5" font-weight="600">${esc(b.title.slice(0, 18))}</text>`
  })
  svg += `<rect x="${cx - 72}" y="${cy - 17}" width="144" height="34" rx="17" fill="#82efd5"/>`
  svg += `<text x="${cx}" y="${cy + 5}" text-anchor="middle" fill="#091318" font-size="12" font-weight="800">${esc(root.slice(0, 22))}</text>`
  svg += "</svg>"

  const card = document.createElement("div")
  card.setAttribute("data-component", "kore-viz-card")
  card.style.cssText =
    "border:1px solid rgba(130,239,213,0.25);background:rgba(12,17,28,0.88);border-radius:14px;padding:12px 14px;margin:8px 0;"

  const top = document.createElement("div")
  top.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;"
  top.innerHTML = `<strong style="font-size:12.5px;color:#eef2ff;">Mapa Mental · ${esc(root)}</strong>`
  const exportBtn = document.createElement("button")
  exportBtn.type = "button"
  exportBtn.textContent = "Salvar na Rede de Notas"
  exportBtn.style.cssText =
    "border:1px solid rgba(130,239,213,0.4);background:rgba(130,239,213,0.14);color:#82efd5;border-radius:999px;padding:3px 10px;font-size:11px;font-weight:600;cursor:pointer;"
  exportBtn.addEventListener("click", async () => {
    const bridge = (
      window as unknown as {
        koreNative?: { exportMindMapToNetwork?: (m: unknown) => Promise<{ ok?: boolean; addedNotes?: number }> }
      }
    ).koreNative
    if (!bridge?.exportMindMapToNetwork) {
      exportBtn.textContent = "Disponível no Kore Desktop"
      return
    }
    exportBtn.disabled = true
    exportBtn.textContent = "Salvando…"
    try {
      const res = await bridge.exportMindMapToNetwork({ root, branches })
      exportBtn.textContent = res?.ok ? `Salvo (+${res.addedNotes ?? 0} nós)` : "Erro ao salvar"
    } catch {
      exportBtn.textContent = "Erro ao salvar"
    }
  })
  top.appendChild(exportBtn)

  const stage = document.createElement("div")
  stage.innerHTML = svg
  card.append(top, stage)
  return card
}

export function isKoreVizLanguage(lang: string): boolean {
  return lang === "kore-chart" || lang === "kore-compare" || lang === "kore-mindmap"
}

export function applyKoreVizBlock(wrapper: HTMLElement, language: string, source: string, complete: boolean): boolean {
  if (!isKoreVizLanguage(language)) return false
  const code = wrapper.querySelector<HTMLElement>(":scope > pre")
  if (code) code.style.display = complete ? "" : "none"
  if (!complete) return true
  const prev = wrapper.querySelector(':scope > [data-component="kore-viz-card"]')
  if (prev && wrapper.dataset.koreVizSource === source && complete) {
    if (code) code.style.display = "none"
    return true
  }
  prev?.remove()

  const el =
    language === "kore-chart"
      ? renderChartCard(source)
      : language === "kore-compare"
        ? renderCompareCard(source)
        : renderMindMapCard(source)
  if (!el) return false

  wrapper.dataset.koreVizSource = source
  const pre = wrapper.querySelector(":scope > pre") as HTMLElement | null
  if (pre) pre.style.display = "none"
  wrapper.appendChild(el)
  return true
}
