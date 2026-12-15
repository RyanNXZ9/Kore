import { usePlugin } from "@opencode/plugin/gui"
import { Button } from "@opencode/ui/button"
import { Switch } from "@opencode/ui/switch"
import badgeSheet from "../../../app/src/kore/insignias/kore-badges.svg?url"
import { onCleanup, createMemo, createSignal, For, onMount, Show } from "solid-js"
import definition, { PROFILE } from "./index"
import "./profile.css"

interface DiscordUser {
  id: string
  username: string
  globalName: string
  discriminator: string
  avatarUrl: string
}

interface DiscordSnapshot {
  connected: boolean
  presenceEnabled: boolean
  details: string
  state: string
  user: DiscordUser | null
  error?: string
}

interface KoreSiteBadge {
  id: string
  name: string
  metric: string
  threshold: number
  level?: number
  unlock?: string
  description: string
  tone: string
  earned: boolean
  progress: number
}

interface KoreSitePlugin {
  id: string
  name: string
  description: string
  category: string
  repo: string
  likes: number
}

interface KoreSiteProfilePayload {
  profile: {
    id: string
    username: string
    name: string
    avatar: string
    joinedAt?: string
    banner?: string | null
    nameColor?: string | null
    owner?: boolean
  }
  plugins: KoreSitePlugin[]
  pluginCount: number
  likesReceived: number
  followerCount: number
  usage?: {
    total: number
    syncedAt?: string | null
    source?: string
  }
  badges?: {
    owner?: boolean
    catalog: KoreSiteBadge[]
    tokenBadge?: KoreSiteBadge | null
    nextTokenBadge?: KoreSiteBadge | null
  }
}

interface KoreSiteProfileSnapshot {
  loggedIn: boolean
  authenticated: boolean
  profileId: string | null
  profileUrl: string | null
  data: KoreSiteProfilePayload | null
  cancelled?: boolean
  error?: string
}

interface KoreProfileBridge {
  discordConnect?: (opts?: { presence?: boolean; details?: string; state?: string }) => Promise<DiscordSnapshot>
  discordStatus?: () => Promise<DiscordSnapshot>
  discordPresence?: (opts: { enabled: boolean; details?: string; state?: string }) => Promise<DiscordSnapshot>
  discordDisconnect?: () => Promise<DiscordSnapshot>
  siteProfileStatus?: () => Promise<KoreSiteProfileSnapshot>
  siteProfileLogin?: (force?:boolean) => Promise<KoreSiteProfileSnapshot>
  siteProfileLink?: (input: string) => Promise<KoreSiteProfileSnapshot>
  siteProfileLogout?: () => Promise<KoreSiteProfileSnapshot>
  siteProfileOpen?: (profileId?: string) => Promise<{ ok: boolean; url: string }>
}

const CATEGORY_LABELS: Record<string, string> = {
  utilities: "Utilidades",
  appearance: "Interface",
  integrations: "Integrações",
  other: "Outros",
}

function getProfileBridge(): KoreProfileBridge | undefined {
  if (typeof window === "undefined") return undefined
  const w = window as unknown as {
    koreNative?: KoreProfileBridge
    electron?: { kore?: KoreProfileBridge }
  }
  return w.koreNative ?? w.electron?.kore
}

function formatDatePt(iso?: string | null): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  return d.toLocaleString("pt-BR")
}

