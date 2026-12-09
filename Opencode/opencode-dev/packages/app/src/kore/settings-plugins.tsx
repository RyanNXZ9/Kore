import { createMemo, createSignal, For, onMount, Show, type Component } from "solid-js"
import { Button } from "@opencode/ui/button"
import { Switch } from "@opencode/ui/switch"
import { TextInput } from "@opencode/ui/text-input"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { SettingsList } from "@/settings/list"
import { SettingsRow } from "@/settings/row"
import {
  ensureKoreDaemon,
  koreApi,
  type KorePluginCatalog,
  type KorePluginItem,
} from "./api"
import { notifyKorePluginsChanged, openKorePluginsHub } from "./plugin-host"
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

function ConfirmCommunityPlugin(props: { repo: string; branch: string; name?: string; onConfirm: () => void }) {
  const dialog = useDialog()
  const canOpenRepo = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/?$/.test(props.repo)
  const confirm = () => {
    if (dialog.closing) return

    dialog.close()
    props.onConfirm()
  }

  return (
    <Dialog fit>
      <DialogHeader hideClose>
        <DialogTitleGroup
          title="Verifique o plugin antes de instalar"
          description={props.name || "Plugin da comunidade"}
        />
      </DialogHeader>
      <DialogBody class="px-4">
        <div class="flex flex-col gap-3 text-12-regular text-v2-text-text-muted">
          <p>
            Qualquer pessoa pode publicar plugins no catálogo da Kore. Eles são criados por seus respectivos
            autores para personalizar a interface, adicionar funções e ampliar a ferramenta.
          </p>
          <p>
            Ryan, criador da Kore, não tem participação nos plugins de terceiros. Estar no catálogo não significa
            que ele desenvolveu, revisou ou aprovou o plugin.
          </p>
          <p>
            Antes de continuar, confira o repositório, o autor, o código e as permissões solicitadas no kore.json.
            Instale somente depois de verificar e confiar no conteúdo.
          </p>
          <div class="flex flex-col gap-1 break-all">
            <span>Repositório: {props.repo}</span>
            <span>Branch: {props.branch}</span>
            <Show when={canOpenRepo}>
              <a class="underline" href={props.repo} target="_blank" rel="noopener noreferrer">
                Abrir repositório para verificar
              </a>
            </Show>
          </div>
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" autofocus disabled={dialog.closing} onClick={() => dialog.close()}>
          Cancelar
        </Button>
        <Button variant="contrast" disabled={dialog.closing} onClick={confirm}>
          Verifiquei, instalar
        </Button>
      </DialogFooter>
    </Dialog>
  )
}

export const SettingsPlugins: Component = () => {
  const dialog = useDialog()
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

  const installPluginRepo = (repo: string, branch = "main", meta?: KorePluginItem) => {
    if (busy() || dialog.active) return

    if (!repo.trim()) {
      setNotice("Cole a URL do repositório GitHub.")
      return
    }

    const source = repo.trim()
    void dialog.push(() => (
      <ConfirmCommunityPlugin
        repo={source}
        branch={branch}
        name={meta?.name}
        onConfirm={() => void performInstall(source, branch, meta)}
      />
    ))
  }

  const performInstall = async (repo: string, branch: string, meta?: KorePluginItem) => {
    if (busy()) return

    setBusy(true)
    setNotice("Baixando e validando plugin…")
    try {
      await koreApi("/api/plugins/install", {
        method: "POST",
        body: { repo: repo.trim(), branch, meta },
      })
      setRepoInput("")
      setNotice("Plugin instalado e ativado! Abra \"Seus Plugins\" na tela inicial para usar.")
      await refreshPlugins(true)
      notifyKorePluginsChanged()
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
      notifyKorePluginsChanged()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }

  const uninstallPlugin = async (id: string) => {
    try {
      await koreApi("/api/plugins/uninstall", { method: "POST", body: { id } })
      setNotice(`Plugin ${id} removido.`)
      await refreshPlugins(true)
      notifyKorePluginsChanged()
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
              variant="contrast"
              onClick={() => openKorePluginsHub()}
            >
              Seus Plugins
            </Button>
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
        <div class="kore-status-banner">
          <span>
            Plugins são publicados livremente pela comunidade para personalizar a Kore e adicionar funções.
            Verifique o autor, o código e as permissões antes de instalar. A presença no catálogo não significa
            participação ou aprovação de Ryan, criador da Kore.
          </span>
        </div>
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
