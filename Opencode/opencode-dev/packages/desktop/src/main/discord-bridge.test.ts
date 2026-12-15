import { expect, mock, test } from "bun:test"

mock.module("electron", () => ({
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: () => {} },
  session: { fromPartition: () => ({}) },
  shell: { openExternal: async () => {} },
}))

const { DISCORD_TIERS, resolveDiscordTier, buildTierPresence } = await import("./discord-bridge")

test("all 9 Discord RPC levels map to the exact configured Application IDs", () => {
  const expected: Array<[number, string]> = [
    [0, "1579571586397380610"],
    [2, "1579571312735817942"],
    [4, "1579399993243078666"],
    [6, "1579572160895262823"],
    [8, "1579571978573193286"],
    [10, "1579571774503395432"],
    [12, "1582441413189046344"],
    [15, "1582441539831861300"],
    [18, "1582441773710450871"],
  ]
  expect(DISCORD_TIERS).toHaveLength(9)
  expected.forEach(([achievements, clientId], idx) => {
    const tier = resolveDiscordTier(achievements)
    expect(tier.level).toBe(idx + 1)
    expect(tier.clientId).toBe(clientId)
  })
  // Above max threshold stays at lvl 9
  expect(resolveDiscordTier(50).clientId).toBe("1582441773710450871")
})

test("higher levels produce distinct Rich Presence messages and rank labels", () => {
  const lvl1 = buildTierPresence(0, 0)
  const lvl5 = buildTierPresence(8, 0)
  const lvl9 = buildTierPresence(18, 0)

  expect(lvl1.details).not.toBe(lvl5.details)
  expect(lvl5.details).not.toBe(lvl9.details)
  expect(lvl1.state).toContain("Nível 1")
  expect(lvl5.state).toContain("Nível 5")
  expect(lvl9.state).toContain("Nível 9")
  expect(lvl9.state).toContain("18 conquistas")

  // Rotation changes details within the same level
  const lvl9Alt = buildTierPresence(18, 1)
  expect(lvl9Alt.details).not.toBe(lvl9.details)
})
