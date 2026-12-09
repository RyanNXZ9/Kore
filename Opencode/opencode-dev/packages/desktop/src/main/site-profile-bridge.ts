import { BrowserWindow, ipcMain, session, shell } from "electron"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"

const SITE_ORIGIN = "https://kore-plugins.vercel.app"
const SITE_PARTITION = "persist:kore-site"

export interface KoreSiteBadge {
  id: string
  name: string
  metric: string
  threshold: number
  level?: number
  unlock?: string
  description: string
  tone: string
  earned: boolean
  progress: number
}

export interface KoreSitePlugin {
  id: string
  name: string
  description: string
  category: string
  repo: string
  likes: number
}

export interface KoreSiteProfilePayload {
  profile: {
    id: string
    username: string
    name: string
    avatar: string
    joinedAt?: string
    banner?: string | null
    nameColor?: string | null
    owner?: boolean
  }
  plugins: KoreSitePlugin[]
  pluginCount: number
  likesReceived: number
  followerCount: number
  following?: boolean
  usage?: {
    tokens?: {
      input?: number
      output?: number
      reasoning?: number
      cache?: { read?: number; write?: number }
    }
    total: number
    syncedAt?: string | null
    source?: string
  }
  badges?: {
    owner?: boolean
    catalog: KoreSiteBadge[]
    unlocks?: Record<string, boolean>
    tokenBadge?: KoreSiteBadge | null
    nextTokenBadge?: KoreSiteBadge | null
  }
}

export interface KoreSiteProfileSnapshot {
  loggedIn: boolean
  authenticated: boolean
  profileId: string | null
  profileUrl: string | null
  data: KoreSiteProfilePayload | null
  cancelled?: boolean
  error?: string
}

interface StoredSiteProfile {
  profileId?: string
  linkedAt?: string
}

function getStateFilePath(): string {
  const localAppData = process.env.LOCALAPPDATA || process.env.APPDATA || process.cwd()
  return path.join(localAppData, "Kore", "site_profile.json")
}

function readStoredState(): StoredSiteProfile {
  try {
    const file = getStateFilePath()
    if (!existsSync(file)) return {}
    const parsed = JSON.parse(readFileSync(file, "utf8")) as StoredSiteProfile
    return parsed && typeof parsed === "object" ? parsed : {}
  } catch {
    return {}
  }
}

function writeStoredState(state: StoredSiteProfile): void {
  const file = getStateFilePath()
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(state, null, 2), "utf8")
}

function clearStoredState(): void {
  try {
    const file = getStateFilePath()
    if (existsSync(file)) rmSync(file, { force: true })
  } catch {
    // ignore
  }
}

