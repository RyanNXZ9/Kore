// Native Discord Desktop IPC bridge (\\.\pipe\discord-ipc-0..9) without external dependencies.
// Auto-connects on Kore startup, switches Discord Application ID (lvl 1..9) according to earned
// achievements so the Discord Rich Presence logo and messages evolve with user progression.
import { ipcMain } from "electron"
import { randomUUID } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { createConnection, type Socket } from "node:net"
import { dirname, join } from "node:path"
import { graphRoot } from "@opencode/util/kore-store"
import { getEarnedAchievementCount, onAchievementsUpdated } from "./site-profile-bridge"

export interface DiscordTier {
  level: number
  minAchievements: number
  clientId: string
  rank: string
  messages: readonly string[]
}

export const DISCORD_TIERS: readonly DiscordTier[] = [
  {
    level: 1,
    minAchievements: 0,
    clientId: "1579571586397380610",
    rank: "Aprendiz",
    messages: ["Iniciando a jornada no Kore", "Codando no Kore", "Explorando o Kore"],
  },
  {
    level: 2,
    minAchievements: 2,
    clientId: "1579571312735817942",
    rank: "Construtor",
    messages: ["Ganhando ritmo no Kore", "Construindo projetos no Kore", "Evoluindo no Kore"],
  },
  {
    level: 3,
    minAchievements: 4,
    clientId: "1579399993243078666",
    rank: "Especialista",
    messages: ["Acelerando código no Kore", "Dominando ferramentas no Kore", "Criando no Kore Studio"],
  },
  {
    level: 4,
    minAchievements: 6,
    clientId: "1579572160895262823",
    rank: "Veterano",
    messages: ["Engenharia de alto nível no Kore", "Orquestrando agentes no Kore", "Modo foco total no Kore"],
  },
  {
    level: 5,
    minAchievements: 8,
    clientId: "1579571978573193286",
    rank: "Arquiteto",
    messages: ["Arquitetando sistemas no Kore", "No fluxo máximo no Kore", "Construindo o futuro no Kore"],
  },
  {
    level: 6,
    minAchievements: 10,
    clientId: "1579571774503395432",
    rank: "Mestre",
    messages: ["Elite da programação no Kore", "Forjando código de mestre no Kore", "Domínio total no Kore"],
  },
  {
    level: 7,
    minAchievements: 12,
    clientId: "1582441413189046344",
    rank: "Grão-Mestre",
    messages: ["Nível Grão-Mestre no Kore", "Comandando a bancada no Kore", "Precisão cirúrgica no Kore"],
  },
  {
    level: 8,
    minAchievements: 15,
    clientId: "1582441539831861300",
    rank: "Lendário",
    messages: ["Lenda viva no Kore", "Poder máximo liberado no Kore", "Imparável no Kore"],
  },
  {
    level: 9,
    minAchievements: 18,
    clientId: "1582441773710450871",
    rank: "Mítico",
    messages: ["Entidade Suprema do Kore", "Topo absoluto · Nível 9 no Kore", "Ascensão completa no Kore"],
  },
] as const

const CONNECT_TIMEOUT_MS = 2500

export function resolveDiscordTier(earnedAchievements: number): DiscordTier {
  const count = Math.max(0, Math.floor(Number(earnedAchievements) || 0))
  let chosen = DISCORD_TIERS[0]!
  for (const tier of DISCORD_TIERS) {
    if (count >= tier.minAchievements) chosen = tier
  }
  return chosen
}

export function buildTierPresence(
  earnedAchievements: number,
  rotationIndex = 0,
): { tier: DiscordTier; details: string; state: string } {
  const count = Math.max(0, Math.floor(Number(earnedAchievements) || 0))
  const tier = resolveDiscordTier(count)
  const msg = tier.messages[Math.abs(rotationIndex) % tier.messages.length]!
  const suffix = count === 1 ? "1 conquista" : `${count} conquistas`
  return {
    tier,
    details: msg,
    state: `Nível ${tier.level} · ${tier.rank} (${suffix})`,
  }
}

export interface DiscordUserInfo {
  id: string
  username: string
  globalName: string
  discriminator: string
  avatarUrl: string
}

