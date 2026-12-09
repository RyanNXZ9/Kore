import { createResource, For, Show, type Component } from "solid-js"
import { ExternalLink } from "@/runtime/platform/external-link"
import "./creator-card.css"

export const KORE_CREATOR_CONFIG = {
  displayName: "Ryan",
  role: "Criador do Kore",
  bio: "Engenharia reversa, sistemas e personalização nativa do Kore.",
  discordUserId: "1511121374708502629",
  discordServerUrl: "https://discord.gg/er49sMEQ48",
  githubUrl: "https://github.com/RyanNXZ9",
  donateUrl: "https://zpaysolution.com/donate/ryanzaaada",
} as const

interface DiscordBadge {
  id: string
  description: string
  iconUrl: string
}

interface CreatorDiscordProfile {
  id: string
  username: string
  globalName: string
  avatarUrl: string
  bannerUrl: string
  accentColor: string
  bio: string
  badges: DiscordBadge[]
  status?: "online" | "idle" | "dnd" | "offline"
}

const FLAG_BADGES: ReadonlyArray<{ bit: number; id: string; label: string; icon: string }> = [
  { bit: 1 << 0, id: "staff", label: "Discord Staff", icon: "5e74e9b61934fc1f67c65515d1f7e60d" },
  { bit: 1 << 1, id: "partner", label: "Partnered Server Owner", icon: "3f9748e53446a137a052f3454e2de41e" },
  { bit: 1 << 2, id: "hypesquad", label: "HypeSquad Events", icon: "bf01d1073931f921909045f3a39fd264" },
  { bit: 1 << 3, id: "bug_hunter_1", label: "Bug Hunter", icon: "2717692c7dca7289b35297368a940dd0" },
  { bit: 1 << 6, id: "bravery", label: "HypeSquad Bravery", icon: "8a88d63823d8a71cd5e390baa45efa02" },
  { bit: 1 << 7, id: "brilliance", label: "HypeSquad Brilliance", icon: "011940fd013da3f7fb926e4a1cd2e618" },
  { bit: 1 << 8, id: "balance", label: "HypeSquad Balance", icon: "3aa41de486fa12454c3761e8e223442e" },
  { bit: 1 << 9, id: "early_supporter", label: "Early Supporter", icon: "7060786766c9c840eb3019e725d2b358" },
  { bit: 1 << 14, id: "bug_hunter_2", label: "Bug Hunter Gold", icon: "848f79194d4be5ff5f81505cbd0ce1e6" },
  { bit: 1 << 17, id: "verified_dev", label: "Early Verified Bot Developer", icon: "6df5892e0f35b051f8b61eace34f4967" },
  { bit: 1 << 22, id: "active_dev", label: "Active Developer", icon: "6bdc42827a38498929a4920da12695d9" },
]

function badgesFromFlags(flags: number): DiscordBadge[] {
  const out: DiscordBadge[] = []
  for (const item of FLAG_BADGES) {
    if ((flags & item.bit) !== 0) {
      out.push({
        id: item.id,
        description: item.label,
        iconUrl: `https://cdn.discordapp.com/badge-icons/${item.icon}.png`,
      })
    }
  }
  return out
}

function cdnAvatar(id: string, hash?: string | null): string {
  if (hash) {
    const ext = hash.startsWith("a_") ? "gif" : "png"
    return `https://cdn.discordapp.com/avatars/${id}/${hash}.${ext}?size=256`
  }
  try {
    const idx = Number((BigInt(id) >> 22n) % 6n)
    return `https://cdn.discordapp.com/embed/avatars/${idx}.png`
  } catch {
    return ""
  }
}

function cdnBanner(id: string, hash?: string | null): string {
  if (!hash) return ""
  const ext = hash.startsWith("a_") ? "gif" : "png"
  return `https://cdn.discordapp.com/banners/${id}/${hash}.${ext}?size=600`
}

