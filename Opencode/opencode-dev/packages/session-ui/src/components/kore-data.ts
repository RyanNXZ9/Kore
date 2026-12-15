export interface ChartData {
  type: "bar" | "line" | "pie"
  title: string
  labels: string[]
  series: Array<{ name: string; values: number[] }>
}
function numeric(v: unknown) {
  if (typeof v === "number") return v
  if (typeof v !== "string") return NaN
  let s = v
    .trim()
    .replace(/^(?:R\$|US\$|\$|€)\s*/, "")
    .replace(/%$/, "")
    .replace(/−/g, "-")
  if (s.includes(",") && s.includes(".")) {
    s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replaceAll(".", "") : s.replaceAll(",", "")
  }
  return /^[+-]?\d+(?:[.,]\d+)?(?:e[+-]?\d+)?$/i.test(s) ? Number(s.replace(",", ".")) : NaN
}
export function parseChartSource(raw: string): ChartData | null {
  const text = raw.trim()
  if (!text || text.length > 250000) return null
  try {
    let obj
    if (text.startsWith("{")) obj = JSON.parse(text)
    else {
      const lines = text.split(/\r?\n/).filter((l) => l.trim())
      const first = lines.shift()!
      const sep = first.includes("\t") ? "\t" : first.includes(";") ? ";" : ","
      const split = (line: string) => line.split(sep).map((v) => v.trim().replace(/^"|"$/g, ""))
      const headers = split(first),
        rows = lines.map(split)
      if (rows.some((row) => row.length !== headers.length)) return null
      obj = {
        labels: rows.map((r) => r[0]),
        title: headers.slice(1).join(" · "),
        series: headers.slice(1).map((name, i) => ({ name, values: rows.map((r) => r[i + 1]) })),
      }
    }
    const labels: string[] = obj.labels.map(String)
    if (!labels.length || labels.length > 500 || labels.some((l) => !l.trim())) return null
    const rawSeries = obj.series ?? obj.datasets ?? [{ name: obj.title, values: obj.values ?? obj.data }]
    if (!Array.isArray(rawSeries) || rawSeries.length < 1 || rawSeries.length > 10) return null
    const series = rawSeries.map((s, i) => ({
      name: String(s.name || s.label || "Série " + (i + 1)),
      values: (s.values ?? s.data).map(numeric) as number[],
    }))
    if (
      series.some(
        (s) => s.values.length !== labels.length || s.values.some((v) => !Number.isFinite(v) || Math.abs(v) > 1e100),
      )
    )
      return null
    return {
      labels,
      series,
      type: obj.type === "line" || obj.type === "pie" ? obj.type : "bar",
      title: String(obj.title || "Gráfico"),
    }
  } catch {
    return null
  }
}

export function tableChart(text: string) {
  if (!text.includes("|") || text.includes("```")) return
  const table = text.match(/^\s*\|[^\n]+\|\s*\n\|[ :|-]+\|\s*\n(?:\|[^\n]+\|[ \t]*(?:\n|$)){2,}/m)?.[0]
  if (!table) return
  const rows = table
    .trim()
    .split(/\r?\n/)
    .map((row) =>
      row
        .trim()
        .slice(1, -1)
        .split("|")
        .map((cell) => cell.trim().replaceAll("**", "")),
    )
  if (rows.length > 52 || rows[0]!.length > 5 || rows[0]!.length < 2 || rows.some((r) => r.length !== rows[0]!.length))
    return
  const labels = rows.slice(2).map((row) => row[0])
  const series = rows[0]!.slice(1).map((name, i) => ({ name, values: rows.slice(2).map((row) => row[i + 1]) }))
  const type = /ano|data|mês|dia|hora|date|year|month/i.test(rows[0]![0]!) ? "line" : "bar"
  const json = JSON.stringify({ type, title: series.map((s) => s.name).join(" · "), labels, series })
  return parseChartSource(json) ? json : undefined
}
