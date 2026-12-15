import badgeSheet from "./insignias/kore-badges.svg?url"
import mascot from "./guide.png"
import { For, createEffect, createSignal, onCleanup, onMount, Show } from "solid-js"
import { Portal } from "solid-js/web"
import { getKoreBridge, type SidebarBadge } from "./api"
import { launchDevSuite } from "./dev-suite"
import { launchCreateStudio } from "./create-studio"
import "./kore-sidebar.css"
import "./shell-polish.css"
import { sections } from "./library"

function badgeIcon(badge: SidebarBadge) {
  const key = badge.metric === "tokens" ? "level-" + badge.level : badge.id
  return badgeSheet + "#" + encodeURIComponent(key)
}

const STORAGE_KEY = "kore.left-sidebar.open"
const [railOpen, setRailOpen] = createSignal(
  typeof localStorage !== "undefined" ? localStorage.getItem(STORAGE_KEY) !== "0" : true,
)

export function toggleKoreSidebar(next?: boolean) {
  const val = typeof next === "boolean" ? next : !railOpen()
  setRailOpen(val)
  try {
    localStorage.setItem(STORAGE_KEY, val ? "1" : "0")
  } catch {
    // Ignore storage errors
  }
}

export function KoreSidebarToggle() {
  return (
    <button
      type="button"
      class="ksb-toggle-top"
      title={railOpen() ? "Recolher menu lateral" : "Abrir menu lateral do Kore"}
      aria-label="Alternar menu lateral"
      aria-expanded={railOpen()}
      onClick={() => toggleKoreSidebar()}
    >
      <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6">
        <rect x="2.5" y="3.5" width="15" height="13" rx="2.5" />
        <path d="M7.5 3.5v13" />
      </svg>
    </button>
  )
}

export interface KoreSidebarProps {
  active: () => "home" | "workspace" | "dot" | "automations" | "flows"
  sessionCount: () => number
  onHome: () => void
  onWorkspace: () => void
  onDot: () => void
  onGraph: () => void
  onFlows: () => void
  onAutomations: () => void
  onSearch: () => void
  onSettings: () => void
}

