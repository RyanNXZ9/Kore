import { dialog } from "electron"
import type { AuthenticationState, SignalDataTypeMap, WASocket, WAMessage } from "baileys"
import type { AccountQuery } from "@opencode/util/kore-connectors"
import { saveAccount } from "@opencode/util/kore-connectors"

type Vault = { read: () => string | undefined; write: (data: string | null) => void }
type Row = { chat: string; id: string; name: string; text: string; outgoing: boolean; timestamp: number }
let socket: WASocket | undefined
let online = false
let epoch = 0
let qr = ""
let pairing: ((error?: Error) => void) | undefined
let retry: ReturnType<typeof setTimeout> | undefined
let vault: Vault
const rows = new Map<string, Row>()
const chats = new Map<string, string>()
const address = /^\d{5,20}@(s\.whatsapp\.net|lid)$/

export function whatsappStatus() {
  return { qr, online, pairing: !!pairing }
}

function stop(clear: boolean) {
  epoch++
  clearTimeout(retry)
  const old = socket
  socket = undefined
  online = false
  qr = ""
  chats.clear()
  rows.clear()
  if (clear) {
    vault.write(null)
    saveAccount("whatsapp", null)
  }
  return old
}

export async function unlinkWhatsApp() {
  const old = stop(true)
  pairing?.(Error("Vinculação cancelada."))
  if (old) {
    try {
      await Promise.race([old.logout(), new Promise(resolve => setTimeout(resolve, 3000))])
    } catch {
      // A remotely unlinked device has already closed the transport.
    } finally {
      old.end(undefined)
    }
  }
}

export function startWhatsApp(storage: Vault) {
  vault = storage
  void connect(++epoch)
  return () => { stop(false)?.end(undefined) }
}

export async function pairWhatsApp() {
  if (online) return
  if (pairing) throw Error("Já existe um código aberto.")
  stop(false)?.end(undefined)
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      stop(true)?.end(undefined)
      pairing?.(Error("O QR expirou. Clique para tentar de novo."))
    }, 150000)
    pairing = error => {
      clearTimeout(timeout)
      pairing = undefined
      qr = ""
      if (error) reject(error)
      else resolve()
    }
    void connect(epoch)
  })
}

async function connect(version: number, attempt = 0) {
  if (version !== epoch) return
  try {
    const raw = vault.read()
    if (!raw && !pairing) return
    const { makeWASocket, initAuthCreds, BufferJSON, normalizeMessageContent, DisconnectReason, proto, Browsers } = await import("baileys")
    if (version !== epoch) return
    const data = raw ? JSON.parse(raw, BufferJSON.reviver) : { creds: initAuthCreds(), keys: {} }
    const persist = () => {
      if (version !== epoch) return
      try {
        vault.write(JSON.stringify(data, BufferJSON.replacer))
      } catch {
        stop(false)?.end(undefined)
        pairing?.(Error("Não foi possível guardar a sessão no cofre do sistema."))
      }
    }
    const auth: AuthenticationState = {
      creds: data.creds,
      keys: {
        get<T extends keyof SignalDataTypeMap>(type: T, ids: string[]) {
          const values: Record<string, SignalDataTypeMap[T]> = Object.create(null)
          for (const id of ids) {
            const value = data.keys[type + ":" + id]
            if (value != null) values[id] = type === "app-state-sync-key" ? proto.Message.AppStateSyncKeyData.fromObject(value) : value
          }
          return values
        },
        set(keys) {
          for (const [type, entries] of Object.entries(keys)) {
            for (const [id, value] of Object.entries(entries ?? {})) {
              const key = type + ":" + id
              if (value == null) delete data.keys[key]
              else data.keys[key] = value
            }
          }
          persist()
        },
      },
    }
    const quiet = () => {}
    const wa = makeWASocket({
      auth, markOnlineOnConnect: false, syncFullHistory: false,
      browser: Browsers.windows("Kore"),
      logger: { level: "silent", child() { return this }, trace: quiet, debug: quiet, info: quiet, warn: quiet, error: quiet },
    })
    socket = wa
    const current = () => version === epoch && wa === socket
    const remember = (messages: WAMessage[]) => {
      if (!current()) return
      for (const msg of messages) {
        const chat = msg.key.remoteJid
        const id = msg.key.id
        if (!chat || !address.test(chat) || !id || !msg.message) continue
        const content = normalizeMessageContent(msg.message)
        const text = content?.conversation || content?.extendedTextMessage?.text
        if (!text) continue
        const name = (!msg.key.fromMe && msg.pushName) || chats.get(chat) || chat.split("@")[0]
        chats.set(chat, name)
        rows.set(chat + ":" + id, { chat, id, name, text: text.slice(0, 8000), outgoing: !!msg.key.fromMe, timestamp: Number(msg.messageTimestamp) || 0 })
        if (rows.size > 1500) rows.delete(rows.keys().next().value!)
        if (chats.size > 1500) chats.delete(chats.keys().next().value!)
      }
    }
    wa.ev.on("creds.update", patch => {
      if (!current()) return
      Object.assign(data.creds, patch)
      persist()
    })
    wa.ev.on("messaging-history.set", ({ messages }) => remember(messages))
    wa.ev.on("messages.upsert", ({ messages }) => remember(messages))
    let qrVersion = 0
    wa.ev.on("connection.update", update => {
      if (!current()) return
      if (update.qr) {
        if (!pairing) {
          stop(true)?.end(undefined)
          return
        }
        const code = update.qr
        const request = ++qrVersion
        void import("qrcode").then(mod => mod.default.toDataURL(code, { width: 256, margin: 3 }))
          .then(url => { if (current() && pairing && !online && qrVersion === request) qr = url })
          .catch(() => { if (current()) void unlinkWhatsApp() })
      }
      if (update.connection === "open") {
        online = true
        attempt = 0
        persist()
        if (!current()) return
        try {
          saveAccount("whatsapp", [])
        } catch {
          stop(false)?.end(undefined)
          pairing?.(Error("Não foi possível salvar o vínculo do WhatsApp."))
          return
        }
        pairing?.()
      }
      if (update.connection !== "close") return
      online = false
      socket = undefined
      qr = ""
      const status = (update.lastDisconnect?.error as { output?: { statusCode?: number } })?.output?.statusCode
      if (status === DisconnectReason.loggedOut || status === DisconnectReason.badSession) {
        stop(true)
        pairing?.(Error("Aparelho desvinculado. Escaneie um novo QR."))
        return
      }
      if (status === DisconnectReason.connectionReplaced) {
        pairing?.(Error("Sessão aberta em outra instância. Feche-a antes de reconectar."))
        return
      }
      const delay = status === DisconnectReason.restartRequired ? 250 : Math.min(30000, 1200 * 2 ** Math.min(5, attempt))
      retry = setTimeout(() => void connect(version, attempt + 1), delay)
    })
  } catch {
    if (epoch !== version) return
    stop(false)?.end(undefined)
    pairing?.(Error("Falha ao iniciar o WhatsApp. Confira a rede e tente novamente."))
  }
}