const NAMED_BADGES: Record<string, { label: string; icon: string }> = {
  NITRO: { label: "Discord Nitro", icon: "2ba85e8026a8614b640c2837bcdfe21b" },
  BOOST: { label: "Server Booster", icon: "51040c70d4f20a921ad6674ff86fc95c" },
  STAFF: { label: "Discord Staff", icon: "5e74e9b61934fc1f67c65515d1f7e60d" },
  PARTNER: { label: "Partnered Server Owner", icon: "3f9748e53446a137a052f3454e2de41e" },
  HYPESQUAD: { label: "HypeSquad Events", icon: "bf01d1073931f921909045f3a39fd264" },
  HYPESQUAD_ONLINE_HOUSE_1: { label: "HypeSquad Bravery", icon: "8a88d63823d8a71cd5e390baa45efa02" },
  HYPESQUAD_ONLINE_HOUSE_2: { label: "HypeSquad Brilliance", icon: "011940fd013da3f7fb926e4a1cd2e618" },
  HYPESQUAD_ONLINE_HOUSE_3: { label: "HypeSquad Balance", icon: "3aa41de486fa12454c3761e8e223442e" },
  EARLY_SUPPORTER: { label: "Early Supporter", icon: "7060786766c9c840eb3019e725d2b358" },
  BUGHUNTER_LEVEL_1: { label: "Bug Hunter", icon: "2717692c7dca7289b35297368a940dd0" },
  BUGHUNTER_LEVEL_2: { label: "Bug Hunter Gold", icon: "848f79194d4be5ff5f81505cbd0ce1e6" },
  VERIFIED_DEVELOPER: { label: "Early Verified Bot Developer", icon: "6df5892e0f35b051f8b61eace34f4967" },
  ACTIVE_DEVELOPER: { label: "Active Developer", icon: "6bdc42827a38498929a4920da12695d9" },
}

function badgesFromNames(names: readonly string[]): DiscordBadge[] {
  const out: DiscordBadge[] = []
  for (const raw of names) {
    const key = String(raw || "").toUpperCase()
    const item = NAMED_BADGES[key]
    if (item) {
      out.push({
        id: key.toLowerCase(),
        description: item.label,
        iconUrl: `https://cdn.discordapp.com/badge-icons/${item.icon}.png`,
      })
    }
  }
  return out
}

async function fetchCreatorDiscord(userId: string): Promise<CreatorDiscordProfile | null> {
  const id = userId.trim()
  if (!/^\d{17,20}$/.test(id)) return null

  try {
    const res = await fetch(`https://japi.rest/discord/v1/user/${id}`, { signal: AbortSignal.timeout(5000) })
    if (res.ok) {
      const raw = (await res.json()) as {
        data?: {
          id?: string
          username?: string
          global_name?: string | null
          avatar?: string | null
          banner?: string | null
          avatarURL?: string | null
          bannerURL?: string | null
          banner_color?: string | null
          public_flags?: number
          public_flags_array?: string[]
        }
      }
      const u = raw.data
      if (u?.id && u.username) {
        const named = Array.isArray(u.public_flags_array) ? badgesFromNames(u.public_flags_array) : []
        const flagged = badgesFromFlags(Number(u.public_flags) || 0)
        const seen = new Set(named.map((b) => b.id))
        const badges = [...named, ...flagged.filter((b) => !seen.has(b.id))]
        return {
          id: u.id,
          username: u.username,
          globalName: u.global_name?.trim() || u.username,
          avatarUrl: u.avatarURL || cdnAvatar(u.id, u.avatar),
          bannerUrl: u.bannerURL || cdnBanner(u.id, u.banner),
          accentColor: u.banner_color || "",
          bio: "",
          badges,
        }
      }
    }
  } catch {
    // Fall through to dcdn.dstn.to / Lanyard
  }

  try {
    const res = await fetch(`https://dcdn.dstn.to/profile/${id}`, { signal: AbortSignal.timeout(5000) })
    if (res.ok) {
      const raw = (await res.json()) as {
        user?: {
          id?: string
          username?: string
          global_name?: string | null
          avatar?: string | null
          banner?: string | null
          banner_color?: string | null
          bio?: string | null
          public_flags?: number
        }
        badges?: Array<{ id?: string; description?: string; icon?: string }>
      }
      const u = raw.user
      if (u?.id && u.username) {
        const apiBadges: DiscordBadge[] = Array.isArray(raw.badges)
          ? raw.badges
              .filter((b): b is { id: string; description: string; icon: string } => Boolean(b.id && b.icon))
              .map((b) => ({
                id: b.id,
                description: b.description || b.id,
                iconUrl: `https://cdn.discordapp.com/badge-icons/${b.icon}.png`,
              }))
          : []
        const badges = apiBadges.length > 0 ? apiBadges : badgesFromFlags(Number(u.public_flags) || 0)
        return {
          id: u.id,
          username: u.username,
          globalName: u.global_name?.trim() || u.username,
          avatarUrl: cdnAvatar(u.id, u.avatar),
          bannerUrl: cdnBanner(u.id, u.banner),
          accentColor: u.banner_color || "",
          bio: u.bio?.trim() || "",
          badges,
        }
      }
    }
  } catch {
    // Fall through to Lanyard public API
  }

  try {
    const res = await fetch(`https://api.lanyard.rest/v1/users/${id}`, { signal: AbortSignal.timeout(5000) })
    if (res.ok) {
      const raw = (await res.json()) as {
        success?: boolean
        data?: {
          discord_status?: "online" | "idle" | "dnd" | "offline"
          discord_user?: {
            id?: string
            username?: string
            global_name?: string | null
            avatar?: string | null
            public_flags?: number
          }
        }
      }
      const u = raw.data?.discord_user
      if (raw.success && u?.id && u.username) {
        return {
          id: u.id,
          username: u.username,
          globalName: u.global_name?.trim() || u.username,
          avatarUrl: cdnAvatar(u.id, u.avatar),
          bannerUrl: "",
          accentColor: "",
          bio: "",
          badges: badgesFromFlags(Number(u.public_flags) || 0),
          status: raw.data?.discord_status,
        }
      }
    }
  } catch {
    // Offline fallback
  }
  return null
}

