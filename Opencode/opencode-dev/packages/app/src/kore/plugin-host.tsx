import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show, type Component } from "solid-js"
import { Portal } from "solid-js/web"
import { Button } from "@opencode/ui/button"
import { ensureKoreDaemon, KORE_DAEMON_BASE, koreApi, type KorePluginItem } from "./api"
import "./plugin-host.css"

type KorePluginInfo = KorePluginItem & {
  entry_js?: string
  entry_css?: string
}

export interface KoreRegisteredPanel {
  id: string
  pluginId: string
  title: string
  subtitle?: string
  badge?: string
  render?: (container: HTMLElement) => void | (() => void)
  onOpen?: () => void
}

export interface KorePluginsSdk {
  version: number
  registerPanel: (panel: Omit<KoreRegisteredPanel, "pluginId"> & { pluginId?: string }) => void
  unregisterPanel: (id: string) => void
  toast: (message: string, durationMs?: number) => void
  openHub: (pluginId?: string) => void
  reload: () => Promise<void>
}

const [registeredPanels, setRegisteredPanels] = createSignal<KoreRegisteredPanel[]>([])
const [installedPlugins, setInstalledPlugins] = createSignal<KorePluginInfo[]>([])
const [hubOpen, setHubOpen] = createSignal(false)
const [selectedId, setSelectedId] = createSignal<string>("")
const [hubBusy, setHubBusy] = createSignal(false)
const [hubNote, setHubNote] = createSignal("")

const executedScripts = new Map<string, string>()
let activePluginIdForRegister = ""

export function notifyKorePluginsChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("kore:plugins-changed"))
  }
}

export function openKorePluginsHub(pluginId?: string): void {
  if (pluginId) setSelectedId(pluginId)
  setHubOpen(true)
  void syncKorePlugins(true)
}

function hashText(input: string): string {
  let h = 2166136261
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0).toString(16)
}

function registerPanelInternal(panel: Omit<KoreRegisteredPanel, "pluginId"> & { pluginId?: string }) {
  const id = String(panel.id || activePluginIdForRegister || "panel").trim()
  const pluginId = String(panel.pluginId || activePluginIdForRegister || id).trim()
  if (!id) return
  const entry: KoreRegisteredPanel = {
    id,
    pluginId,
    title: String(panel.title || id),
    subtitle: panel.subtitle ? String(panel.subtitle) : undefined,
    badge: panel.badge ? String(panel.badge) : undefined,
    render: typeof panel.render === "function" ? panel.render : undefined,
    onOpen: typeof panel.onOpen === "function" ? panel.onOpen : undefined,
  }
  setRegisteredPanels((prev) => {
    const rest = prev.filter((p) => p.id !== id)
    return [...rest, entry]
  })
}

function unregisterPanelInternal(id: string) {
  setRegisteredPanels((prev) => prev.filter((p) => p.id !== id))
}

function installGlobalSdk(): KorePluginsSdk {
  const sdk: KorePluginsSdk = {
    version: 1,
    registerPanel: registerPanelInternal,
    unregisterPanel: unregisterPanelInternal,
    toast(message: string, durationMs = 4500) {
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("kore:toast", { detail: { message, durationMs } }))
      }
    },
    openHub: openKorePluginsHub,
    reload: () => syncKorePlugins(true),
  }
  if (typeof window !== "undefined") {
    ;(window as unknown as { KorePlugins?: KorePluginsSdk }).KorePlugins = sdk
  }
  return sdk
}