export async function whatsappQuery(q: AccountQuery) {
  const wa = socket
  if (!wa || !online) throw Error("WhatsApp desconectado. Confira os aparelhos conectados no celular.")
  const action = q.action || "chats"
  if (action === "send") {
    const raw = (q.id || "").trim()
    const phone = raw.replace(/[+ ()-]/g, "")
    const jid = /^\d{8,15}$/.test(phone) ? phone + "@s.whatsapp.net" : raw
    const body = q.text?.trim()
    if (!address.test(jid) || (jid.endsWith("@lid") && !chats.has(jid)) || !body || body.length > 3000)
      throw Error("Informe o número com DDI e uma mensagem de até 3000 caracteres.")
    const answer = await dialog.showMessageBox({
      type: "question", title: "Kore · WhatsApp", message: "Enviar para " + jid + "?",
      detail: body, buttons: ["Cancelar", "Enviar mensagem"], defaultId: 0, cancelId: 0, noLink: true,
    })
    if (answer.response !== 1) throw Error("Envio cancelado.")
    if (socket !== wa || !online) throw Error("A conexão mudou. Tente novamente.")
    const result = await wa.sendMessage(jid, { text: body, linkPreview: null })
    if (!result?.key.id) throw Error("Envio não confirmado pelo WhatsApp.")
    return { id: result.key.id, chat: jid, sent: true }
  }
  if (action !== "chats" && action !== "messages") throw Error("Operação inválida.")
  const term = (q.query || "").toLocaleLowerCase()
  const limit = Math.max(1, Math.min(50, Math.floor(Number(q.limit) || 15)))
  const offset = Math.max(0, (Math.floor(Number(q.page) || 1) - 1) * limit)
  const seen = new Set<string>()
  const items = [...rows.values()].sort((a,b) => b.timestamp - a.timestamp).filter(row => {
    if (q.id && q.id !== row.chat) return false
    if (![row.chat, row.name, row.text].some(value => value.toLocaleLowerCase().includes(term))) return false
    if (action === "chats" && seen.has(row.chat)) return false
    seen.add(row.chat)
    return true
  })
  return { items: items.slice(offset, offset + limit), nextPage: offset + limit < items.length ? String(offset / limit + 2) : undefined, recentOnly: true }
}
