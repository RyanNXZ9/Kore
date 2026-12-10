import { expect, test } from "bun:test"
import { registeredPanels, syncKorePlugins } from "../src/kore/plugin-host"

test("only installed and enabled plugins execute and keep their panels", async () => {
  const previous = window.koreNative
  const id = "lifecycle-fixture"
  let installed = false
  let enabled = false
  const requests: string[] = []
  const script = `document.body.dataset.pluginRuns = String(Number(document.body.dataset.pluginRuns || 0) + 1); kore.registerPanel({ id: "lifecycle-fixture", title: "Fixture", render: (node) => { node.textContent = "Plugin content" } })`
  window.koreNative = {
    getToken: async () => "fixture",
    ensureDaemon: async () => ({ ok: true, started: false }),
    request: async ({ path }) => {
      requests.push(path)

      if (path !== "/api/plugins" && path !== "/api/plugins/bundle") {
        return { ok: false, status: 404, text: JSON.stringify({ error: "Rota não encontrada." }) }
      }

      const data =
        path === "/api/plugins"
          ? { plugins: [{ id, name: "Fixture", version: "1.0.0", installed, enabled }] }
          : { css: "", scripts: [{ id, js: script, permissions: ["ui.inject"] }] }

      return { ok: true, status: 200, text: JSON.stringify(data) }
    },
  }

  try {
    await syncKorePlugins()
    expect(document.body.dataset.pluginRuns).toBeUndefined()
    expect(registeredPanels()).toHaveLength(0)
    installed = true
    enabled = true
    await syncKorePlugins()
    expect(registeredPanels().map((p) => p.pluginId)).toEqual([id])
    expect(document.body.dataset.pluginRuns).toBe("1")
    await syncKorePlugins(true)
    expect(document.body.dataset.pluginRuns).toBe("1")
    enabled = false
    await syncKorePlugins()
    expect(registeredPanels()).toHaveLength(0)
    enabled = true
    await syncKorePlugins()
    expect(document.body.dataset.pluginRuns).toBe("2")
    expect(registeredPanels()).toHaveLength(1)
    installed = false
    await syncKorePlugins()
    expect(registeredPanels()).toHaveLength(0)
    expect(requests).not.toContain("/api/plugins/installed")
  } finally {
    installed = false
    await syncKorePlugins()
    window.koreNative = previous
    delete document.body.dataset.pluginRuns
  }
})
