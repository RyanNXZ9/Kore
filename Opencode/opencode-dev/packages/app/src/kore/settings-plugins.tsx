import { createMemo, createSignal, For, onMount, Show, type Component } from "solid-js"
import { Button } from "@opencode/ui/button"
import { Switch } from "@opencode/ui/switch"
import { TextInput } from "@opencode/ui/text-input"
import { SettingsList } from "@/settings/list"
import { SettingsRow } from "@/settings/row"
import {
  ensureKoreDaemon,
  koreApi,
  type KorePluginCatalog,
  type KorePluginItem,
} from "./api"
import "@/settings/settings.css"
import "./settings-kore.css"

const KORE_STORE_URL = "https://kore-plugins.vercel.app"

const PLUGIN_CATEGORIES = [
  { id: "all", label: "Todos" },
  { id: "appearance", label: "Interface" },
  { id: "productivity", label: "Produtividade" },
  { id: "audio", label: "Áudio" },
  { id: "network", label: "Rede" },
  { id: "installed", label: "Instalados" },
] as const

export const SettingsPlugins: Component = () => {
  const [daemonOnline, setDaemonOnline] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const [notice, setNotice] = createSignal("")
  const [plugins, setPlugins] = createSignal<KorePluginItem[]>([])
  const [pluginQuery, setPluginQuery] = createSignal("")
  const [pluginCat, setPluginCat] = createSignal<string>("all")
  const [repoInput, setRepoInput] = createSignal("")

  const refreshPlugins = async (force = false) => {
    try {
      const cat = await koreApi<KorePluginCatalog>(`/api/plugins${force ? "?force=1" : ""}`)
      setPlugins(cat.plugins ?? [])
      setDaemonOnline(true)
    } catch {
      setDaemonOnline(false)
    }
  }

  const startDaemon = async () => {
    setBusy(true)
    setNotice("Conectando ao serviço local Kore…")
    try {
      const res = await ensureKoreDaemon()
      if (res.ok) {
        setNotice("Serviço Kore conectado.")
        await refreshPlugins(true)
      } else {
        setNotice(res.error || "Não foi possível iniciar o serviço Kore.")
      }
    } finally {
      setBusy(false)
    }
  }

  onMount(() => {
    void (async () => {
      await refreshPlugins(false)
      if (!daemonOnline()) {
        const auto = await ensureKoreDaemon()
        if (auto.ok) await refreshPlugins(true)
      }
    })()
  })

  const installPluginRepo = async (repo: string, branch = "main", meta?: KorePluginItem) => {
    if (!repo.trim()) {
      setNotice("Cole a URL do repositório GitHub.")
      return
    }
    setBusy(true)
    setNotice("Baixando e validando plugin…")
    try {
      await koreApi("/api/plugins/install", {
        method: "POST",
        body: { repo: repo.trim(), branch, meta },
      })
      setRepoInput("")
      setNotice("Plugin instalado. Recarregue a janela para ativar scripts novos.")
      await refreshPlugins(true)
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const togglePlugin = async (id: string, enabled: boolean) => {
    try {
      await koreApi("/api/plugins/toggle", { method: "POST", body: { id, enabled } })
      await refreshPlugins(false)
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }

  const uninstallPlugin = async (id: string) => {
    try {
      await koreApi("/api/plugins/uninstall", { method: "POST", body: { id } })
      setNotice(`Plugin ${id} removido.`)
      await refreshPlugins(true)
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }

  const filteredPlugins = createMemo(() => {
    const q = pluginQuery().trim().toLowerCase()
    const cat = pluginCat()
    return plugins().filter((p) => {
      if (cat === "installed" && !p.installed) return false
      if (cat !== "all" && cat !== "installed" && (p.category || "").toLowerCase() !== cat) return false
      if (q && !`${p.name} ${p.description || ""} ${p.author || ""} ${p.id}`.toLowerCase().includes(q)) return false
      return true
    })
  })

  const installedCount = createMemo(() => plugins().filter((p) => p.installed).length)
  const enabledCount = createMemo(() => plugins().filter((p) => p.installed && p.enabled).length)

  return (
    <>
      <div class="settings-tab-header">
        <div class="settings-tab-header-row">
          <div class="flex flex-col gap-1">
            <h2 class="settings-tab-title">Plugins</h2>
            <span class="text-11-regular text-v2-text-text-muted">
              Loja e gerenciador da comunidade em kore-plugins.vercel.app · {installedCount()} instalado(s) · {enabledCount()} ativo(s).
            </span>
          </div>
          <div class="kore-inline-actions">
            <Button
              size="normal"
              variant="outline"
              onClick={() => window.open(KORE_STORE_URL, "_blank", "noopener,noreferrer")}
            >
              Abrir site
            </Button>
            <Button
              size="normal"
              variant="outline"
              disabled={!daemonOnline() || busy()}
              onClick={() => void refreshPlugins(true)}
            >
              Recarregar
            </Button>
          </div>
        </div>
      </div>

      <div class="settings-tab-body">
        <Show when={notice()}>
          <div class="kore-status-banner">
            <span>{notice()}</span>
            <Button size="small" variant="ghost" onClick={() => setNotice("")}>
              Fechar
            </Button>
          </div>
        </Show>

        <Show when={!daemonOnline()}>
          <div class="kore-status-banner">
            <span>
              Serviço local Kore (127.0.0.1:41990) offline. Conecte o serviço para navegar no catálogo e instalar plugins.
            </span>
            <Button size="small" variant="outline" disabled={busy()} onClick={() => void startDaemon()}>
              Conectar serviço
            </Button>
          </div>
        </Show>

        <div class="settings-section">
          <h3 class="settings-section-title">Instalar via repositório</h3>
          <SettingsList>
            <SettingsRow
              title="URL do repositório GitHub"
              description="Baixa kore.json + index.js + style.css validando permissões (ui.inject, ui.network, storage.read)."
            >
              <div class="kore-inline-actions">
                <div class="w-[240px]">
                  <TextInput
                    type="text"
                    appearance="base"
                    value={repoInput()}
                    onInput={(e) => setRepoInput(e.currentTarget.value)}
                    placeholder="https://github.com/autor/plugin"
                  />
                </div>
                <Button
                  size="normal"
                  disabled={!daemonOnline() || busy()}
                  onClick={() => void installPluginRepo(repoInput())}
                >
                  Instalar
                </Button>
              </div>
            </SettingsRow>
          </SettingsList>
        </div>

        <div class="settings-section">
          <h3 class="settings-section-title">Catálogo da Comunidade</h3>
          <div class="kore-inline-actions" style={{ "margin-bottom": "10px", "justify-content": "space-between" }}>
            <div class="kore-mode-pills">
              <For each={PLUGIN_CATEGORIES}>
                {(c) => (
                  <button
                    type="button"
                    class="kore-pill"
                    data-active={pluginCat() === c.id}
                    onClick={() => setPluginCat(c.id)}
                  >
                    {c.label}
                  </button>
                )}
              </For>
            </div>
            <div class="w-[200px]">
              <TextInput
                type="text"
                appearance="base"
                value={pluginQuery()}
                onInput={(e) => setPluginQuery(e.currentTarget.value)}
                placeholder="Filtrar plugins…"
              />
            </div>
          </div>

          <div class="kore-plugin-list">
            <For
              each={filteredPlugins()}
              fallback={
                <div class="kore-plugin-card">
                  <span class="kore-stat-sub">
                    {daemonOnline()
                      ? "Nenhum plugin encontrado no catálogo para o filtro atual."
                      : "Conecte o serviço Kore para carregar os plugins de kore-plugins.vercel.app."}
                  </span>
                </div>
              }
            >
              {(p) => (
                <div class="kore-plugin-card">
                  <div class="kore-plugin-head">
                    <strong>{p.name}</strong>
                    <span class="kore-plugin-tag">
                      {p.category || "appearance"} · v{p.version}
                    </span>
                  </div>
                  <span class="kore-stat-sub">
                    {p.description || "Sem descrição."} — {p.author || "comunidade"}
                  </span>
                  <div class="kore-inline-actions">
                    <Show
                      when={p.installed}
                      fallback={
                        <Button
                          size="small"
                          disabled={!daemonOnline() || busy()}
                          onClick={() => void installPluginRepo(p.repo || "", p.branch || "main", p)}
                        >
                          Instalar
                        </Button>
                      }
                    >
                      <Switch
                        checked={Boolean(p.enabled)}
                        onChange={(checked) => void togglePlugin(p.id, checked)}
                      />
                      <Button size="small" variant="outline" onClick={() => void uninstallPlugin(p.id)}>
                        Remover
                      </Button>
                    </Show>
                  </div>
                </div>
              )}
            </For>
          </div>
        </div>
      </div>
    </>
  )
}
