export interface Offer {
  slug: string
  name: string
  category: string
  kind: "free_plan" | "money" | "credits"
  benefit: string
  models: string[]
}

export function catalogPage(html: string) {
  const chunks = html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)
  const data = Array.from(chunks, (match) => JSON.parse(match[1]) as string).join("")
  const from = data.indexOf('{"items":[{"slug"')
  const end = data.indexOf(',"facets":', from)
  if (from < 0 || end < 0) throw Error("Formato do catálogo desconhecido")
  const page = JSON.parse(data.slice(from, end) + "}")
  if (!Number.isInteger(page.totalPages) || page.totalPages < 1 || page.totalPages > 24 || !Array.isArray(page.items))
    throw Error("Paginação inválida")
  const items: Offer[] = []
  for (const row of page.items) {
    if (row.status !== "published" || row.expiredAt) continue
    const kind = row.benefit?.kind
    if (!["free_plan", "money", "credits"].includes(kind) || !/^[a-z0-9-]+$/.test(row.slug)) continue
    items.push({
      slug: row.slug,
      name: String(row.name).slice(0, 100),
      category: String(row.category.name).slice(0, 80),
      kind,
      benefit: kind === "free_plan" ? "Plano gratuito" : String(row.benefitHeadline).slice(0, 100),
      models: row.models.slice(0, 60).map((m: { displayName: string }) => String(m.displayName).slice(0, 100)),
    })
  }
  return { items, page: Number(page.page), pages: Number(page.totalPages) }
}

let active: Promise<Offer[]> | undefined
export function listOffers() {
  return (active ??= refresh().finally(() => {
    active = undefined
  }))
}

async function refresh() {
  const entries = new Map<string, Offer>()
  const signal = AbortSignal.timeout(20000)
  for (let i = 1, pages = 1; i <= pages; i++) {
    const response = await fetch("https://gambiarraapi.cloud/apis?page=" + i, { signal, redirect: "error" })
    if (!response.ok || Number(response.headers.get("content-length")) > 3000000) throw Error("Catálogo indisponível")
    const html = await response.text()
    if (html.length > 3000000) throw Error("Página muito grande")
    const result = catalogPage(html)
    if (result.page !== i || !result.items.length) throw Error("Página inválida")
    pages = result.pages
    for (const item of result.items) entries.set(item.slug, item)
  }
  return Array.from(entries.values())
}
