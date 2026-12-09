// Native Discord Desktop IPC bridge (\\.\pipe\discord-ipc-0..9) without external dependencies.
// Performs the official binary handshake to read the signed-in Discord user (name, username, avatar)
// and optionally publishes Rich Presence ("Codando no Kore").
import { ipcMain } from "electron"
import { createConnection, type Socket } from "node:net"
import { randomUUID } from "node:crypto"

const DEFAULT_DISCORD_CLIENT_ID = "1579571586397380610"
const CONNECT_TIMEOUT_MS = 2500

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
  user: DiscordUserInfo | null
  error?: string
}

let activeSocket: Socket | null = null
let activeUser: DiscordUserInfo | null = null
let presenceEnabled = false
let presenceDetails = "Codando no Kore"
let presenceState = "OpenCode · Kore"
let sessionStartedAt = Math.floor(Date.now() / 1000)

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

function sendPresenceFrame(enabled: boolean, details: string, state: string): void {
  if (!activeSocket || activeSocket.destroyed) return
  const activity = enabled
    ? {
        details: details.trim().slice(0, 128) || "Codando no Kore",
        state: state.trim().slice(0, 128) || "OpenCode · Kore",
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
}): Promise<DiscordStatusSnapshot> {
  if (typeof opts?.details === "string" && opts.details.trim()) presenceDetails = opts.details.trim()
  if (typeof opts?.state === "string" && opts.state.trim()) presenceState = opts.state.trim()
  if (typeof opts?.presence === "boolean") presenceEnabled = opts.presence

  if (activeSocket && !activeSocket.destroyed && activeUser) {
    if (presenceEnabled) sendPresenceFrame(true, presenceDetails, presenceState)
    return snapshot()
  }

  disconnectSocket()
  for (let i = 0; i < 10; i++) {
    try {
      const { socket, user } = await tryPipe(i, DEFAULT_DISCORD_CLIENT_ID)
      activeSocket = socket
      activeUser = user
      sessionStartedAt = Math.floor(Date.now() / 1000)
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
    connected: false,
    presenceEnabled,
    details: presenceDetails,
    state: presenceState,
    user: null,
    error: "Discord Desktop não encontrado. Abra o Discord no PC e tente conectar novamente.",
  }
}

function snapshot(): DiscordStatusSnapshot {
  return {
    connected: Boolean(activeSocket && !activeSocket.destroyed && activeUser),
    presenceEnabled,
    details: presenceDetails,
    state: presenceState,
    user: activeUser,
  }
}

export function registerDiscordBridgeHandlers(): void {
  ipcMain.handle(
    "kore:discord-connect",
    async (_evt, opts?: { presence?: boolean; details?: string; state?: string }) => {
      return connectDiscord(opts)
    },
  )

  ipcMain.handle("kore:discord-status", async () => {
    if (activeSocket && !activeSocket.destroyed && activeUser) return snapshot()
    return connectDiscord()
  })

  ipcMain.handle(
    "kore:discord-presence",
    async (_evt, opts?: { enabled: boolean; details?: string; state?: string }) => {
      presenceEnabled = Boolean(opts?.enabled)
      if (typeof opts?.details === "string" && opts.details.trim()) presenceDetails = opts.details.trim()
      if (typeof opts?.state === "string" && opts.state.trim()) presenceState = opts.state.trim()
      if (!activeSocket || activeSocket.destroyed || !activeUser) {
        if (presenceEnabled) return connectDiscord({ presence: true, details: presenceDetails, state: presenceState })
        return snapshot()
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
    disconnectSocket()
    return snapshot()
  })
}