export interface DiscordStatusSnapshot {
  connected: boolean
  presenceEnabled: boolean
  details: string
  state: string
  level: number
  rank: string
  achievements: number
  clientId: string
  user: DiscordUserInfo | null
  error?: string
}

function prefsFile(): string {
  return join(graphRoot(), "discord-rpc.json")
}

function loadAutoPreference(): boolean {
  try {
    const file = prefsFile()
    if (!existsSync(file)) return true // Enabled automatically by default
    const raw = JSON.parse(readFileSync(file, "utf8")) as { enabled?: boolean }
    return raw.enabled !== false
  } catch {
    return true
  }
}

function saveAutoPreference(enabled: boolean): void {
  try {
    const file = prefsFile()
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify({ enabled }, null, 2) + "\n", "utf8")
  } catch {
    // Ignore persistence errors
  }
}

let activeSocket: Socket | null = null
let activeUser: DiscordUserInfo | null = null
let activeClientId = DISCORD_TIERS[0]!.clientId
let earnedAchievements = 0
let messageTick = 0
let presenceEnabled = true
let customDetails: string | null = null
let customState: string | null = null
let presenceDetails = DISCORD_TIERS[0]!.messages[0]!
let presenceState = `Nível 1 · ${DISCORD_TIERS[0]!.rank} (0 conquistas)`
let sessionStartedAt = Math.floor(Date.now() / 1000)
let autoLoopStarted = false
let connecting = false

function encodeFrame(opcode: number, payload: unknown): Buffer {
  const json = Buffer.from(JSON.stringify(payload), "utf8")
  const header = Buffer.alloc(8)
  header.writeUInt32LE(opcode, 0)
  header.writeUInt32LE(json.length, 4)
  return Buffer.concat([header, json])
}

function buildAvatarUrl(id: string, avatar: string | null | undefined): string {
  if (avatar && id) {
    const ext = avatar.startsWith("a_") ? "gif" : "png"
    return `https://cdn.discordapp.com/avatars/${id}/${avatar}.${ext}?size=128`
  }
  try {
    const index = Number((BigInt(id) >> 22n) % 6n)
    return `https://cdn.discordapp.com/embed/avatars/${index}.png`
  } catch {
    return "https://cdn.discordapp.com/embed/avatars/0.png"
  }
}

function parseUser(raw: unknown): DiscordUserInfo | null {
  if (!raw || typeof raw !== "object") return null
  const u = raw as Record<string, unknown>
  const id = typeof u.id === "string" ? u.id : ""
  const username = typeof u.username === "string" ? u.username : ""
  if (!id || !username) return null
  const globalName =
    typeof u.global_name === "string" && u.global_name.trim() ? u.global_name.trim() : username
  const discriminator = typeof u.discriminator === "string" ? u.discriminator : "0"
  const avatar = typeof u.avatar === "string" ? u.avatar : null
  return {
    id,
    username,
    globalName,
    discriminator,
    avatarUrl: buildAvatarUrl(id, avatar),
  }
}

function pipePath(index: number): string {
  if (process.platform === "win32") return `\\\\?\\pipe\\discord-ipc-${index}`
  const base = process.env.XDG_RUNTIME_DIR || process.env.TMPDIR || "/tmp"
  return `${base}/discord-ipc-${index}`
}

function disconnectSocket(): void {
  if (activeSocket) {
    try {
      activeSocket.removeAllListeners()
      activeSocket.destroy()
    } catch {
      // Ignore socket close errors
    }
    activeSocket = null
  }
  activeUser = null
}

