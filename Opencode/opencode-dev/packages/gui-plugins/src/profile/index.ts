import { Schema } from "effect"
import { Plugin, Store } from "@opencode/plugin/gui"
import { builtinCatalog } from "@opencode/plugin/gui/builtin"
import en from "./i18n/en"
import profile from "./icons/profile.svg?raw"

export const PROFILE = { name: "Usuário", handle: "local" } as const

export default Plugin.define({
  stores: {
    identity: Store.global(
      Schema.Struct({
        handle: Schema.String,
        displayName: Schema.optional(Schema.String),
        discordPresence: Schema.optional(Schema.Boolean),
        discordDetails: Schema.optional(Schema.String),
      }),
      {
        handle: PROFILE.handle,
        displayName: PROFILE.name,
        discordPresence: false,
        discordDetails: "Codando no Kore",
      },
    ),
  },
  icons: { profile },
  i18n: builtinCatalog({ en, br: () => import("./i18n/br") }),
})
