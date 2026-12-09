import { createMemo, createSignal, For, onMount, Show, type Component } from "solid-js"
import { Button } from "@opencode/ui/button"
import { TextInput } from "@opencode/ui/text-input"
import { getKoreBridge } from "./api"
import "@/settings/settings.css"
import "./settings-kore.css"

interface SkillItem {
  id: string
  name: string
  description: string
  repo: string
  category: string
  installed: boolean
  installedPath: string
  bundled: boolean
}

type SkillFilter = "all" | "installed" | "available"

const PAGE_STEP = 60

export const SettingsSkills: Component = () => {
  const [skills, setSkills] = createSignal<SkillItem[]>([])
  const [targetDir, setTargetDir] = createSignal("")
  const [filter, setFilter] = createSignal<SkillFilter>("all")
  const [query, setQuery] = createSignal("")
  const [busyName, setBusyName] = createSignal("")
  const [notice, setNotice] = createSignal("")
  const [visibleLimit, setVisibleLimit] = createSignal(PAGE_STEP)
  const [loading, setLoading] = createSignal(true)

  const loadSkills = async () => {
    const bridge = getKoreBridge()
    if (!bridge?.skillsList) {
      setLoading(false)
      setNotice("Gerenciador nativo de skills disponível apenas no aplicativo desktop.")
      return
    }
    setLoading(true)
    try {
      const res = await bridge.skillsList()
      if (res.ok) {
        setSkills(res.skills ?? [])
        setTargetDir(res.targetDir || "")
      } else if (res.error) {
        setNotice(res.error)
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  onMount(() => {
    void loadSkills()
  })

  const installSkill = async (name: string) => {
    const bridge = getKoreBridge()
    if (!bridge?.skillsInstall) return
    setBusyName(name)
    try {
      const res = await bridge.skillsInstall(name)
      if (res.ok) {
        setNotice(`Skill "${name}" instalada com sucesso.`)
        await loadSkills()
      } else {
        setNotice(res.error || `Falha ao instalar "${name}".`)
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyName("")
    }
  }

  const uninstallSkill = async (name: string) => {
    const bridge = getKoreBridge()
    if (!bridge?.skillsUninstall) return
    setBusyName(name)
    try {
      const res = await bridge.skillsUninstall(name)
      if (res.ok) {
        setNotice(`Skill "${name}" removida.`)
        await loadSkills()
      } else {
        setNotice(res.error || `Falha ao remover "${name}".`)
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyName("")
    }
  }

  const installedCount = createMemo(() => skills().filter((s) => s.installed).length)
  const availableCount = createMemo(() => skills().filter((s) => !s.installed).length)

  const filtered = createMemo(() => {
    const q = query().trim().toLowerCase()
    const f = filter()
    return skills().filter((s) => {
      if (f === "installed" && !s.installed) return false
      if (f === "available" && s.installed) return false
      if (q && !`${s.name} ${s.description} ${s.repo}`.toLowerCase().includes(q)) return false
      return true
    })
  })

  const shown = createMemo(() => filtered().slice(0, visibleLimit()))

  return (
    <>
      <div class="settings-tab-header">
        <div class="settings-tab-header-row">
          <div class="flex flex-col gap-1">
            <h2 class="settings-tab-title">Skills</h2>
            <span class="text-11-regular text-v2-text-text-muted">
              {installedCount()} instalada(s) · {availableCount()} disponível(is) offline no catálogo Kore
              {targetDir() ? ` · ${targetDir()}` : ""}
            </span>
          </div>
          <div class="kore-inline-actions">
            <Button size="normal" variant="outline" disabled={loading()} onClick={() => void loadSkills()}>
              Atualizar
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

        <div class="settings-section">
          <div class="kore-inline-actions" style={{ "margin-bottom": "12px", "justify-content": "space-between" }}>
            <div class="kore-mode-pills">
              <button
                type="button"
                class="kore-pill"
                data-active={filter() === "all"}
                onClick={() => {
                  setFilter("all")
                  setVisibleLimit(PAGE_STEP)
                }}
              >
                Todas ({skills().length})
              </button>
              <button
                type="button"
                class="kore-pill"
                data-active={filter() === "installed"}
                onClick={() => {
                  setFilter("installed")
                  setVisibleLimit(PAGE_STEP)
                }}
              >
                Instaladas ({installedCount()})
              </button>
              <button
                type="button"
                class="kore-pill"
                data-active={filter() === "available"}
                onClick={() => {
                  setFilter("available")
                  setVisibleLimit(PAGE_STEP)
                }}
              >
                Disponíveis ({availableCount()})
              </button>
            </div>
            <div class="w-[220px]">
              <TextInput
                type="text"
                appearance="base"
                value={query()}
                onInput={(e) => {
                  setQuery(e.currentTarget.value)
                  setVisibleLimit(PAGE_STEP)
                }}
                placeholder="Buscar skills…"
              />
            </div>
          </div>

          <div class="kore-plugin-list">
            <For
              each={shown()}
              fallback={
                <div class="kore-plugin-card">
                  <span class="kore-stat-sub">
                    {loading() ? "Carregando catálogo de skills…" : "Nenhuma skill encontrada para o filtro atual."}
                  </span>
                </div>
              }
            >
              {(skill) => (
                <div class="kore-plugin-card">
                  <div class="kore-plugin-head">
                    <strong>{skill.name}</strong>
                    <span class="kore-plugin-tag">
                      {skill.installed ? "Instalada" : skill.bundled ? "Offline" : skill.category}
                    </span>
                  </div>
                  <span class="kore-stat-sub">
                    {skill.description || "Sem descrição."}
                  </span>
                  <div class="kore-inline-actions" style={{ "justify-content": "space-between" }}>
                    <span class="kore-stat-label">{skill.repo || "local"}</span>
                    <Show
                      when={skill.installed}
                      fallback={
                        <Button
                          size="small"
                          disabled={busyName() !== "" || !skill.bundled}
                          onClick={() => void installSkill(skill.name)}
                        >
                          {busyName() === skill.name ? "Instalando…" : "Instalar"}
                        </Button>
                      }
                    >
                      <Button
                        size="small"
                        variant="outline"
                        disabled={busyName() !== ""}
                        onClick={() => void uninstallSkill(skill.name)}
                      >
                        {busyName() === skill.name ? "Removendo…" : "Remover"}
                      </Button>
                    </Show>
                  </div>
                </div>
              )}
            </For>
          </div>

          <Show when={filtered().length > shown().length}>
            <div style={{ "margin-top": "14px", display: "flex", "justify-content": "center" }}>
              <Button
                size="normal"
                variant="outline"
                onClick={() => setVisibleLimit((prev) => prev + PAGE_STEP)}
              >
                Mostrar mais ({filtered().length - shown().length} restantes)
              </Button>
            </div>
          </Show>
        </div>
      </div>
    </>
  )
}
