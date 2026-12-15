import { expect, test } from "bun:test"
import { catalogPage } from "./kore-offers"

test("catalog accepts published offers and drops expired entries and bad paths", () => {
  const item = {
    slug: "sample",
    name: "API",
    status: "published",
    models: [{ displayName: "Demo" }],
    category: { name: "Texto" },
    benefit: { kind: "free_plan" },
  }
  const page = {
    items: [item, { ...item, slug: "../other" }, { ...item, expiredAt: "2025-01-01" }],
    page: 1,
    totalPages: 1,
    facets: {},
  }
  const source = JSON.stringify(page)
  const html = [source.slice(0, 42), source.slice(42)]
    .map((s) => "self.__next_f.push([1," + JSON.stringify(s) + "])")
    .join("")
  expect(catalogPage(html).items).toEqual([
    { slug: "sample", name: "API", models: ["Demo"], category: "Texto", kind: "free_plan", benefit: "Plano gratuito" },
  ])
  expect(() => catalogPage("<html>indisponível</html>")).toThrow()
})