function tryPipe(index: number, clientId: string): Promise<{ socket: Socket; user: DiscordUserInfo }> {
  return new Promise((resolve, reject) => {
    const sock = createConnection(pipePath(index))
    let settled = false
    let buf = Buffer.alloc(0)

    const finish = (err: Error | null, result?: { socket: Socket; user: DiscordUserInfo }) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (err) {
        try {
          sock.destroy()
        } catch {
          // ignore
        }
        reject(err)
      } else if (result) {
        resolve(result)
      }
    }

    const timer = setTimeout(() => finish(new Error("discord_ipc_timeout")), CONNECT_TIMEOUT_MS)

    sock.once("error", (err) => finish(err))
    sock.once("close", () => finish(new Error("discord_ipc_closed")))

    sock.once("connect", () => {
      sock.write(encodeFrame(0, { v: 1, client_id: clientId }))
    })

    sock.on("data", (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk])
      while (buf.length >= 8) {
        const op = buf.readUInt32LE(0)
        const len = buf.readUInt32LE(4)
        if (buf.length < 8 + len) return
        const body = buf.subarray(8, 8 + len).toString("utf8")
        buf = buf.subarray(8 + len)
        try {
          const msg = JSON.parse(body) as {
            evt?: string
            data?: { user?: unknown; message?: string }
          }
          if (op === 1 && msg.evt === "READY") {
            const user = parseUser(msg.data?.user)
            if (user) {
              finish(null, { socket: sock, user })
              return
            }
          }
          if (op === 2 || msg.evt === "ERROR") {
            finish(new Error(msg.data?.message || "discord_ipc_error"))
            return
          }
        } catch {
          // Wait for next frame
        }
      }
    })
  })
}

function refreshComputedPresence(): DiscordTier {
  const computed = buildTierPresence(earnedAchievements, messageTick)
  presenceDetails = customDetails || computed.details
  presenceState = customState || computed.state
  return computed.tier
}

function sendPresenceFrame(enabled: boolean, details: string, state: string): void {
  if (!activeSocket || activeSocket.destroyed) return
  const activity = enabled
    ? {
        details: details.trim().slice(0, 128) || "Codando no Kore",
        state: state.trim().slice(0, 128) || "Kore",
        timestamps: { start: sessionStartedAt },
      }
    : null
  try {
    activeSocket.write(
      encodeFrame(1, {
        cmd: "SET_ACTIVITY",
        args: { pid: process.pid, activity },
        nonce: randomUUID(),
      }),
    )
  } catch {
    disconnectSocket()
  }
}

async function connectDiscord(opts?: {
  presence?: boolean
  details?: string
  state?: string
  forceReconnect?: boolean
}): Promise<DiscordStatusSnapshot> {
  if (typeof opts?.details === "string") {
    customDetails = opts.details.trim() || null
  }
  if (typeof opts?.state === "string") {
    customState = opts.state.trim() || null
  }
  if (typeof opts?.presence === "boolean") {
    presenceEnabled = opts.presence
    saveAutoPreference(presenceEnabled)
  }

  const tier = refreshComputedPresence()
  const needsClientSwitch = activeClientId !== tier.clientId

  if (activeSocket && !activeSocket.destroyed && activeUser && !needsClientSwitch && !opts?.forceReconnect) {
    sendPresenceFrame(presenceEnabled, presenceDetails, presenceState)
    return snapshot()
  }

  if (connecting) return snapshot()
  connecting = true
  try {
    // Clear old activity cleanly before switching Discord App ID
    if (activeSocket && !activeSocket.destroyed && needsClientSwitch) {
      sendPresenceFrame(false, presenceDetails, presenceState)
    }
    disconnectSocket()

    for (let i = 0; i < 10; i++) {
      try {
        const { socket, user } = await tryPipe(i, tier.clientId)
        activeSocket = socket
        activeUser = user
        activeClientId = tier.clientId
        socket.on("close", () => {
          if (activeSocket === socket) {
            activeSocket = null
            activeUser = null
          }
        })
        socket.on("error", () => {
          if (activeSocket === socket) disconnectSocket()
        })
        if (presenceEnabled) sendPresenceFrame(true, presenceDetails, presenceState)
        return snapshot()
      } catch {
        // Try next discord-ipc slot
      }
    }

    return {
      ...snapshot(),
      connected: false,
      user: null,
      error: "Discord Desktop não encontrado. Abra o Discord no PC para ativar automaticamente.",
    }
  } finally {
    connecting = false
  }
}

