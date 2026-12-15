import { mock, test, expect } from "bun:test"
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"

test("isolates concurrent edits until the combined diff is accepted", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kore-copy-test-"))
  const base = await mkdtemp(join(tmpdir(), "kore-copy-store-"))
  mock.module("electron", () => ({ app: {}, ipcMain: {} }))
  mock.module("./kore-voice", () => ({ voiceStudio: () => {} }))
  mock.module("./kore-tool-view", () => ({ toolView: () => {} }))
  mock.module("@opencode/util/kore-store", () => ({ graphRoot: () => base }))
  try {
    const { flightCopies } = await import("./kore-studio")
    await writeFile(join(dir, "code.ts"), "before\n")
    for (const args of [
      ["init"],
      ["add", "."],
      ["-c", "user.name=test", "-c", "user.email=test@example.org", "commit", "-m", "base"],
    ])
      expect(Bun.spawnSync(["git", ...args], { cwd: dir }).exitCode).toBe(0)
    const clone = async () => (await flightCopies(dir, "flight.clone", [])) as { id: string; path: string }
    const [a, b] = await Promise.all([clone(), clone()])
    const ids = [a.id, b.id]
    await Promise.all([writeFile(join(a.path, "code.ts"), "after\n"), writeFile(join(b.path, "test.ts"), "test\n")])
    expect(await flightCopies(dir, "flight.preview", ids)).toContain("test.ts")
    expect(await readFile(join(dir, "code.ts"), "utf8")).toBe("before\n")
    await flightCopies(dir, "flight.apply", ids)
    expect(await readFile(join(dir, "code.ts"), "utf8")).toContain("after")
    expect(await readFile(join(dir, "test.ts"), "utf8")).toContain("test")
    await flightCopies(dir, "flight.cleanup", ids)
  } finally {
    mock.restore()
    await rm(dir, { recursive: true, force: true })
    await rm(base, { recursive: true, force: true })
  }
}, 30000)