export function KoreSidebar(props: KoreSidebarProps) {
  const [userName, setUserName] = createSignal("Kore")
  const [avatarUrl, setAvatarUrl] = createSignal("")
  const [online, setOnline] = createSignal(false)
  const [badges, setBadges] = createSignal<SidebarBadge[]>([])
  const [dotName, setDotName] = createSignal("Dot")

  createEffect(() => {
    const root = document.documentElement
    if (railOpen()) root.dataset.ksbOpen = "1"
    else delete root.dataset.ksbOpen
  })

  onMount(() => {
    const bridge = getKoreBridge()
    void bridge
      ?.dotProfile?.()
      .then((p) => {
        if (p?.name) setDotName(p.name)
      })
      .catch(() => {})

    let revision = 0
    const refresh = async () => {
      const ticket = ++revision
      const status = await bridge?.siteProfileStatus?.().catch(() => undefined)
      if (ticket !== revision) return
      const data = status?.data
      const profile = data?.profile
      setOnline(!!status?.authenticated)
      setUserName(profile?.name?.trim() || profile?.username || "Kore")
      const avatar = profile?.avatar || ""
      setAvatarUrl(
        avatar.startsWith("https://")
          ? avatar
          : avatar.startsWith("/api/media/")
            ? "https://kore-plugins.vercel.app" + avatar
            : "",
      )
      const catalog = data?.badges?.catalog ?? []
      const selected = [...new Set([...(data?.badgeShowcase||[]),...catalog.filter(b=>b.earned).reverse().map(b=>b.id)])]
      setBadges(
        selected
          .flatMap((id) => {
            const badge = catalog.find((b) => b.id === id && b.earned)
            return badge ? [badge] : []
          })
          .slice(0, 6),
      )
    }
    void refresh()
    let timer: ReturnType<typeof setTimeout>
    const refocus = () => {
      clearTimeout(timer)
      timer = setTimeout(refresh, 800)
    }
    const poll=setInterval(()=>{if(!document.hidden&&railOpen())refocus()},90000)
    window.addEventListener("kore:site-profile",refocus)
    window.addEventListener("focus", refocus)
    onCleanup(() => {
      revision++
      clearTimeout(timer)
      clearInterval(poll)
      window.removeEventListener("kore:site-profile",refocus)
      window.removeEventListener("focus", refocus)
      delete document.documentElement.dataset.ksbOpen
    })
  })

  const todayLabel = new Date().toLocaleDateString("pt-BR", {
    day: "numeric",
    month: "short",
    year: "numeric",
  })

  return (
    <>
      <Portal>
        <aside class="ksb-rail" inert={!railOpen()} aria-hidden={!railOpen()} aria-label="Navegação do Kore">
          <div class="ksb-brand">
            <img class="ksb-logo" src={mascot} alt="" />
            <span class="ksb-brand-name">Kore</span>
            <button
              type="button"
              class="ksb-collapse"
              title="Recolher barra lateral"
              aria-label="Recolher barra lateral"
              onClick={() => toggleKoreSidebar(false)}
            >
              <svg width="13" height="13" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8">
                <path d="M12.5 5 7.5 10l5 5" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            </button>
          </div>

          <div class="ksb-profile">
            <div class="ksb-avatar-wrap">
              <Show when={avatarUrl()} fallback={<div class="ksb-avatar">{userName().slice(0, 1).toUpperCase()}</div>}>
                <img class="ksb-avatar" src={avatarUrl()} alt="" onError={() => setAvatarUrl("")} />
              </Show>
              <Show when={online()}>
                <span class="ksb-online" title="Conectado" />
              </Show>
            </div>
            <div class="ksb-welcome">
              <small>Boas-vindas,</small>
              <strong>{userName()}</strong>
            </div>
          </div>

          <Show when={badges().length}>
            <div class="ksb-badges" role="group" aria-label="Insígnias em destaque">
              <For each={badges()}>{(badge) => <img src={badgeIcon(badge)} alt={badge.name} title={badge.name} />}</For>
            </div>
          </Show>
          <div class="ksb-meta">Último acesso · {todayLabel}</div>

          <div class="ksb-scroll">
            <div class="ksb-group">Visão geral</div>

            <button
              type="button"
              class="ksb-item"
              classList={{ active: props.active() === "home" }}
              onClick={props.onHome}
            >
              <span class="ksb-ico">
                <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6">
                  <rect x="3" y="3" width="6" height="6" rx="1.2" />
                  <rect x="11" y="3" width="6" height="6" rx="1.2" />
                  <rect x="3" y="11" width="6" height="6" rx="1.2" />
                  <rect x="11" y="11" width="6" height="6" rx="1.2" />
                </svg>
              </span>
              <span class="ksb-label">Início</span>
              <Show when={props.active() === "home"}>
                <span class="ksb-active-bar" />
              </Show>
            </button>

            <button
              type="button"
              class="ksb-item"
              classList={{ active: props.active() === "workspace" }}
              onClick={props.onWorkspace}
            >
              <span class="ksb-ico">
                <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6">
                  <path d="m3 5 5 5-5 5M10.5 15h6" stroke-linecap="round" stroke-linejoin="round" />
                </svg>
              </span>
              <span class="ksb-label">Área de trabalho</span>
              <Show when={props.sessionCount() > 0}>
                <span class="ksb-pill">{props.sessionCount()}</span>
              </Show>
              <Show when={props.active() === "workspace"}>
                <span class="ksb-active-bar" />
              </Show>
            </button>

            <button
              type="button"
              class="ksb-item"
              classList={{ active: props.active() === "dot" }}
              onClick={props.onDot}
            >
              <span class="ksb-ico">
                <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6">
                  <circle cx="10" cy="10" r="6.5" />
                  <circle cx="8" cy="9.5" r="0.9" fill="currentColor" />
                  <circle cx="12" cy="9.5" r="0.9" fill="currentColor" />
                </svg>
              </span>
              <span class="ksb-label">{dotName()}</span>
              <Show when={props.active() === "dot"}>
                <span class="ksb-active-bar" />
              </Show>
            </button>

            <button
              type="button"
              class="ksb-item"
              onClick={() => window.dispatchEvent(new CustomEvent("kore:studio", { detail: {} }))}
            >
              <span class="ksb-ico">
                <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5">
                  <rect x="2.5" y="7" width="5.5" height="5.5" rx="1.6" />
                  <rect x="12" y="2.5" width="5.5" height="5.5" rx="1.6" />
                  <rect x="12" y="12" width="5.5" height="5.5" rx="1.6" />
                  <path d="M8 10h2V5h2m-2 5v5h2" />
                </svg>
              </span>
              <span class="ksb-label">Kore Agents</span>
            </button>

            <button type="button" class="ksb-item" onClick={props.onGraph}>
              <span class="ksb-ico">
                <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5">
                  <path
                    stroke-linejoin="round"
                    stroke-linecap="round"
                    d="M10 5a3 3 0 0 0-6 0v1a3 3 0 0 0-1 5 3 3 0 0 0 2 5 2.6 2.6 0 0 0 5-1V5a3 3 0 0 1 6 0v1a3 3 0 0 1 1 5 3 3 0 0 1-2 5 2.6 2.6 0 0 1-5-1M4 6q2 0 2 2m10-2q-2 0-2 2M6 13q0-2 2-2m6 2q0-2-2-2"
                  />
                </svg>
              </span>
              <span class="ksb-label">Cérebro</span>
            </button>

            <button
              type="button"
              class="ksb-item"
              classList={{ active: props.active() === "flows" }}
              onClick={props.onFlows}
            >
              <span class="ksb-ico">
                <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5">
                  <circle cx="4" cy="10" r="2" />
                  <circle cx="10" cy="10" r="2" />
                  <circle cx="16" cy="5.5" r="2" />
                  <circle cx="16" cy="14.5" r="2" />
                  <path d="M6 10h2m4 0c1.5 0 1-4.5 2-4.5m-2 4.5c1.5 0 1 4.5 2 4.5" />
                </svg>
              </span>
              <span class="ksb-label">Fluxos</span>
            </button>

            <div class="ksb-sep" />
            <div class="ksb-group">Ferramentas</div>

            <button type="button" class="ksb-item" onClick={() => launchDevSuite()}>
              <span class="ksb-ico">
                <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6">
                  <path
                    d="M6.5 6 2.5 10l4 4M13.5 6 17.5 10l-4 4M11.2 4.5 8.8 15.5"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                </svg>
              </span>
              <span class="ksb-label">Kore Dev</span>
            </button>

            <button type="button" class="ksb-item" onClick={() => launchCreateStudio()}>
              <span class="ksb-ico">
                <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6">
                  <path
                    d="m10 2.5 1.8 4.7 4.7 1.8-4.7 1.8L10 15.5l-1.8-4.7L3.5 9l4.7-1.8L10 2.5Z"
                    stroke-linejoin="round"
                  />
                </svg>
              </span>
              <span class="ksb-label">Kore Studio</span>
              <span class="ksb-pill">Novo</span>
            </button>

            <button
              type="button"
              class="ksb-item"
              onClick={() => window.dispatchEvent(new Event("kore:workspace-open"))}
            >
              <span class="ksb-ico">
                <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6">
                  <path d="M4 6h12M4 10h12M4 14h12" stroke-linecap="round" />
                  <circle cx="7" cy="6" r="1.5" fill="currentColor" />
                  <circle cx="13" cy="10" r="1.5" fill="currentColor" />
                  <circle cx="9" cy="14" r="1.5" fill="currentColor" />
                </svg>
              </span>
              <span class="ksb-label">Conectores &amp; MCP</span>
            </button>

            <button
              type="button"
              class="ksb-item"
              classList={{ active: props.active() === "automations" }}
              onClick={props.onAutomations}
            >
              <span class="ksb-ico">
                <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6">
                  <circle cx="10" cy="10" r="6.5" />
                  <path d="M10 6.5v3.8l2.5 1.6" stroke-linecap="round" />
                </svg>
              </span>
              <span class="ksb-label">Automações</span>
            </button>
            <details class="ksb-more">
              <summary class="ksb-item"><span class="ksb-ico">＋</span>Biblioteca e recursos</summary>
              <For each={[...sections,"Cloud Workspace","Histórico"]}>{label=>
                <button class="ksb-item" onClick={()=>window.dispatchEvent(new CustomEvent("kore:spotlight",{detail:label}))}>{label==="Histórico"?"Área de transferência":label}</button>
              }</For>
            </details>
          </div>

          <div class="ksb-foot">
            <button type="button" class="ksb-item" onClick={() => window.dispatchEvent(new Event("kore:spotlight"))}>
              <span class="ksb-ico">
                <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6">
                  <circle cx="9" cy="9" r="5.5" />
                  <path d="m13.5 13.5 3.5 3.5" stroke-linecap="round" />
                </svg>
              </span>
              <span class="ksb-label">Pesquisar</span>
              <span class="ksb-pill">Alt+Espaço</span>
            </button>

            <button type="button" class="ksb-item" onClick={props.onSettings}>
              <span class="ksb-ico">
                <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6">
                  <circle cx="10" cy="10" r="2.6" />
                  <path
                    d="M10 3v2M10 15v2M3 10h2M15 10h2M5 5l1.5 1.5M13.5 13.5 15 15M15 5l-1.5 1.5M6.5 13.5 5 15"
                    stroke-linecap="round"
                  />
                </svg>
              </span>
              <span class="ksb-label">Configurações</span>
            </button>
          </div>
        </aside>
      </Portal>
    </>
  )
}
