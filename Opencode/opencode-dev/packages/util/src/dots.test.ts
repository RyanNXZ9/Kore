import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { agenda, quote } from "./dots.js"

test("Dots persists and manages tasks and preferences without losing concurrent changes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "dots-"))
  try {
    const [a] = await Promise.all([
      agenda({ action: "add", kind: "task", text: "Pagar internet", date: "2026-12-15" }, dir),
      agenda({ action: "add", kind: "memory", text: "Gosto de café" }, dir),
    ])
    const id = a.item!.id
    expect((await agenda({ action: "list" }, dir)).total).toBe(2)
    await agenda({ action: "edit", id, text: "Pagar internet e luz" }, dir)
    await agenda({ action: "complete", id }, dir)
    expect((await agenda({ action: "list", date: "2026-12" }, dir)).items).toMatchObject([
      { done: true, text: "Pagar internet e luz" },
    ])
    await agenda({ action: "remove", id }, dir)
    expect((await agenda({ action: "list" }, dir)).total).toBe(1)
    await expect(agenda({ action: "add", kind: "event", text: "Reunião", date: "2026-02-30" }, dir)).rejects.toThrow()
    await expect(agenda({ action: "add", kind: "memory", text: "senha pessoal" }, dir)).rejects.toThrow()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
test("Dots returns dated quotes and rejects mismatches and invalid symbols", async () => {
  const mock = Object.assign(
    async () =>
      Response.json({
        chart: {
          result: [
            {
              meta: {
                symbol: "PETR4.SA",
                regularMarketPrice: 32,
                regularMarketTime: 1700000000,
                currency: "BRL",
                exchangeName: "SAO",
              },
            },
          ],
        },
      }),
    { preconnect: fetch.preconnect },
  )
  expect(await quote("petr4.sa", mock)).toMatchObject({ price: 32, currency: "BRL", at: "2023-11-14T22:13:20.000Z" })
  await expect(quote("AAPL", mock)).rejects.toThrow()
  await expect(quote("../", mock)).rejects.toThrow()
})