export default function Page() {
  const ctx = usePlugin<typeof definition>()
  const identity = ctx.stores.identity
  const [status, setStatus] = createSignal<"copied" | "failed">()

  const [site, setSite] = createSignal<KoreSiteProfileSnapshot>({
    loggedIn: false,
    authenticated: false,
    profileId: null,
    profileUrl: null,
    data: null,
  })
  const [siteBusy, setSiteBusy] = createSignal(false)
  const [siteNote, setSiteNote] = createSignal("")
  const [linkInput, setLinkInput] = createSignal("")
  const [showLinkBox, setShowLinkBox] = createSignal(false)
  const [showAllBadges, setShowAllBadges] = createSignal(false)

  const [discord, setDiscord] = createSignal<DiscordSnapshot>({
    connected: false,
    presenceEnabled: Boolean(identity.value.discordPresence),
    details: identity.value.discordDetails || "Codando no Kore",
    state: "Kore",
    user: null,
  })
  const [busy, setBusy] = createSignal(false)
  const [discordNote, setDiscordNote] = createSignal("")

  const siteProfile = () => site().data?.profile ?? null

  const shownName = () =>
    siteProfile()?.name ||
    (discord().connected && discord().user?.globalName ? discord().user!.globalName : "") ||
    identity.value.displayName?.trim() ||
    PROFILE.name

  const initials = () =>
    shownName()
      .split(/\s+/)
      .map((word) => word[0] || "")
      .join("")
      .slice(0, 2)
      .toUpperCase() || "K"

  const earnedBadges = createMemo(() => (site().data?.badges?.catalog ?? []).filter((b) => b.earned))
  const visibleBadges = createMemo(() => {
    const all = site().data?.badges?.catalog ?? []
    if (showAllBadges()) return all
    const earned = all.filter((b) => b.earned)
    return earned.length > 0 ? earned : all.slice(0, 6)
  })

  const nextBadgePct = createMemo(() => {
    const next = site().data?.badges?.nextTokenBadge
    if (!next || next.threshold <= 0) return 100
    return Math.min(100, Math.max(0, Math.round((next.progress / next.threshold) * 100)))
  })

  const broadcastSiteProfile = (snap: KoreSiteProfileSnapshot) => {
    if (typeof window === "undefined") return
    const p = snap.data?.profile ?? null
    window.dispatchEvent(
      new CustomEvent("kore:site-profile", {
        detail: p ? { id: p.id, name: p.name, username: p.username, avatar: p.avatar } : null,
      }),
    )
  }

  const applySiteSnapshot = (snap: KoreSiteProfileSnapshot) => {
    setSite(snap)
    broadcastSiteProfile(snap)
    if (snap.loggedIn && snap.data?.profile) {
      setSiteNote("")
      if (!identity.value.displayName || identity.value.displayName === PROFILE.name) {
        identity.set({ ...identity.value, displayName: snap.data.profile.name })
      }
    } else if (snap.error) {
      setSiteNote(snap.error)
    }
  }

  const refreshSiteProfile = async () => {
    const bridge = getProfileBridge()
    if (!bridge?.siteProfileStatus) return
    setSiteBusy(true)
    try {
      const snap = await bridge.siteProfileStatus()
      applySiteSnapshot(snap)
    } catch (err) {
      setSiteNote(err instanceof Error ? err.message : String(err))
    } finally {
      setSiteBusy(false)
    }
  }

  const loginSite = async (force=false) => {
    const bridge = getProfileBridge()
    if (!bridge?.siteProfileLogin) {
      setSiteNote("Login integrado disponível apenas no aplicativo desktop Kore.")
      return
    }
    setSiteBusy(true)
    setSiteNote("Abrindo login do site Kore…")
    try {
      let snap = await bridge.siteProfileLogin(force)
      if(snap.authenticated && bridge.siteProfileStatus) snap=await bridge.siteProfileStatus()
      if (snap.cancelled && !snap.loggedIn) {
        setSiteNote("Login cancelado.")
        return
      }
      applySiteSnapshot(snap)
    } catch (err) {
      setSiteNote(err instanceof Error ? err.message : String(err))
    } finally {
      setSiteBusy(false)
    }
  }

  const linkSiteById = async () => {
    const bridge = getProfileBridge()
    if (!bridge?.siteProfileLink) return
    const raw = linkInput().trim()
    if (!raw) {
      setSiteNote("Cole o link do perfil ou o ID.")
      return
    }
    setSiteBusy(true)
    setSiteNote("Carregando perfil…")
    try {
      const snap = await bridge.siteProfileLink(raw)
      applySiteSnapshot(snap)
      if (snap.loggedIn) {
        setLinkInput("")
        setShowLinkBox(false)
      }
    } catch (err) {
      setSiteNote(err instanceof Error ? err.message : String(err))
    } finally {
      setSiteBusy(false)
    }
  }

  const logoutSite = async () => {
    const bridge = getProfileBridge()
    if (!bridge?.siteProfileLogout) return
    setSiteBusy(true)
    try {
      const snap = await bridge.siteProfileLogout()
      applySiteSnapshot(snap)
      setSiteNote("Conta desconectada deste computador.")
    } finally {
      setSiteBusy(false)
    }
  }

  const openOnSite = async (profileId?: string) => {
    const bridge = getProfileBridge()
    if (bridge?.siteProfileOpen) {
      await bridge.siteProfileOpen(profileId)
      return
    }
    const url = profileId
      ? `https://kore-plugins.vercel.app/u/${encodeURIComponent(profileId)}`
      : "https://kore-plugins.vercel.app/"
    window.open(url, "_blank", "noopener,noreferrer")
  }

  const applyDiscordSnapshot = (snap: DiscordSnapshot) => {
    setDiscord(snap)
    if (snap.connected && snap.user) {
      setDiscordNote("")
      if (!siteProfile() && (!identity.value.displayName || identity.value.displayName === PROFILE.name)) {
        identity.set({ ...identity.value, displayName: snap.user.globalName })
      }
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("kore:discord-user", { detail: snap.user }))
      }
    } else if (snap.error) {
      setDiscordNote(snap.error)
    }
  }

  const connectDiscord = async () => {
    const bridge = getProfileBridge()
    if (!bridge?.discordConnect) {
      setDiscordNote("Ponte Discord IPC disponível apenas no aplicativo desktop.")
      return
    }
    setBusy(true)
    setDiscordNote("Procurando Discord Desktop…")
    try {
      const snap = await bridge.discordConnect({
        presence: Boolean(identity.value.discordPresence),
        details: identity.value.discordDetails || "Codando no Kore",
        state: "Kore",
      })
      applyDiscordSnapshot(snap)
    } catch (err) {
      setDiscordNote(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const disconnectDiscord = async () => {
    const bridge = getProfileBridge()
    if (!bridge?.discordDisconnect) return
    setBusy(true)
    try {
      const snap = await bridge.discordDisconnect()
      setDiscord(snap)
      identity.set({ ...identity.value, discordPresence: false })
      setDiscordNote("Desconectado do Discord Desktop.")
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("kore:discord-user", { detail: null }))
      }
    } finally {
      setBusy(false)
    }
  }

  const togglePresence = async (enabled: boolean) => {
    identity.set({ ...identity.value, discordPresence: enabled })
    const bridge = getProfileBridge()
    if (!bridge?.discordPresence) return
    setBusy(true)
    try {
      const snap = await bridge.discordPresence({
        enabled,
        details: identity.value.discordDetails || "Codando no Kore",
        state: "Kore",
      })
      applyDiscordSnapshot(snap)
    } finally {
      setBusy(false)
    }
  }

  const savePresenceDetails = async (details: string) => {
    const clean = details.trim() || "Codando no Kore"
    identity.set({ ...identity.value, discordDetails: clean })
    const bridge = getProfileBridge()
    if (discord().connected && identity.value.discordPresence && bridge?.discordPresence) {
      const snap = await bridge.discordPresence({
        enabled: true,
        details: clean,
        state: "Kore",
      })
      applyDiscordSnapshot(snap)
    }
  }

  onMount(() => {
    const bridge = getProfileBridge()
    if (bridge?.siteProfileStatus) {
      void refreshSiteProfile()
      const refresh=()=>{if(!document.hidden&&!siteBusy())void refreshSiteProfile()}
      const interval=setInterval(refresh,90000)
      window.addEventListener("focus",refresh)
      onCleanup(()=>{clearInterval(interval);window.removeEventListener("focus",refresh)})
    }
    if (bridge?.discordStatus) {
      void bridge
        .discordStatus()
        .then((snap) => {
          if (snap.connected && snap.user) applyDiscordSnapshot(snap)
        })
        .catch(() => {})
    }
  })

  async function copy() {
    try {
      await ctx.system.copy(
        JSON.stringify(
          {
            name: shownName(),
            handle: identity.value.handle,
            version: ctx.app.version,
            koreProfile: siteProfile()
              ? { id: siteProfile()!.id, username: siteProfile()!.username, url: site().profileUrl }
              : null,
            discord:
              discord().connected && discord().user
                ? {
                    username: discord().user!.username,
                    globalName: discord().user!.globalName,
                    id: discord().user!.id,
                  }
                : null,
          },
          null,
          2,
        ),
      )
      setStatus("copied")
    } catch {
      setStatus("failed")
    }
  }

  return (
    <section id="profile" class="kore-profile-page">
      {/* Perfil do Site Kore */}
      <Show
        when={site().loggedIn && site().data}
        fallback={
          <div class="kore-site-login-card">
            <div class="kore-profile-hero-compact">
              <div class="kore-profile-avatar-wrap">
                <Show
                  when={discord().connected && discord().user?.avatarUrl}
                  fallback={
                    <span aria-hidden="true" class="kore-profile-avatar-fallback">
                      {initials()}
                    </span>
                  }
                >
                  <img class="kore-profile-avatar-img" src={discord().user!.avatarUrl} alt={shownName()} />
                </Show>
                <span class="kore-profile-status-dot" data-online={discord().connected ? "true" : "false"} />
              </div>

              <div class="kore-profile-meta">
                <span class="kore-site-overline">CONTA KORE · COMUNIDADE</span>
                <h2 class="kore-profile-name">{shownName()}</h2>
                <span class="kore-profile-card-sub">
                  Entre com sua conta do site Kore para exibir seu banner, avatar, nível de tokens, badges e plugins publicados direto no programa.
                </span>
              </div>
            </div>

            <div class="kore-profile-actions">
              <Button size="normal" variant="contrast" disabled={siteBusy()} onClick={() => void loginSite()}>
                {siteBusy() ? "Conectando…" : "Entrar com Discord (Site Kore)"}
              </Button>
              <Button
                size="normal"
                variant="outline"
                disabled={siteBusy()}
                onClick={() => setShowLinkBox((v) => !v)}
              >
                {showLinkBox() ? "Ocultar link" : "Vincular por link / ID"}
              </Button>
              <Button size="normal" variant="ghost" onClick={() => void openOnSite()}>
                Abrir site
              </Button>
            </div>

            <Show when={showLinkBox()}>
              <div class="kore-site-link-row">
                <input
                  class="kore-profile-input kore-site-link-input"
                  value={linkInput()}
                  placeholder="https://kore-plugins.vercel.app/u/..."
                  onInput={(e) => setLinkInput(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void linkSiteById()
                  }}
                />
                <Button size="small" variant="contrast" disabled={siteBusy()} onClick={() => void linkSiteById()}>
                  Vincular
                </Button>
              </div>
            </Show>

            <Show when={siteNote()}>
              <span class="kore-profile-note">{siteNote()}</span>
            </Show>
          </div>
        }
      >
        {(data) => (
          <>
            {/* Capa estilo kore-plugins.vercel.app/u/<id> */}
            <div class="kore-site-cover">
              <div class="kore-site-banner">
                <Show when={data().profile.banner}>
                  <img
                    class="kore-site-banner-img"
                    src={data().profile.banner!}
                    alt={`Banner de ${data().profile.name}`}
                  />
                </Show>
                <div class="kore-site-banner-fade" />
              </div>

              <div class="kore-site-identity">
                <div class="kore-site-avatar-wrap">
                  <img
                    class="kore-site-avatar"
                    src={data().profile.avatar}
                    alt={`Avatar de ${data().profile.name}`}
                  />
                  <span class="kore-profile-status-dot" data-online={site().authenticated} />
                </div>

                <div class="kore-profile-meta">
                  <span class="kore-site-overline">PERFIL KORE</span>
                  <div class="kore-profile-name-row">
                    <h2
                      class="kore-profile-name"
                      style={{ color: data().profile.nameColor || undefined }}
                    >
                      {data().profile.name}
                    </h2>
                    <Show when={data().profile.owner}>
                      <span class="kore-owner-seal" title="Criador da Kore">
                        OWNER
                      </span>
                    </Show>
                    <Show when={site().authenticated}>
                      <span class="kore-profile-badge" data-connected="true">
                        Sessão ativa
                      </span>
                    </Show>
                  </div>
                  <span class="kore-profile-handle">@{data().profile.username}</span>
                </div>

                <div class="kore-profile-actions">
                  <Button size="small" variant="outline" disabled={siteBusy()} onClick={()=>void loginSite(true)}>Atualizar Discord</Button>
                  <Button
                    size="small"
                    variant="contrast"
                    onClick={() => void openOnSite(data().profile.id)}
                  >
                    Abrir no site
                  </Button>
                  <Button
                    size="small"
                    variant="outline"
                    disabled={siteBusy()}
                    onClick={() => void refreshSiteProfile()}
                  >
                    {siteBusy() ? "…" : "Atualizar"}
                  </Button>
                  <Button
                    size="small"
                    variant="ghost"
                    disabled={siteBusy()}
                    onClick={() => void logoutSite()}
                  >
                    Sair
                  </Button>
                </div>
              </div>

              <div class="kore-site-stats">
                <div class="kore-site-stat">
                  <strong>{data().pluginCount.toLocaleString("pt-BR")}</strong>
                  <span>Plugins publicados</span>
                </div>
                <div class="kore-site-stat">
                  <strong>{data().likesReceived.toLocaleString("pt-BR")}</strong>
                  <span>Curtidas recebidas</span>
                </div>
                <div class="kore-site-stat">
                  <strong>{data().followerCount.toLocaleString("pt-BR")}</strong>
                  <span>Seguidores</span>
                </div>
              </div>

              <Show when={siteNote()}>
                <span class="kore-profile-note" style={{ padding: "0 20px 14px" }}>
                  {siteNote()}
                </span>
              </Show>
            </div>

            {/* Seu ritmo na Kore (Tokens + Nível + Progresso) */}
            <Show when={data().usage}>
              {(usage) => (
                <div class="kore-profile-card">
                  <div class="kore-profile-card-head">
                    <div>
                      <span class="kore-site-overline">SEU RITMO NA KORE</span>
                      <div class="kore-site-token-total">
                        <strong>{usage().total.toLocaleString("pt-BR")}</strong>
                        <span>tokens</span>
                      </div>
                      <span class="kore-profile-card-sub">
                        {usage().source==="device"?"Uso deste PC · progresso local":usage().syncedAt
                          ? `Sincronizado em ${formatDatePt(usage().syncedAt)}`
                          : "Conecte o sincronizador no site para atualizar seu histórico de uso."}
                      </span>
                    </div>

                    <Show when={data().badges?.tokenBadge}>
                      {(tb) => (
                        <div class="kore-site-tier" data-tone={tb().tone}>
                          <span class="kore-site-tier-rank">
                            {tb().level ? `NÍVEL ${String(tb().level).padStart(2, "0")}` : "KORE"}
                          </span>
                          <strong>{tb().name}</strong>
                        </div>
                      )}
                    </Show>
                  </div>

                  <Show when={data().badges?.nextTokenBadge}>
                    {(next) => (
                      <div class="kore-site-progress-wrap">
                        <div class="kore-site-progress-meta">
                          <span>Próximo marco: {next().name}</span>
                          <span>
                            {next().progress.toLocaleString("pt-BR")} / {next().threshold.toLocaleString("pt-BR")} ({nextBadgePct()}%)
                          </span>
                        </div>
                        <div class="kore-site-progress-bar">
                          <div class="kore-site-progress-fill" style={{ width: `${nextBadgePct()}%` }} />
                        </div>
                      </div>
                    )}
                  </Show>
                </div>
              )}
            </Show>

            {/* Badges conquistadas */}
            <Show when={(data().badges?.catalog?.length ?? 0) > 0}>
              <div class="kore-profile-card">
                <div class="kore-profile-card-head">
                  <div>
                    <h3 class="kore-profile-card-title">
                      Conquistas ({earnedBadges().length} de {data().badges!.catalog.length})
                    </h3>
                    <span class="kore-profile-card-sub">
                      Conquistas do perfil e progresso neste dispositivo.
                    </span>
                  </div>
                  <Button
                    size="small"
                    variant="ghost"
                    onClick={() => setShowAllBadges((v) => !v)}
                  >
                    {showAllBadges() ? "Só conquistadas" : "Ver todas"}
                  </Button>
                </div>

                <div class="kore-site-badges-grid">
                  <For each={visibleBadges()}>
                    {(badge) => (
                      <div
                        class="kore-site-badge-item"
                        data-tone={badge.tone}
                        data-earned={badge.earned ? "true" : "false"}
                        title={badge.description}
                      >
                        <span class="kore-site-badge-rank">
                          <img alt="" width="32" height="32" src={badgeSheet+"#"+encodeURIComponent(badge.metric==="tokens"?"level-"+badge.level:badge.id)}/>
                        </span>
                        <div class="kore-site-badge-info">
                          <strong>{badge.name}</strong>
                          <span>{badge.description}</span>
                        </div>
                      </div>
                    )}
                  </For>
                </div>
              </div>
            </Show>

            {/* Plugins publicados */}
            <div class="kore-profile-card">
              <div class="kore-profile-card-head">
                <div>
                  <h3 class="kore-profile-card-title">Plugins de {data().profile.name}</h3>
                  <span class="kore-profile-card-sub">
                    {data().plugins.length > 0
                      ? `${data().plugins.length} publicados na biblioteca da comunidade.`
                      : "Este perfil ainda não publicou plugins."}
                  </span>
                </div>
                <Button size="small" variant="outline" onClick={() => void openOnSite(data().profile.id)}>
                  Ver perfil no site
                </Button>
              </div>

              <Show when={data().plugins.length > 0}>
                <div class="kore-site-plugins-grid">
                  <For each={data().plugins}>
                    {(pl) => (
                      <div class="kore-site-plugin-item">
                        <div class="kore-site-plugin-top">
                          <strong>{pl.name}</strong>
                          <span class="kore-profile-badge">
                            {CATEGORY_LABELS[pl.category] || pl.category}
                          </span>
                        </div>
                        <p class="kore-site-plugin-desc">{pl.description}</p>
                        <div class="kore-site-plugin-foot">
                          <span>{pl.likes} curtidas</span>
                          <a
                            class="kore-site-plugin-link"
                            href={pl.repo}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            Ver repositório
                          </a>
                        </div>
                      </div>
                    )}
                  </For>
                </div>
              </Show>
            </div>
          </>
        )}
      </Show>

      {/* Discord Desktop (Rich Presence) */}
      <div class="kore-profile-card">
        <div class="kore-profile-card-head">
          <div>
            <h3 class="kore-profile-card-title">Discord Desktop (Rich Presence)</h3>
            <span class="kore-profile-card-sub">
              {discord().connected && discord().user
                ? `Conectado como ${discord().user!.globalName} (@${discord().user!.username}) via IPC local.`
                : "Conecte ao Discord Desktop aberto para exibir seu status \"Jogando Kore\"."}
            </span>
          </div>
          <div class="kore-profile-actions">
            <Show
              when={discord().connected}
              fallback={
                <Button size="small" variant="outline" disabled={busy()} onClick={() => void connectDiscord()}>
                  {busy() ? "Conectando…" : "Conectar IPC"}
                </Button>
              }
            >
              <Button size="small" variant="outline" disabled={busy()} onClick={() => void connectDiscord()}>
                Atualizar
              </Button>
              <Button size="small" variant="ghost" disabled={busy()} onClick={() => void disconnectDiscord()}>
                Desconectar
              </Button>
            </Show>
          </div>
        </div>

        <Show when={discordNote()}>
          <span class="kore-profile-note">{discordNote()}</span>
        </Show>

        <div class="kore-profile-row">
          <div class="kore-profile-row-text">
            <span class="kore-profile-row-label">Exibir atividade no Discord</span>
            <span class="kore-profile-row-desc">Mostra seu status de sessão no perfil do Discord enquanto o Kore estiver aberto.</span>
          </div>
          <Switch
            checked={Boolean(identity.value.discordPresence)}
            disabled={busy()}
            onChange={(checked) => void togglePresence(checked)}
          />
        </div>

        <div class="kore-profile-row">
          <div class="kore-profile-row-text">
            <span class="kore-profile-row-label">Texto de atividade</span>
            <span class="kore-profile-row-desc">Linha exibida abaixo de "Jogando Kore" no Discord.</span>
          </div>
          <input
            class="kore-profile-input"
            value={identity.value.discordDetails || "Codando no Kore"}
            maxLength={120}
            onChange={(event) => void savePresenceDetails(event.currentTarget.value)}
          />
        </div>
      </div>

      {/* Identidade local */}
      <div class="kore-profile-card">
        <div class="kore-profile-card-head">
          <div>
            <h3 class="kore-profile-card-title">Identidade local</h3>
            <span class="kore-profile-card-sub">Versão do aplicativo: {ctx.app.version}</span>
          </div>
          <div class="kore-profile-actions">
            <Button size="small" variant="outline" onClick={() => void copy()}>
              {ctx.t("copy")}
            </Button>
          </div>
        </div>

        <div class="kore-profile-row">
          <div class="kore-profile-row-text">
            <span class="kore-profile-row-label">Nome de exibição</span>
            <span class="kore-profile-row-desc">Usado na barra superior quando nenhuma conta estiver conectada.</span>
          </div>
          <input
            class="kore-profile-input"
            value={identity.value.displayName || PROFILE.name}
            maxLength={64}
            onChange={(event) => {
              const displayName = event.currentTarget.value.trim() || PROFILE.name
              event.currentTarget.value = displayName
              identity.set({ ...identity.value, displayName })
            }}
          />
        </div>

        <div class="kore-profile-row">
          <div class="kore-profile-row-text">
            <span class="kore-profile-row-label">{ctx.t("handle")}</span>
            <span class="kore-profile-row-desc">Identificador curto usado nos diagnósticos locais.</span>
          </div>
          <input
            class="kore-profile-input"
            value={identity.value.handle}
            maxLength={64}
            onChange={(event) => {
              const handle = event.currentTarget.value.trim() || PROFILE.handle
              event.currentTarget.value = handle
              identity.set({ ...identity.value, handle })
            }}
          />
        </div>

        <Show when={status()}>
          <span role="status" class="kore-profile-note">
            {ctx.t(status()!)}
          </span>
        </Show>
      </div>
    </section>
  )
}