async function syncAchievementsAndPresence(knownEarned?: number, rotateMessage = false): Promise<void> {
  const prevTier = resolveDiscordTier(earnedAchievements)
  if (typeof knownEarned === "number" && Number.isFinite(knownEarned)) {
    earnedAchievements = Math.max(0, Math.floor(knownEarned))
  } else {
    const fetched = await getEarnedAchievementCount().catch(() => earnedAchievements)
    if (typeof fetched === "number" && Number.isFinite(fetched)) {
      earnedAchievements = Math.max(0, Math.floor(fetched))
    }
  }
  if (rotateMessage) messageTick = (messageTick + 1) % 1000

  const nextTier = refreshComputedPresence()
  if (!presenceEnabled) return

  const isConnected = Boolean(activeSocket && !activeSocket.destroyed && activeUser)
  if (!isConnected || nextTier.clientId !== prevTier.clientId || activeClientId !== nextTier.clientId) {
    await connectDiscord({ presence: true, forceReconnect: nextTier.clientId !== activeClientId })
  } else {
    sendPresenceFrame(true, presenceDetails, presenceState)
  }
}

function startAutoPresenceLoop(): void {
  if (autoLoopStarted) return
  autoLoopStarted = true
  presenceEnabled = loadAutoPreference()

  // React immediately whenever site-profile-bridge refreshes earned badges
  onAchievementsUpdated((count) => {
    void syncAchievementsAndPresence(count, false)
  })

  // Auto-connect shortly after Kore starts
  setTimeout(() => {
    if (presenceEnabled) void syncAchievementsAndPresence(undefined, false)
  }, 1500)

  // Keep reconnecting if Discord opens later, refresh achievements, and rotate level messages
  let ticks = 0
  setInterval(() => {
    if (!presenceEnabled) return
    ticks++
    const rotate = ticks % 3 === 0 // ~every 90s
    const refreshBadges = ticks % 4 === 0 // ~every 2min
    if (refreshBadges) {
      void syncAchievementsAndPresence(undefined, rotate)
    } else {
      void syncAchievementsAndPresence(earnedAchievements, rotate)
    }
  }, 30000)
}

function snapshot(): DiscordStatusSnapshot {
  const tier = resolveDiscordTier(earnedAchievements)
  return {
    connected: Boolean(activeSocket && !activeSocket.destroyed && activeUser),
    presenceEnabled,
    details: presenceDetails,
    state: presenceState,
    level: tier.level,
    rank: tier.rank,
    achievements: earnedAchievements,
    clientId: tier.clientId,
    user: activeUser,
  }
}

export function registerDiscordBridgeHandlers(): void {
  startAutoPresenceLoop()

  ipcMain.handle(
    "kore:discord-connect",
    async (_evt, opts?: { presence?: boolean; details?: string; state?: string }) => {
      await getEarnedAchievementCount()
        .then((n) => {
          earnedAchievements = Math.max(0, Math.floor(n))
        })
        .catch(() => {})
      return connectDiscord({ presence: true, ...opts })
    },
  )

  ipcMain.handle("kore:discord-status", async () => {
    if (activeSocket && !activeSocket.destroyed && activeUser) return snapshot()
    if (presenceEnabled) return connectDiscord({ presence: true })
    return snapshot()
  })

  ipcMain.handle(
    "kore:discord-presence",
    async (_evt, opts?: { enabled: boolean; details?: string; state?: string }) => {
      presenceEnabled = Boolean(opts?.enabled)
      saveAutoPreference(presenceEnabled)
      if (typeof opts?.details === "string") customDetails = opts.details.trim() || null
      if (typeof opts?.state === "string") customState = opts.state.trim() || null
      refreshComputedPresence()
      if (!activeSocket || activeSocket.destroyed || !activeUser) {
        if (presenceEnabled) return connectDiscord({ presence: true })
        return snapshot()
      }
      if (presenceEnabled && activeClientId !== resolveDiscordTier(earnedAchievements).clientId) {
        return connectDiscord({ presence: true, forceReconnect: true })
      }
      sendPresenceFrame(presenceEnabled, presenceDetails, presenceState)
      return snapshot()
    },
  )

  ipcMain.handle("kore:discord-disconnect", async () => {
    if (activeSocket && !activeSocket.destroyed) {
      sendPresenceFrame(false, presenceDetails, presenceState)
    }
    presenceEnabled = false
    saveAutoPreference(false)
    disconnectSocket()
    return snapshot()
  })
}