export async function syncKorePlugins(force = false): Promise<void> {
  if (typeof window === "undefined") return
  const sdk = installGlobalSdk()
  try {
    const [bundle, inst] = await Promise.all([
      koreApi<{
        revision?: string
        css?: string
        scripts?: Array<{ id: string; js: string; permissions?: string[] }>
      }>("/api/plugins/bundle"),
      koreApi<{ plugins?: KorePluginInfo[] }>("/api/plugins/installed").catch(() => ({ plugins: [] })),
    ])

    const list = Array.isArray(inst?.plugins) ? inst.plugins : []
    setInstalledPlugins(list)

    const enabledIds = new Set(list.filter((p) => p.enabled).map((p) => p.id))
    // Drop panels belonging to plugins that were uninstalled or disabled
    setRegisteredPanels((prev) => prev.filter((p) => enabledIds.size === 0 || enabledIds.has(p.pluginId)))

    let styleEl = document.getElementById("kore-plugins-style") as HTMLStyleElement | null
    if (!styleEl) {
      styleEl = document.createElement("style")
      styleEl.id = "kore-plugins-style"
      document.head.appendChild(styleEl)
    }
    styleEl.textContent = bundle.css || ""

    const activeScripts = new Set<string>()
    for (const item of bundle.scripts ?? []) {
      activeScripts.add(item.id)
      const sig = hashText(item.js || "")
      if (!force && executedScripts.get(item.id) === sig) continue
      if (executedScripts.get(item.id) === sig && registeredPanels().some((p) => p.pluginId === item.id)) {
        continue
      }
      try {
        const perms = new Set(Array.isArray(item.permissions) ? item.permissions : ["ui.inject"])
        const audit = (permission: string, detail: string) => {
          void koreApi("/api/plugins/audit", {
            method: "POST",
            body: { id: item.id, plugin_id: item.id, permission, detail },
          }).catch(() => {})
        }
        const mediatedFetch = (input: RequestInfo | URL, init?: RequestInit) => {
          const url = typeof input === "string" ? input : input instanceof Request ? input.url : String(input)
          if (!perms.has("ui.network") && !url.startsWith(KORE_DAEMON_BASE)) {
            audit("ui.network", `fetch blocked: ${url.slice(0, 140)}`)
            return Promise.reject(new Error(`[Kore] Plugin "${item.id}" não possui permissão ui.network.`))
          }
          return window.fetch(input, init)
        }
        const mediatedStorage = perms.has("storage.read")
          ? window.localStorage
          : {
              getItem(k: string) {
                audit("storage.read", `localStorage.getItem blocked: ${k}`)
                return null
              },
              key() {
                audit("storage.read", "localStorage.key blocked")
                return null
              },
              setItem(k: string, v: string) {
                window.localStorage.setItem(`kore.pl.${item.id}.${k}`, v)
              },
              removeItem(k: string) {
                window.localStorage.removeItem(`kore.pl.${item.id}.${k}`)
              },
              get length() {
                return 0
              },
            }

        const scopedSdk: KorePluginsSdk = {
          ...sdk,
          registerPanel: (panel) => registerPanelInternal({ ...panel, pluginId: panel.pluginId || item.id }),
        }

        activePluginIdForRegister = item.id
        try {
          new Function("fetch", "localStorage", "kore", item.js)(mediatedFetch, mediatedStorage, scopedSdk)
          executedScripts.set(item.id, sig)
        } finally {
          activePluginIdForRegister = ""
        }
      } catch (err) {
        console.error("[Kore plugin]", item.id, err)
      }
    }

    for (const id of Array.from(executedScripts.keys())) {
      if (!activeScripts.has(id)) {
        executedScripts.delete(id)
      }
    }
  } catch {
    // Daemon offline or starting up — retry handled by host lifecycle
  }
}

