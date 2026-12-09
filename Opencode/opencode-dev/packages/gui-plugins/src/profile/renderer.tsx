import { SettingsPage, TitlebarItem, type Plugin } from "@opencode/plugin/gui"
import { createSignal } from "solid-js"
import definition, { PROFILE } from "./index"
import Page from "./page"

const setup: Plugin.Setup<typeof definition> = (ctx) => {
  const [discordName, setDiscordName] = createSignal("")

  if (typeof window !== "undefined") {
    window.addEventListener("kore:discord-user", (event) => {
      const user = (event as CustomEvent<{ globalName?: string; username?: string } | null>).detail
      setDiscordName(user?.globalName || user?.username || "")
    })
    const w = window as unknown as {
      koreNative?: { discordStatus?: () => Promise<{ connected?: boolean; user?: { globalName?: string; username?: string } | null }> }
      electron?: { kore?: { discordStatus?: () => Promise<{ connected?: boolean; user?: { globalName?: string; username?: string } | null }> } }
    }
    const bridge = w.koreNative ?? w.electron?.kore
    if (bridge?.discordStatus) {
      void bridge
        .discordStatus()
        .then((snap) => {
          if (snap?.connected && snap.user) {
            setDiscordName(snap.user.globalName || snap.user.username || "")
          }
        })
        .catch(() => {})
    }
  }

  ctx.add(SettingsPage, {
    id: "profile",
    get title() { return ctx.t("title") },
    icon: ctx.icons.profile,
    get entries() { return [{ id: "profile", title: ctx.t("title"), keywords: `${PROFILE.name} discord perfil` }] },
    render: () => <Page />,
  })
  ctx.add(TitlebarItem, () => ({
    id: "profile",
    label: discordName() || ctx.stores.identity.value.displayName || PROFILE.name,
    title: ctx.t("open"),
    icon: ctx.icons.profile,
    run: () => ctx.layout.settings("profile"),
  }))
}

export default setup
