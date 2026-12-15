import { app, BrowserWindow, ipcMain, session, type Session } from "electron"
import { createHash, randomUUID } from "node:crypto"
import { existsSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { updateProviders } from "./kore-ai"
import { chatURL, providerID } from "./skynet-chat"
import { serveSkynet } from "./skynet-server"

const origin = "https://skynetchat.net"
let active: Awaited<ReturnType<typeof serveSkynet>> | undefined
let login: BrowserWindow | undefined
let generation = 0
let guest = randomUUID()
let context: { storage: Session; flag?: string } | undefined
function unregister() {
  active?.close()
  active = undefined
  updateProviders((providers) => {
    if (providers[providerID]?.name === "SKYNETchat") delete providers[providerID]
  })
}

export function closeSkynet() {
  generation++
  login?.destroy()
  login = undefined
  context = undefined
  guest = randomUUID()
  try {
    unregister()
  } catch {
    console.warn("Falha ao remover o provedor Skynet.")
  }
}

// Authentication only. The provider never reads the access code or exports cookies.
async function authenticate(storage: Session, register: boolean) {
  const win = new BrowserWindow({
    width: 520,
    height: 740,
    title: "Kore · Acesso ao SKYNETchat",
    autoHideMenuBar: true,
    webPreferences: {
      session: storage,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  })
  login = win
  const wc = win.webContents
  wc.setWindowOpenHandler(() => ({ action: "deny" }))
  wc.on("will-navigate", (event, url) => {
    if (new URL(url).origin !== origin) event.preventDefault()
  })
  wc.on("will-redirect", (event, url) => {
    if (new URL(url).origin !== origin) event.preventDefault()
  })
  return new Promise<boolean>((resolve) => {
    let success = false,
      checking = false
    const timer = setInterval(async () => {
      if (checking || wc.isDestroyed() || wc.isLoading()) return
      checking = true
      try {
        const url = new URL(wc.getURL())
        if (url.origin !== origin || url.pathname !== "/") return
        const ready = await wc.executeJavaScriptInIsolatedWorld(1101, [
          {
            code: `Boolean(document.querySelector('textarea[aria-label="Mensagem"]') && !document.querySelector('button[aria-label="Fazer login"],input[type=password]'))`,
          },
        ])
        if (!ready || wc.isDestroyed() || wc.getURL() !== url.href) return
        success = true
        win.destroy()
      } catch {
        /* Navigation can replace the document during authentication. */
      } finally {
        checking = false
      }
    }, 700)
    win.once("closed", () => {
      clearInterval(timer)
      if (login === win) login = undefined
      resolve(success)
    })
    void wc.loadURL(origin + (register ? "/sign-up" : "/login")).catch(() => {
      if (!win.isDestroyed()) win.destroy()
    })
  })
}

export function registerSkynet(fetchSessionUser: () => Promise<{ id: string } | null>) {
  let pending = Promise.resolve()
  async function perform(action: string, ticket: number) {
    if (ticket !== generation) return { connected: false }
    if (!context) {
      const user = await fetchSessionUser()
      if (ticket !== generation) return { connected: false }
      const key = user?.id ? createHash("sha256").update(user.id).digest("hex") : guest
      const storage = session.fromPartition(user?.id ? "persist:kore-sky-" + key : "sky-guest-" + key)
      storage.setPermissionCheckHandler(() => false)
      storage.setPermissionRequestHandler((_wc, _perm, done) => done(false))
      context = { storage, flag: user?.id ? join(app.getPath("userData"), "skynet-" + key + ".enabled") : undefined }
    }
    const { storage, flag } = context
    if (action === "disconnect") {
      unregister()
      if (flag) rmSync(flag, { force: true })
      await storage.clearStorageData()
      await storage.clearCache()
      return { connected: false }
    }
    if (action === "login" || action === "register") {
      if (!(await authenticate(storage, action === "register")) || ticket !== generation)
        return { connected: !!active, error: "Acesso cancelado ou não confirmado." }
      await storage.cookies.flushStore()
    } else if (action !== "status" || active || !flag || !existsSync(flag))
      return { connected: !!active, temporary: !flag }
    if (ticket !== generation) return { connected: false }
    if (!active) {
      const adapter = await serveSkynet((body, signal) =>
        storage.fetch(chatURL, {
          method: "POST",
          credentials: "include",
          redirect: "error",
          signal,
          cache: "no-store",
          headers: { "Content-Type": "application/json", Accept: "text/event-stream", Origin: origin },
          body,
        }),
      )
      if (ticket !== generation) {
        adapter.close()
        return { connected: false }
      }
      try {
        updateProviders((providers) => {
          if (providers[providerID] && providers[providerID].name !== "SKYNETchat") throw Error("Conflito de provedor.")
          providers[providerID] = adapter.config
        })
        active = adapter
      } catch (err) {
        adapter.close()
        throw err
      }
    }
    if (flag) writeFileSync(flag, "1", { mode: 0o600 })
    return { connected: true, temporary: !flag }
  }
  function enqueue(action: string) {
    const ticket = generation
    const next = pending
      .then(() => perform(action, ticket))
      .catch(() => ({ connected: !!active, error: "Não foi possível configurar o SKYNETchat." }))
    pending = next.then(() => {})
    return next
  }
  ipcMain.handle("kore:sky", (_, action: string) => enqueue(action))
  app.once("before-quit", closeSkynet)
  // Clear a stale loopback address left by an interrupted desktop session.
  try {
    unregister()
  } catch {
    console.warn("Configuração de provedores indisponível.")
  }
  void enqueue("status")
}
