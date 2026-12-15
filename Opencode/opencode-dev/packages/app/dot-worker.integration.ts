import { test, expect } from "bun:test"
import { render } from "solid-js/web"
import { DotWorker } from "./src/kore/dot-worker"

test("Cloud receives the exact selected model and rejects a stale selection", async () => {
  const previous = window.koreNative
  const calls: Record<string, unknown>[] = []
  const chip = document.createElement("button")
  chip.dataset.action = "composer-model"
  chip.dataset.koreProvider = "opencode"
  chip.dataset.koreModel = "demo-free"
  Object.defineProperty(chip, "getClientRects", { value: () => [{}] })
  Object.defineProperty(chip, "checkVisibility", { value: () => true })
  const host = document.createElement("div")
  document.body.append(chip, host)
  window.koreNative = {
    ...previous,
    dotWorker: async (payload) => {
      if (payload.action === "resolve") return payload.provider
      if (payload.action === "submit") {
        calls.push(payload)
        return { due: Date.now() }
      }
      return { jobs: [], history: [], checked: Date.now() }
    },
  } as typeof previous
  const dispose = render(() => DotWorker({ account: "test" }), host)
  try {
    await Bun.sleep(20)
    const field = host.querySelector("textarea")!
    const form = host.querySelector("form")!
    field.value = "Teste de tarefa"
    field.dispatchEvent(new Event("input", { bubbles: true }))
    chip.dataset.koreModel = "other-free"
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
    await Bun.sleep(10)
    expect(calls).toHaveLength(0)
    chip.dataset.koreModel = "demo-free"
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
    await Bun.sleep(10)
    expect(calls[0]).toMatchObject({
      account: "test",
      model: "demo-free",
      provider: "opencode",
      prompt: "Teste de tarefa",
    })
    expect(host.textContent).toContain("Recebida pela fila")
  } finally {
    dispose()
    host.remove()
    chip.remove()
    window.koreNative = previous
  }
})
