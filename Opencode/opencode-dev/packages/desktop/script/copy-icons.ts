import { $ } from "bun"
import { resolveChannel } from "./utils"

const arg = process.argv[2]

const channel = arg === "dev" || arg === "beta" || arg === "prod" ? arg : resolveChannel()

const src = `./icons/${channel}`

const dest = "resources/icons"

await $`rm -rf ${dest}`

await $`cp -R ${src} ${dest}`

if (process.platform === "win32") {
  await Bun.write(dest + "/icon.ico", Bun.file("../../../../assets/branding/app.ico"))
  await Bun.write(dest + "/icon.png", Bun.file("../../../../assets/branding/kore-logo.png"))
}

console.log(`Copied ${channel} icons from ${src} to ${dest}`)
