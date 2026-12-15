import { createHash, randomBytes } from "node:crypto"
import { createServer } from "node:http"
import type { AccountQuery } from "@opencode/util/kore-connectors"
export type GoogleApp = { client_id: string; client_secret?: string }
export type GoogleGrant = { app: GoogleApp; refresh: string; access: string; expires: number }
const scopes = { google: "gmail.readonly", calendar: "calendar.events.readonly", youtube: "youtube.readonly" }
type Service = keyof typeof scopes
async function exchange(app: GoogleApp, params: Record<string, string>, old?: string) {
  const body = new URLSearchParams({ ...params, client_id: app.client_id })
  if (app.client_secret) body.set("client_secret", app.client_secret)
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    redirect: "error",
    body,
    signal: AbortSignal.timeout(20000),
  })
  if (!response.ok) {
    const failure = await response.json().catch(() => null) as { error?: string } | null
    if (failure?.error === "invalid_grant") throw Error("Autorização do Google expirada ou revogada. Reconecte a conta.")
    if (failure?.error === "invalid_client") throw Error("O Google recusou a identificação do Kore. Verifique a versão do aplicativo.")
    throw Error("O Google não autorizou o acesso. Tente conectar novamente.")
  }
  const data = (await response.json()) as { refresh_token?: string; access_token: string; expires_in: number }
  const refresh = data.refresh_token || old
  if (!refresh || !data.access_token) throw Error("O Google não concedeu acesso offline.")
  return { app, refresh, access: data.access_token, expires: Date.now() + data.expires_in * 1000 }
}
export async function googleLogin(service: Service, app: GoogleApp, open: (url: string) => Promise<void>) {
  if (!/^[a-z0-9-]+\.apps\.googleusercontent\.com$/i.test(app.client_id))
    throw Error("O Google não reconhece a configuração de login desta versão do Kore.")
  const verifier = randomBytes(48).toString("base64url")
  const state = randomBytes(32).toString("base64url")
  const challenge = createHash("sha256").update(verifier).digest("base64url")
  const server = createServer()
  await new Promise<void>((ok, no) => {
    server.once("error", no)
    server.listen(0, "127.0.0.1", ok)
  })
  const address = server.address()
  if (!address || typeof address === "string") throw Error("Retorno OAuth indisponível.")
  const redirect = "http://127.0.0.1:" + address.port + "/"
  try {
    const code = await new Promise<string>((ok, no) => {
      const timer = setTimeout(() => no(Error("Tempo de autorização esgotado.")), 240000)
      server.once("close", () => clearTimeout(timer))
      server.on("request", (req, res) => {
        let url: URL
        try {
          url = new URL(req.url || "/", redirect)
        } catch {
          res.writeHead(400).end()
          return
        }
        if (
          req.method !== "GET" ||
          req.headers.host !== new URL(redirect).host ||
          url.pathname !== "/" ||
          url.searchParams.get("state") !== state
        ) {
          res.writeHead(400).end()
          return
        }
        const value = url.searchParams.get("code")
        res.writeHead(200, {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
          Connection: "close",
        })
        res.end(value ? "Volte ao Kore para conferir a conexão." : "Acesso cancelado.")
        if (value) ok(value)
        else no(Error("Acesso cancelado."))
      })
      const auth = new URLSearchParams({
        client_id: app.client_id,
        redirect_uri: redirect,
        response_type: "code",
        scope: "https://www.googleapis.com/auth/" + scopes[service],
        access_type: "offline",
        prompt: "select_account consent",
        state,
        code_challenge: challenge,
        code_challenge_method: "S256",
      })
      void open("https://accounts.google.com/o/oauth2/v2/auth?" + auth).catch(no)
    })
    return await exchange(app, {
      grant_type: "authorization_code",
      redirect_uri: redirect,
      code,
      code_verifier: verifier,
    })
  } finally {
    server.close()
    server.closeIdleConnections()
  }
}
export async function googleRead(
  service: Service,
  grant: GoogleGrant,
  q: AccountQuery,
  save: (g: GoogleGrant) => void,
) {
  async function get(path: string, params: Record<string, string> = {}): Promise<any> {
    const url =
      "https://" +
      (service === "google"
        ? "gmail.googleapis.com/gmail/v1/users/me/"
        : service === "youtube"
          ? "www.googleapis.com/youtube/v3/"
          : "www.googleapis.com/calendar/v3/") +
      path +
      "?" +
      new URLSearchParams(params)
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt || grant.expires < Date.now() + 60000) {
        grant = await exchange(grant.app, { grant_type: "refresh_token", refresh_token: grant.refresh }, grant.refresh)
        save(grant)
      }
      const res = await fetch(url, {
        headers: { Authorization: "Bearer " + grant.access },
        redirect: "error",
        signal: AbortSignal.timeout(20000),
      })
      if (res.status === 401 && !attempt) continue
      if (!res.ok)
        throw Error(
          "Google API " + res.status + ". Verifique se a API está habilitada, as permissões e o ID consultado.",
        )
      return res.json()
    }
  }
  const page: Record<string, string> = { maxResults: String(Math.min(50, Math.max(1, q.limit || 15))) }
  if (q.page) page.pageToken = q.page
  if (service === "calendar") {
    return get("calendars/primary/events", {
      ...page,
      singleEvents: "true",
      orderBy: "startTime",
      timeMin: q.start || new Date().toISOString(),
      ...(q.end ? { timeMax: q.end } : {}),
      ...(q.query ? { q: q.query } : {}),
    })
  }
  if (service === "youtube") {
    const channel = await get("channels", { part: "id,snippet,contentDetails,statistics,status", mine: "true" })
    if (q.action === "videos") {
      const playlistId = channel.items?.[0]?.contentDetails?.relatedPlaylists?.uploads
      if (!playlistId) throw Error("A conta não possui um canal com uploads.")
      const uploads = await get("playlistItems", { ...page, playlistId, part: "snippet,contentDetails,status" })
      const ids = uploads.items.map((v: any) => v.contentDetails.videoId).join(",")
      const videos = ids
        ? await get("videos", { id: ids, part: "snippet,statistics,contentDetails,status" })
        : { items: [] }
      return { items: videos.items, nextPageToken: uploads.nextPageToken }
    }
    if (q.action === "playlists")
      return get("playlists", { ...page, mine: "true", part: "snippet,contentDetails,status" })
    return channel
  }
  if (q.action === "profile") return get("profile")
  if (!q.id) {
    const list = await get("messages", {
      ...page,
      q: [q.query, q.from ? "from:" + q.from : ""].filter(Boolean).join(" "),
    })
    const messages = []
    for (let i = 0; i < (list.messages?.length || 0); i += 5) {
      messages.push(
        ...(await Promise.all(
          list.messages.slice(i, i + 5).map(async ({ id }: { id: string }) => {
            const msg = await get("messages/" + encodeURIComponent(id), { format: "metadata" })
            return { ...headers(msg), snippet: msg.snippet }
          }),
        )),
      )
    }
    return { messages, nextPageToken: list.nextPageToken }
  }
  const path = "messages/" + encodeURIComponent(q.id)
  const msg = await get(path, { format: "full" })
  const attachments: Array<{ filename: string; mimeType: string; size: number }> = []
  async function body(part: any): Promise<string> {
    if (!part) return ""
    if (part.filename) {
      attachments.push({ filename: part.filename, mimeType: part.mimeType, size: part.body?.size })
      return ""
    }
    if (part.parts?.length) {
      const alternatives = part.mimeType === "multipart/alternative"
      const parts = alternatives
        ? [part.parts.find((p: any) => p.mimeType === "text/plain") || part.parts.at(-1)]
        : part.parts
      return (await Promise.all(parts.map(body))).filter(Boolean).join("\n")
    }
    if (!["text/plain", "text/html"].includes(part.mimeType)) return ""
    const payload = part.body?.attachmentId
      ? await get(path + "/attachments/" + encodeURIComponent(part.body.attachmentId))
      : part.body
    return Buffer.from(payload?.data || "", "base64url").toString("utf8")
  }
  return { ...headers(msg), body: await body(msg.payload), attachments }
}
function headers(msg: any) {
  const field = (k: string) => msg.payload?.headers?.find((h: any) => h.name.toLowerCase() === k)?.value || ""
  return {
    id: msg.id,
    threadId: msg.threadId,
    from: field("from"),
    to: field("to"),
    cc: field("cc"),
    subject: field("subject"),
    date: field("date"),
    read: !msg.labelIds?.includes("UNREAD"),
  }
}
