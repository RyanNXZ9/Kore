import { usePlugin } from "@opencode/plugin/gui"
import { Button } from "@opencode/ui/button"
import { Switch } from "@opencode/ui/switch"
import { createSignal, onMount, Show } from "solid-js"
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

interface KoreDiscordBridge {
  discordConnect?: (opts?: { presence?: boolean; details?: string; state?: string }) => Promise<DiscordSnapshot>
  discordStatus?: () => Promise<DiscordSnapshot>
  discordPresence?: (opts: { enabled: boolean; details?: string; state?: string }) => Promise<DiscordSnapshot>
  discordDisconnect?: () => Promise<DiscordSnapshot>
}

function getDiscordBridge(): KoreDiscordBridge | undefined {
  if (typeof window === "undefined") return undefined
  const w = window as unknown as {
    koreNative?: KoreDiscordBridge
    electron?: { kore?: KoreDiscordBridge }
  }
  return w.koreNative ?? w.electron?.kore
}

export default function Page() {
  const ctx = usePlugin<typeof definition>()
  const identity = ctx.stores.identity
  const [status, setStatus] = createSignal<"copied" | "failed">()
  const [discord, setDiscord] = createSignal<DiscordSnapshot>({
    connected: false,
    presenceEnabled: Boolean(identity.value.discordPresence),
    details: identity.value.discordDetails || "Codando no Kore",
    state: "OpenCode · Kore",
    user: null,
  })
  const [busy, setBusy] = createSignal(false)
  const [discordNote, setDiscordNote] = createSignal("")

  const shownName = () =>
    discord().connected && discord().user?.globalName
      ? discord().user!.globalName
      : identity.value.displayName?.trim() || PROFILE.name

  const initials = () =>
    shownName()
      .split(/\s+/)
      .map((word) => word[0] || "")
      .join("")
      .slice(0, 2)
      .toUpperCase() || "K"

  const applySnapshot = (snap: DiscordSnapshot) => {
    setDiscord(snap)
    if (snap.connected && snap.user) {
      setDiscordNote("")
      if (!identity.value.displayName || identity.value.displayName === PROFILE.name) {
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
    const bridge = getDiscordBridge()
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
        state: "OpenCode · Kore",
      })
      applySnapshot(snap)
    } catch (err) {
      setDiscordNote(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const disconnectDiscord = async () => {
    const bridge = getDiscordBridge()
    if (!bridge?.discordDisconnect) return
    setBusy(true)
    try {
      const snap = await bridge.discordDisconnect()
      setDiscord(snap)
      identity.set({ ...identity.value, discordPresence: false })
      setDiscordNote("Desconectado do Discord.")
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("kore:discord-user", { detail: null }))
      }
    } finally {
      setBusy(false)
    }
  }

  const togglePresence = async (enabled: boolean) => {
    identity.set({ ...identity.value, discordPresence: enabled })
    const bridge = getDiscordBridge()
    if (!bridge?.discordPresence) return
    setBusy(true)
    try {
      const snap = await bridge.discordPresence({
        enabled,
        details: identity.value.discordDetails || "Codando no Kore",
        state: "OpenCode · Kore",
      })
      applySnapshot(snap)
    } finally {
      setBusy(false)
    }
  }

  const savePresenceDetails = async (details: string) => {
    const clean = details.trim() || "Codando no Kore"
    identity.set({ ...identity.value, discordDetails: clean })
    const bridge = getDiscordBridge()
    if (discord().connected && identity.value.discordPresence && bridge?.discordPresence) {
      const snap = await bridge.discordPresence({
        enabled: true,
        details: clean,
        state: "OpenCode · Kore",
      })
      applySnapshot(snap)
    }
  }

  onMount(() => {
    const bridge = getDiscordBridge()
    if (!bridge?.discordStatus) return
    void bridge
      .discordStatus()
      .then((snap) => {
        if (snap.connected && snap.user) applySnapshot(snap)
      })
      .catch(() => {})
  })

  async function copy() {
    try {
      await ctx.system.copy(
        JSON.stringify(
          {
            name: shownName(),
            handle: identity.value.handle,
            version: ctx.app.version,
            discord: discord().connected && discord().user
              ? { username: discord().user!.username, globalName: discord().user!.globalName, id: discord().user!.id }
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
      <div class="kore-profile-hero">
        <div class="kore-profile-avatar-wrap">
          <Show
            when={discord().connected && discord().user?.avatarUrl}
            fallback={
              <span aria-hidden="true" class="kore-profile-avatar-fallback">
                {initials()}
              </span>
            }
          >
            <img
              class="kore-profile-avatar-img"
              src={discord().user!.avatarUrl}
              alt={shownName()}
            />
          </Show>
          <span class="kore-profile-status-dot" data-online={discord().connected ? "true" : "false"} />
        </div>

        <div class="kore-profile-meta">
          <div class="kore-profile-name-row">
            <h2 class="kore-profile-name">{shownName()}</h2>
            <span class="kore-profile-badge" data-connected={discord().connected ? "true" : "false"}>
              {discord().connected ? "Discord conectado" : "Perfil local"}
            </span>
          </div>
          <span class="kore-profile-handle">
            {discord().connected && discord().user
              ? `@${discord().user!.username} · ID ${discord().user!.id}`
              : `@${identity.value.handle} · Kore ${ctx.app.version}`}
          </span>
        </div>
      </div>

      <div class="kore-profile-card">
        <div class="kore-profile-card-head">
          <div>
            <h3 class="kore-profile-card-title">Discord</h3>
            <span class="kore-profile-card-sub">
              {discord().connected && discord().user
                ? `Conectado como ${discord().user!.globalName} (@${discord().user!.username}) via IPC local.`
                : "Conecte ao Discord Desktop aberto para exibir seu avatar, nome e atividade no Kore."}
            </span>
          </div>
          <div class="kore-profile-actions">
            <Show
              when={discord().connected}
              fallback={
                <Button size="normal" disabled={busy()} onClick={() => void connectDiscord()}>
                  {busy() ? "Conectando…" : "Conectar Discord"}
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
            <span class="kore-profile-row-label">Exibir atividade no Discord (Rich Presence)</span>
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
            <span class="kore-profile-row-desc">Usado na barra superior quando o Discord não estiver conectado.</span>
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
