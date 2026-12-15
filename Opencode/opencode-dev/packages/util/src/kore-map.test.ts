import { expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { projectFiles } from "./kore-map.js"

test("the project map resolves relative dependencies without returning file contents or vendor code", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kore-index-"))
  try {
    await mkdir(join(dir, "src"))
    await mkdir(join(dir, "node_modules"))
    await writeFile(join(dir, "node_modules", "excluded.ts"), "")
    await writeFile(join(dir, "src", "main.ts"), 'import {value} from "../store.js"')
    await writeFile(join(dir, "store.ts"), "export const value = 3")
    const result = await projectFiles(dir)
    expect(result.files).toHaveLength(2)
    expect(result.links.map((pair) => pair.map((i) => result.files[i]))).toEqual([["src/main.ts", "store.ts"]])
    expect(JSON.stringify(result)).not.toContain("export const")
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("workspace import and login sequence across packages", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kore-flow-"))
  try {
    for (const name of ["client", "auth"]) await mkdir(join(dir, name, "src"), { recursive: true })
    await writeFile(join(dir, "auth", "package.json"), JSON.stringify({ name: "@test/auth" }))
    await writeFile(join(dir, "client", "src", "main.ts"), 'import {login} from "@test/auth"\nfunction main(){login()}')
    await writeFile(
      join(dir, "auth", "src", "index.ts"),
      "//" + "x".repeat(105000) + "\nexport const login = () => validate()\nfunction validate(){return true}",
    )
    const data = await projectFiles(dir)
    const file = data.files.indexOf("client/src/main.ts"),
      auth = data.files.indexOf("auth/src/index.ts")
    expect(data.links).toContainEqual([file, auth])
    expect(data.paths).toContainEqual([file, 0, auth, 0])
    expect(data.paths).toContainEqual([auth, 0, auth, 1])
    expect(data.limited).toBe(false)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