export const KorePluginHost: Component = () => {
  let mountContainer: HTMLDivElement | undefined
  let cleanupRender: (() => void) | undefined

  onMount(() => {
    installGlobalSdk()
    let stopped = false
    let attempts = 0

    const tryBoot = async () => {
      if (stopped) return
      attempts += 1
      try {
        await syncKorePlugins(false)
        const hasDaemon = installedPlugins().length > 0 || Boolean(document.getElementById("kore-plugins-style"))
        if (hasDaemon) return
      } catch {
        // retry
      }
      if (attempts === 2) {
        void ensureKoreDaemon().catch(() => {})
      }
      if (!stopped && attempts < 12) {
        window.setTimeout(() => void tryBoot(), 2000)
      }
    }

    void tryBoot()

    const onChanged = () => {
      void syncKorePlugins(true)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && hubOpen()) {
        setHubOpen(false)
      }
    }

    window.addEventListener("kore:plugins-changed", onChanged)
    window.addEventListener("keydown", onKey)
    onCleanup(() => {
      stopped = true
      window.removeEventListener("kore:plugins-changed", onChanged)
      window.removeEventListener("keydown", onKey)
      cleanupRender?.()
    })
  })

  // Auto-select first plugin with a registered panel, or first installed plugin
  createEffect(() => {
    if (!hubOpen()) return
    const cur = selectedId()
    const list = installedPlugins()
    const panels = registeredPanels()
    if (cur && (list.some((p) => p.id === cur) || panels.some((p) => p.id === cur || p.pluginId === cur))) {
      return
    }
    const firstPanel = panels[0]
    if (firstPanel) {
      setSelectedId(firstPanel.pluginId || firstPanel.id)
    } else if (list[0]) {
      setSelectedId(list[0].id)
    } else {
      setSelectedId("")
    }
  })

  const selectedPlugin = createMemo(() => installedPlugins().find((p) => p.id === selectedId()) ?? null)
  const selectedPanel = createMemo(
    () => registeredPanels().find((p) => p.pluginId === selectedId() || p.id === selectedId()) ?? null,
  )

  // Mount plugin's custom panel inside the hub canvas
  createEffect(() => {
    const open = hubOpen()
    const panel = selectedPanel()
    if (cleanupRender) {
      try {
        cleanupRender()
      } catch {
        // ignore
      }
      cleanupRender = undefined
    }
    if (!open || !panel?.render || !mountContainer) return
    mountContainer.innerHTML = ""
    try {
      const teardown = panel.render(mountContainer)
      if (typeof teardown === "function") cleanupRender = teardown
    } catch (err) {
      mountContainer.textContent = `Erro ao renderizar painel do plugin: ${err instanceof Error ? err.message : String(err)}`
    }
  })

  const togglePluginEnabled = async (pl: KorePluginInfo) => {
    setHubBusy(true)
    setHubNote("")
    try {
      await koreApi("/api/plugins/toggle", {
        method: "POST",
        body: { id: pl.id, enabled: !pl.enabled },
      })
      await syncKorePlugins(true)
      setHubNote(pl.enabled ? `${pl.name} desativado.` : `${pl.name} ativado.`)
    } catch (err) {
      setHubNote(err instanceof Error ? err.message : String(err))
    } finally {
      setHubBusy(false)
    }
  }

  const removePlugin = async (pl: KorePluginInfo) => {
    setHubBusy(true)
    setHubNote("")
    try {
      await koreApi("/api/plugins/uninstall", {
        method: "POST",
        body: { id: pl.id },
      })
      if (selectedId() === pl.id) setSelectedId("")
      await syncKorePlugins(true)
      setHubNote(`${pl.name} removido.`)
    } catch (err) {
      setHubNote(err instanceof Error ? err.message : String(err))
    } finally {
      setHubBusy(false)
    }
  }

  const openPluginsStore = () => {
    setHubOpen(false)
    window.history.pushState({}, "", "/settings?tab=plugins")
    window.dispatchEvent(new PopStateEvent("popstate"))
  }

  return (
    <Show when={hubOpen()}>
      <Portal>
        <div
          class="kore-hub-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Seus Plugins"
          onClick={(e) => {
            if (e.target === e.currentTarget) setHubOpen(false)
          }}
        >
          <div class="kore-hub-modal">
            <aside class="kore-hub-sidebar">
              <div class="kore-hub-sidebar-head">
                <div>
                  <h2 class="kore-hub-title">Seus Plugins</h2>
                  <span class="kore-hub-sub">{installedPlugins().length} instalado(s)</span>
                </div>
                <Button size="small" variant="contrast" onClick={openPluginsStore}>
                  + Loja
                </Button>
              </div>

              <div class="kore-hub-nav">
                <For
                  each={installedPlugins()}
                  fallback={
                    <div class="kore-hub-empty-nav">
                      Nenhum plugin instalado ainda.
                    </div>
                  }
                >
                  {(pl) => {
                    const hasPanel = () =>
                      registeredPanels().some((p) => p.pluginId === pl.id || p.id === pl.id)
                    const kindLabel = () =>
                      hasPanel()
                        ? "Catálogo / UI"
                        : pl.entry_js
                          ? "Script"
                          : pl.entry_css
                            ? "Tema CSS"
                            : "Plugin"
                    return (
                      <button
                        type="button"
                        class="kore-hub-nav-item"
                        data-active={selectedId() === pl.id ? "true" : "false"}
                        onClick={() => setSelectedId(pl.id)}
                      >
                        <div class="kore-hub-nav-row">
                          <span class="kore-hub-dot" data-on={pl.enabled ? "true" : "false"} />
                          <span class="kore-hub-nav-name">{pl.name}</span>
                        </div>
                        <span class="kore-hub-nav-meta">
                          v{pl.version} · {kindLabel()}
                        </span>
                      </button>
                    )
                  }}
                </For>
              </div>

              <div class="kore-hub-sidebar-foot">
                <Button
                  size="small"
                  variant="ghost"
                  disabled={hubBusy()}
                  onClick={() => void syncKorePlugins(true)}
                >
                  Recarregar plugins
                </Button>
              </div>
            </aside>

            <main class="kore-hub-main">
              <div class="kore-hub-main-head">
                <div class="kore-hub-main-title-wrap">
                  <h3 class="kore-hub-main-title">
                    {selectedPanel()?.title || selectedPlugin()?.name || "Central de Plugins do Kore"}
                  </h3>
                  <Show when={selectedPanel()?.subtitle || selectedPlugin()?.description}>
                    <span class="kore-hub-sub">
                      {selectedPanel()?.subtitle || selectedPlugin()?.description}
                    </span>
                  </Show>
                </div>
                <div class="kore-hub-main-actions">
                  <Show when={selectedPlugin()}>
                    {(pl) => (
                      <>
                        <Button
                          size="small"
                          variant="outline"
                          disabled={hubBusy()}
                          onClick={() => void togglePluginEnabled(pl())}
                        >
                          {pl().enabled ? "Desativar" : "Ativar"}
                        </Button>
                        <Button
                          size="small"
                          variant="ghost"
                          disabled={hubBusy()}
                          onClick={() => void removePlugin(pl())}
                        >
                          Remover
                        </Button>
                      </>
                    )}
                  </Show>
                  <button
                    type="button"
                    class="kore-hub-close"
                    aria-label="Fechar"
                    onClick={() => setHubOpen(false)}
                  >
                    ×
                  </button>
                </div>
              </div>

              <Show when={hubNote()}>
                <div class="kore-hub-note">{hubNote()}</div>
              </Show>

              <div class="kore-hub-content">
                <Show
                  when={selectedPanel()?.render}
                  fallback={
                    <Show
                      when={selectedPlugin()}
                      fallback={
                        <div class="kore-hub-empty-main">
                          <h3>Nenhum plugin instalado ainda</h3>
                          <p>
                            Explore a loja da comunidade Kore para instalar catálogos de repositórios, temas, utilidades
                            e integrações em 1 clique.
                          </p>
                          <Button size="normal" variant="contrast" onClick={openPluginsStore}>
                            Abrir Loja de Plugins
                          </Button>
                        </div>
                      }
                    >
                      {(pl) => (
                        <div class="kore-hub-detail-card">
                          <div class="kore-hub-detail-meta">
                            <span>Autor: <strong>{pl().author || "comunidade"}</strong></span>
                            <span>Versão: <strong>v{pl().version}</strong></span>
                            <span>Status: <strong>{pl().enabled ? "Ativo" : "Desativado"}</strong></span>
                          </div>
                          <Show when={pl().description}>
                            <p class="kore-hub-detail-desc">{pl().description}</p>
                          </Show>
                          <Show when={selectedPanel()?.onOpen}>
                            <div>
                              <Button
                                size="normal"
                                variant="contrast"
                                onClick={() => {
                                  setHubOpen(false)
                                  selectedPanel()?.onOpen?.()
                                }}
                              >
                                Abrir interface do plugin
                              </Button>
                            </div>
                          </Show>
                          <Show when={pl().repo}>
                            <a
                              class="kore-hub-repo-link"
                              href={pl().repo}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              {pl().repo}
                            </a>
                          </Show>
                        </div>
                      )}
                    </Show>
                  }
                >
                  <div ref={mountContainer} class="kore-hub-plugin-canvas" />
                </Show>
              </div>
            </main>
          </div>
        </div>
      </Portal>
    </Show>
  )
}
