import { test, expect } from "bun:test"
import { sentences } from "./voice-audio"
test("spoken phrases preserve punctuation and skip URLs", () => {
  expect(sentences("Oi, tudo bem? Vamos testar a voz agora! Consulte https://example.net")).toEqual([
    "Oi, tudo bem? Vamos testar a voz agora!",
    "Consulte link no chat",
  ])
})
test("voice blocks stay short and skip fenced code", () => {
  const parts = sentences(
    "Olá **Ryan**. " +
      String.fromCharCode(96).repeat(3) +
      "secret" +
      String.fromCharCode(96).repeat(3) +
      " texto".repeat(1500),
  )
  expect(parts.join(" ")).not.toContain("secret")
  expect(parts.every((p) => p.length <= 210)).toBe(true)
  expect(parts.length).toBeGreaterThan(10)
})
