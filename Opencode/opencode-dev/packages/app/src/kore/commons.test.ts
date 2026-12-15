import { expect, test } from "bun:test"
import { cards, parseEntry, safeFlow, template, sensitive, modelScore } from "./commons"
test("shared boards regenerate DOM keys and reject bad cards", () => {
  const raw = JSON.stringify([{ id: "invalid", x: -600, y: 450, kind: "Ideia", text: "A" }])
  expect(cards(raw)[0]!.id).not.toBe(cards(raw)[0]!.id)
  expect(() => cards('[{"kind":"Arquivo","text":""}]')).toThrow()
  expect(() => cards(JSON.stringify(Array(201).fill(JSON.parse(raw)[0])))).toThrow()
})
test("catalog ignores malformed votes", () => {
  const entry = { id: crypto.randomUUID(), kind: "vote" as const, at: Date.now(), name: "A", body: "5" }
  expect(parseEntry(JSON.stringify(entry))).toEqual(entry)
  expect(parseEntry(JSON.stringify({ ...entry, body: "67" }))).toBeUndefined()
  expect(parseEntry("not-json")).toBeUndefined()
})
test("workflow imports omit credentials, activation, pinned data and identifiers", () => {
  const f = JSON.parse(template("Weather", "https://example.org"))
  f.nodes[1].credentials = { account: "private" }
  const saved = JSON.parse(safeFlow(JSON.stringify({ ...f, id: "remote", active: true, pinData: "private" })))
  expect(saved.active).toBeUndefined()
  expect(saved.nodes[1].credentials).toBeUndefined()
  expect(saved.pinData).toBeUndefined()
  expect(saved.id).toBeUndefined()
  expect(saved.nodes).toHaveLength(2)
})
test("secret filters and matching models", () => {
  for (const sample of ["Bearer abc", "senha=123", "sk-foo", "4539 1234 5678 9000", "private key"])
    expect(sensitive(sample)).toBe(true)
  expect(sensitive("const result = square(x)")).toBe(false)
  const free = { providerID: "local", id: "mini", cost: [{ input: 0, output: 0 }] }
  expect(modelScore(free, "oi")).toBeGreaterThan(modelScore({ ...free, cost: [{ input: 10, output: 50 }] }, "oi"))
  expect(modelScore({ ...free, id: "coder" }, "depurar código")).toBeGreaterThan(modelScore(free, "depurar código"))
})
