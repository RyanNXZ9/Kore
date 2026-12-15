import { BrowserWindow, ipcMain, session, shell } from "electron"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"

export const SITE_ORIGIN = "https://kore-plugins.vercel.app"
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

export function getSiteSession() {
  return session.fromPartition(SITE_PARTITION)
}

export async function fetchSessionUser(): Promise<{ id: string; username?: string; name?: string; avatar?: string } | null> {
  try {
    const sess = getSiteSession()
    const res = await sess.fetch(`${SITE_ORIGIN}/api/auth/session`, {
      signal: AbortSignal.timeout(8000),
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

async function loginWithSiteWindow(force=false): Promise<KoreSiteProfileSnapshot> {
  const existing = await fetchSessionUser()
  if (!force && existing?.id) {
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
      const location=new URL(currentUrl||"about:blank")
      if(location.origin!==SITE_ORIGIN||location.pathname!=="/auth/complete"||!location.searchParams.get("id"))return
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

let lastEarnedAchievements = 0
let lastAchievementListeners: Array<(earned: number) => void> = []

export function onAchievementsUpdated(cb: (earned: number) => void): () => void {
  lastAchievementListeners.push(cb)
  return () => {
    lastAchievementListeners = lastAchievementListeners.filter((fn) => fn !== cb)
  }
}

function notifyAchievements(snap: KoreSiteProfileSnapshot): number {
  const catalog = snap.data?.badges?.catalog
  const earned = Array.isArray(catalog) ? catalog.filter((b) => Boolean(b.earned)).length : 0
  if (earned !== lastEarnedAchievements) {
    lastEarnedAchievements = earned
    for (const cb of lastAchievementListeners) {
      try {
        cb(earned)
      } catch {
        // Ignore listener errors
      }
    }
  }
  return earned
}

export async function getEarnedAchievementCount(): Promise<number> {
  try {
    const snap = await getCurrentStatus()
    return notifyAchievements(snap)
  } catch {
    return lastEarnedAchievements
  }
}

export function registerSiteProfileBridgeHandlers(onSwitch: () => void = () => {}, onLogin: () => void = () => {}, usage:()=>Promise<number> = async()=>0) {
  ipcMain.handle("kore:site-profile-status", async ()=>{
    const snap=await getCurrentStatus()
    if(snap.authenticated&&snap.data?.badges){
      const total=await usage().catch(()=>0)
      if(Number.isSafeInteger(total)&&total>(snap.data.usage?.total??0)){
        const levels=snap.data.badges.catalog.filter(b=>b.metric==="tokens").sort((a,b)=>a.threshold-b.threshold)
        for(const badge of levels){
          badge.progress=total
          badge.earned=badge.earned||total>=badge.threshold
        }
        snap.data.usage={total,source:"device"}
        snap.data.badges.tokenBadge=levels.filter(b=>b.earned).at(-1)
        snap.data.badges.nextTokenBadge=levels.find(b=>!b.earned)
      }
    }
    notifyAchievements(snap)
    return snap
  })
  ipcMain.handle("kore:site-profile-login", async (_,force) => { onSwitch(); return loginWithSiteWindow(force===true).finally(onLogin) })
  ipcMain.handle("kore:site-profile-link", async (_event, input: string) => { onSwitch(); return linkProfileByInput(String(input || "")).finally(onLogin) })
  ipcMain.handle("kore:site-profile-logout", async () => { onSwitch(); return logoutSiteProfile() })
  ipcMain.handle("kore:site-profile-open", async (_event, profileId?: string) => {
    const clean = profileId ? extractProfileId(String(profileId)) : null
    const target = clean ? `${SITE_ORIGIN}/u/${clean}` : SITE_ORIGIN
    await shell.openExternal(target)
    return { ok: true, url: target }
  })
}