function extractProfileId(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const urlMatch = trimmed.match(/\/u\/([a-zA-Z0-9_-]{6,80})(?:[/?#]|$)/)
  if (urlMatch?.[1]) return urlMatch[1]
  if (/^[a-zA-Z0-9_-]{6,80}$/.test(trimmed)) return trimmed
  return null
}

function getSiteSession() {
  return session.fromPartition(SITE_PARTITION)
}

async function fetchSessionUser(): Promise<{ id: string; username?: string; name?: string; avatar?: string } | null> {
  try {
    const sess = getSiteSession()
    const res = await sess.fetch(`${SITE_ORIGIN}/api/auth/session`, {
      method: "GET",
      cache: "no-store",
    })
    if (!res.ok) return null
    const json = (await res.json()) as { user?: { id?: string; username?: string; name?: string; avatar?: string } | null }
    if (json?.user?.id) {
      return {
        id: String(json.user.id),
        username: json.user.username,
        name: json.user.name,
        avatar: json.user.avatar,
      }
    }
    return null
  } catch {
    return null
  }
}

async function fetchPublicProfile(profileId: string): Promise<KoreSiteProfilePayload> {
  const sess = getSiteSession()
  const res = await sess.fetch(`${SITE_ORIGIN}/api/profiles/${encodeURIComponent(profileId)}`, {
    method: "GET",
    cache: "no-store",
  })
  const text = await res.text()
  let parsed: unknown = null
  try {
    parsed = JSON.parse(text)
  } catch {
    // non-json response
  }
  if (!res.ok) {
    const errMsg =
      parsed && typeof parsed === "object" && "error" in parsed && typeof (parsed as { error?: unknown }).error === "string"
        ? (parsed as { error: string }).error
        : `Perfil não encontrado (HTTP ${res.status}).`
    throw new Error(errMsg)
  }
  if (!parsed || typeof parsed !== "object" || !("profile" in parsed)) {
    throw new Error("Resposta inválida do servidor de perfis da Kore.")
  }
  return parsed as KoreSiteProfilePayload
}

async function getCurrentStatus(): Promise<KoreSiteProfileSnapshot> {
  const sessionUser = await fetchSessionUser()
  const stored = readStoredState()
  const profileId = sessionUser?.id || stored.profileId || null

  if (sessionUser?.id && stored.profileId !== sessionUser.id) {
    writeStoredState({ profileId: sessionUser.id, linkedAt: new Date().toISOString() })
  }

  if (!profileId) {
    return {
      loggedIn: false,
      authenticated: false,
      profileId: null,
      profileUrl: null,
      data: null,
    }
  }

  try {
    const data = await fetchPublicProfile(profileId)
    return {
      loggedIn: true,
      authenticated: Boolean(sessionUser?.id),
      profileId,
      profileUrl: `${SITE_ORIGIN}/u/${profileId}`,
      data,
    }
  } catch (err) {
    return {
      loggedIn: false,
      authenticated: Boolean(sessionUser?.id),
      profileId,
      profileUrl: `${SITE_ORIGIN}/u/${profileId}`,
      data: null,
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

async function loginWithSiteWindow(): Promise<KoreSiteProfileSnapshot> {
  const existing = await fetchSessionUser()
  if (existing?.id) {
    writeStoredState({ profileId: existing.id, linkedAt: new Date().toISOString() })
    return getCurrentStatus()
  }

  return new Promise<KoreSiteProfileSnapshot>((resolve) => {
    let settled = false
    const finish = (snap: KoreSiteProfileSnapshot) => {
      if (settled) return
      settled = true
      try {
        if (!win.isDestroyed()) win.close()
      } catch {
        // ignore
      }
      resolve(snap)
    }

    const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const win = new BrowserWindow({
      width: 520,
      height: 760,
      title: "Entrar na Kore",
      parent: parent ?? undefined,
      modal: false,
      autoHideMenuBar: true,
      backgroundColor: "#0c1116",
      webPreferences: {
        partition: SITE_PARTITION,
        nodeIntegration: false,
        contextIsolation: true,
      },
    })

    const checkAuth = async () => {
      if (settled || win.isDestroyed()) return
      const currentUrl = win.webContents.getURL()
      if (!currentUrl.startsWith(SITE_ORIGIN)) return
      const user = await fetchSessionUser()
      if (user?.id) {
        writeStoredState({ profileId: user.id, linkedAt: new Date().toISOString() })
        const snap = await getCurrentStatus()
        finish(snap)
      }
    }

    win.webContents.on("did-navigate", () => {
      void checkAuth()
    })
    win.webContents.on("did-finish-load", () => {
      void checkAuth()
    })
    win.webContents.on("did-fail-load", (_ev, code, desc) => {
      if (code === -3) return // ERR_ABORTED on redirect
      finish({
        loggedIn: false,
        authenticated: false,
        profileId: null,
        profileUrl: null,
        data: null,
        error: `Falha ao abrir página de login: ${desc}`,
      })
    })
    win.on("closed", () => {
      if (!settled) {
        void getCurrentStatus().then((snap) => {
          if (snap.loggedIn) {
            settled = true
            resolve(snap)
          } else {
            settled = true
            resolve({ ...snap, cancelled: true })
          }
        })
      }
    })

    void win.loadURL(`${SITE_ORIGIN}/api/auth/discord?next=profile`)
  })
}

async function linkProfileByInput(input: string): Promise<KoreSiteProfileSnapshot> {
  const id = extractProfileId(input)
  if (!id) {
    return {
      loggedIn: false,
      authenticated: false,
      profileId: null,
      profileUrl: null,
      data: null,
      error: "Cole o link do seu perfil (https://kore-plugins.vercel.app/u/...) ou o ID do perfil.",
    }
  }
  try {
    const data = await fetchPublicProfile(id)
    writeStoredState({ profileId: data.profile.id, linkedAt: new Date().toISOString() })
    const sessionUser = await fetchSessionUser()
    return {
      loggedIn: true,
      authenticated: Boolean(sessionUser?.id && sessionUser.id === data.profile.id),
      profileId: data.profile.id,
      profileUrl: `${SITE_ORIGIN}/u/${data.profile.id}`,
      data,
    }
  } catch (err) {
    return {
      loggedIn: false,
      authenticated: false,
      profileId: null,
      profileUrl: null,
      data: null,
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

async function logoutSiteProfile(): Promise<KoreSiteProfileSnapshot> {
  try {
    const sess = getSiteSession()
    await sess.fetch(`${SITE_ORIGIN}/api/auth/session`, { method: "DELETE" }).catch(() => {})
    const cookies = await sess.cookies.get({ url: SITE_ORIGIN }).catch(() => [])
    for (const c of cookies) {
      await sess.cookies.remove(SITE_ORIGIN, c.name).catch(() => {})
    }
  } catch {
    // ignore
  }
  clearStoredState()
  return {
    loggedIn: false,
    authenticated: false,
    profileId: null,
    profileUrl: null,
    data: null,
  }
}

export function registerSiteProfileBridgeHandlers() {
  ipcMain.handle("kore:site-profile-status", async () => getCurrentStatus())
  ipcMain.handle("kore:site-profile-login", async () => loginWithSiteWindow())
  ipcMain.handle("kore:site-profile-link", async (_event, input: string) => linkProfileByInput(String(input || "")))
  ipcMain.handle("kore:site-profile-logout", async () => logoutSiteProfile())
  ipcMain.handle("kore:site-profile-open", async (_event, profileId?: string) => {
    const clean = profileId ? extractProfileId(String(profileId)) : null
    const target = clean ? `${SITE_ORIGIN}/u/${clean}` : SITE_ORIGIN
    await shell.openExternal(target)
    return { ok: true, url: target }
  })
}
