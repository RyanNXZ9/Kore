import { test, expect } from "bun:test"
import { relevant, flight } from "./kore-flight"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { mkdtemp, writeFile, rm } from "node:fs/promises"
test("prioritizes files for the objective without environment secrets", () => {
  expect(
    relevant(["src/cart.ts", "README.md", ".env.cart", "lib/keys.pem", "unrelated.ts"], "alterar cart", []),
  ).toEqual(["src/cart.ts", "README.md"])
})
test("preserves project decisions and detects untracked edits", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kore-flight-"))
  try {
    Bun.spawnSync(["git", "init"], { cwd: dir })
    const call = (action: string) =>
      flight(dir, { action: "flight." + action, title: "Architecture", body: "Decision" }, join(dir, "store"))
    await call("log")
    expect(await call("history")).toHaveLength(1)
    const before = await call("watch")
    await writeFile(join(dir, "app.ts"), "hello")
    expect(await call("watch")).not.toBe(before)
    await call("forget")
    expect(await call("history")).toHaveLength(0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