export const KoreCreatorCard: Component<{ active: boolean }> = (props) => {
  const [profile] = createResource(
    () => (props.active && KORE_CREATOR_CONFIG.discordUserId ? KORE_CREATOR_CONFIG.discordUserId : undefined),
    fetchCreatorDiscord,
  )

  const name = () => profile()?.globalName || KORE_CREATOR_CONFIG.displayName
  const username = () => profile()?.username || ""
  const bio = () => profile()?.bio || KORE_CREATOR_CONFIG.bio
  const initials = () =>
    name()
      .split(/\s+/)
      .map((w) => w[0] || "")
      .join("")
      .slice(0, 2)
      .toUpperCase() || "K"

  const discordProfileUrl = () =>
    KORE_CREATOR_CONFIG.discordUserId ? `https://discord.com/users/${KORE_CREATOR_CONFIG.discordUserId}` : ""

  return (
    <div class="kore-creator-card">
      <div
        class="kore-creator-banner"
        style={
          profile()?.bannerUrl
            ? { "background-image": `url("${profile()!.bannerUrl}")` }
            : profile()?.accentColor
              ? { background: profile()!.accentColor }
              : undefined
        }
      />

      <div class="kore-creator-body">
        <div class="kore-creator-top">
          <div class="kore-creator-avatar-wrap">
            <Show
              when={profile()?.avatarUrl}
              fallback={<span class="kore-creator-avatar-fallback">{initials()}</span>}
            >
              <img class="kore-creator-avatar-img" src={profile()!.avatarUrl} alt={name()} />
            </Show>
            <Show when={profile()?.status}>
              <span class="kore-creator-dot" data-status={profile()!.status} />
            </Show>
          </div>

          <Show when={(profile()?.badges.length ?? 0) > 0}>
            <div class="kore-creator-badges">
              <For each={profile()!.badges}>
                {(badge) => (
                  <img
                    class="kore-creator-badge"
                    src={badge.iconUrl}
                    alt={badge.description}
                    title={badge.description}
                  />
                )}
              </For>
            </div>
          </Show>
        </div>

        <div class="kore-creator-identity">
          <div class="kore-creator-name-row">
            <h3>{name()}</h3>
            <span class="kore-creator-role">{KORE_CREATOR_CONFIG.role}</span>
          </div>
          <Show when={username()}>
            <span class="kore-creator-username">@{username()}</span>
          </Show>
          <p class="kore-creator-bio">{bio()}</p>
        </div>

        <div class="kore-creator-links">
          <Show when={discordProfileUrl()}>
            <ExternalLink href={discordProfileUrl()} class="kore-creator-btn" data-kind="discord">
              Discord
            </ExternalLink>
          </Show>
          <Show when={KORE_CREATOR_CONFIG.discordServerUrl}>
            <ExternalLink href={KORE_CREATOR_CONFIG.discordServerUrl} class="kore-creator-btn" data-kind="server">
              Servidor Discord
            </ExternalLink>
          </Show>
          <Show when={KORE_CREATOR_CONFIG.githubUrl}>
            <ExternalLink href={KORE_CREATOR_CONFIG.githubUrl} class="kore-creator-btn" data-kind="github">
              GitHub
            </ExternalLink>
          </Show>
          <Show when={KORE_CREATOR_CONFIG.donateUrl}>
            <ExternalLink href={KORE_CREATOR_CONFIG.donateUrl} class="kore-creator-btn" data-kind="donate">
              Apoiar / Doações
            </ExternalLink>
          </Show>
        </div>
      </div>
    </div>
  )
}
