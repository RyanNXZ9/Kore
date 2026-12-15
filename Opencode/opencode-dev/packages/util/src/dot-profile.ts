import { mkdir, readFile, writeFile, rename, rm } from "node:fs/promises"
import { join } from "node:path"
import { randomUUID } from "node:crypto"
import { graphRoot } from "./kore-store.js"

export type DotProfile = { name: string; avatar: number }

function clean(input: DotProfile) {
  const name = input.name.trim()
  if (
    !/^[\p{L}\p{M}\d ._-]{1,28}$/u.test(name) ||
    !Number.isInteger(input.avatar) ||
    input.avatar < 0 ||
    input.avatar > 3
  )
    throw Error("Nome ou avatar inválido")
  return { name, avatar: input.avatar }
}

export async function dotProfile(profile?: DotProfile, root = graphRoot()) {
  const file = join(root, "dot-profile.json")
  if (!profile) {
    const data = await readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error
    })
    return data ? clean(JSON.parse(data)) : { name: "Dot", avatar: 0 }
  }
  const current = clean(profile)
  await mkdir(root, { recursive: true })
  const tmp = file + "." + randomUUID()
  try {
    await writeFile(tmp, JSON.stringify(current), { mode: 0o600, flag: "wx" })
    await rename(tmp, file)
  } finally {
    await rm(tmp, { force: true })
  }
  return current
}
