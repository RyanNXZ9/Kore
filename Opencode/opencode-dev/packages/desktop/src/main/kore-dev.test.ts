import { expect, mock, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

mock.module("electron", () => ({
  BrowserWindow: { fromWebContents: () => null },
  WebContentsView: class {},
  ipcMain: { handle: () => {} },
}))

const { createTimeMachineCheckpoint, restoreTimeMachineCheckpoint } = await import("./kore-dev")

test("Time Machine creates non-destructive Git snapshot and restores tracked + removes post-checkpoint untracked files", async () => {
  const root = mkdtempSync(join(tmpdir(), "kore-tm-e2e-"))
  const repo = join(root, "repo")
  const store = join(root, "store")
  try {
    execFileSync("git", ["init", repo], { stdio: "ignore" })
    writeFileSync(join(repo, "app.ts"), "export const v = 1\n", "utf8")
    execFileSync("git", ["add", "app.ts"], { cwd: repo, stdio: "ignore" })
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@kore.local", "commit", "-m", "init"], {
      cwd: repo,
      stdio: "ignore",
    })

    // Dirty edit before checkpoint
    writeFileSync(join(repo, "app.ts"), "export const v = 2\n", "utf8")
    const cp = await createTimeMachineCheckpoint({ directory: repo, label: "Antes da mensagem 1", messageId: "m1" }, store)
    expect(cp.ref.length).toBeGreaterThanOrEqual(7)
    expect(cp.changedFiles).toContain("app.ts")

    // Mutate tracked file + add a new untracked file after checkpoint
    writeFileSync(join(repo, "app.ts"), "export const v = 999 // quebrado\n", "utf8")
    writeFileSync(join(repo, "extra.ts"), "export const leaked = true\n", "utf8")

    const restored = await restoreTimeMachineCheckpoint(repo, cp.id, store)
    expect(restored.ok).toBe(true)
    expect(restored.backupId).not.toBe(cp.id)
    expect(readFileSync(join(repo, "app.ts"), "utf8").trim()).toBe("export const v = 2")
    expect(existsSync(join(repo, "extra.ts"))).toBe(false)
    expect(restored.removedFiles).toContain("extra.ts")
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
