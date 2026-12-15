import catalog from "./studio-mcp.json"
import type { ServerCtx } from "@/runtime/server/runtime"
export type Connector = { id: string; name: string; url?: string; command?: string[]; category: string; source: string }
export const registry: Connector[] = catalog.map((row) => ({
  ...row,
  id: "mcp-" + row.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
}))
export function configured(rows: any[]): Connector[] {
  return rows
    .filter((s) => !s.builtin && !registry.some((r) => r.id === s.id))
    .map((s) => ({
      id: s.id,
      name: s.name,
      url: s.url,
      category: "Personalizados",
      source: "Kore",
      command: s.command ? [s.command, ...(s.args ?? [])] : undefined,
    }))
}
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))
export async function authorize(
  ctx: ServerCtx,
  directory: string,
  entry: Connector,
  ui: {
    open: (url: string) => void
    progress: (s: string) => void
    paste: (instructions: string) => Promise<string>
    signal: AbortSignal
  },
  token?: string,
  client?: { client_id: string; client_secret?: string },
) {
  const api = ctx.sdk.api,
    location = { directory },
    server = entry.id,
    options = { signal: ui.signal }
  const read = async () => (await api.mcp.list({ location }, options)).data.find((s) => s.name === server)
  const config = entry.url
    ? {
        type: "remote" as const,
        url: entry.url,
        ...(client ? { oauth: client } : {}),
        ...(token ? { headers: { Authorization: "Bearer " + token }, oauth: false as const } : {}),
      }
    : { type: "local" as const, command: entry.command! }
  if (entry.url && !/^https:\/\//i.test(entry.url) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(entry.url))
    throw Error("O servidor precisa de HTTPS ou endereço local.")
  ui.progress("Conectando…")
  let current = await read()
  if (client || token || !current || current.status.status === "disabled" || current.status.status === "failed") {
    try {
      await api.experimental.mcp.add({ server, location, config }, options)
    } catch (err) {
      current = await read()
      if (!current || !["needs_auth", "pending", "connected"].includes(current.status.status)) throw err
    }
    current = await read()
  }
  async function settled() {
    for (let i = 0; i < 75; i++) {
      ui.signal.throwIfAborted()
      const state = await read()
      if (state && state.status.status !== "pending") return state
      await sleep(400)
    }
    throw Error("O MCP não respondeu dentro de 30 segundos.")
  }
  if (!current || current.status.status === "pending") current = await settled()
  if (current.status.status === "disabled") {
    await api.experimental.mcp.connect({ server, location }, options)
    current = await settled()
  }
  if (current.status.status === "needs_auth") {
    const integrationID = current.integrationID
    if (!integrationID) throw Error(current.status.error || "O servidor não informou um método de login.")
    const integration = await api.integration.get({ integrationID, location }, options)
    const method = integration.data.methods.find((m) => m.type === "oauth" && !m.form?.length)
    if (!method || method.type !== "oauth")
      throw Error("O serviço exige cadastro de aplicativo ou uma chave de acesso.")
    const started = (
      await api.integration.oauth.connect({ integrationID, methodID: method.id, location }, options).catch((err) => {
        if (/dynamic client registration/i.test(String(err)))
          throw Error(
            entry.name +
              " exige um aplicativo OAuth registrado. Use Credenciais para informar seu cliente ou um token de acesso compatível.",
          )
        throw err
      })
    ).data
    const attempt = { integrationID, attemptID: started.attemptID, location }
    try {
      const url = new URL(started.url)
      if (url.protocol !== "https:" || url.username || url.password) throw Error("Endereço de autorização inválido.")
      ui.progress("Autorize em " + url.hostname)
      await ui.open(url.href)
      // "paste" is also offered as an optional fallback for automatic loopback redirects.
      if (started.mode === "code") {
        const code = await ui.paste(started.instructions)
        if (!code) throw Error("Autorização cancelada.")
        await api.integration.oauth.complete({ ...attempt, code }, options)
      }
      let pasted: string | undefined
      if (started.mode === "auto" && started.paste) {
        void ui.paste("Se o retorno automático falhar, cole aqui a URL completa do redirecionamento.").then(
          value => { pasted = value.trim() },
          () => { pasted = "" },
        )
      }
      for (;;) {
        ui.signal.throwIfAborted()
        const status = (await api.integration.oauth.status(attempt, options)).data
        if (status.status === "complete") break
        if (status.status === "failed") throw Error(status.message)
        if (status.status === "expired" || Date.now() > started.time.expires) throw Error("Autorização expirada.")
        if (pasted) {
          await api.integration.oauth.complete({ ...attempt, code: pasted }, options)
          pasted = undefined
        } else await sleep(1000)
      }
    } catch (error) {
      await api.integration.oauth.cancel(attempt).catch(() => {})
      throw error
    }
    // The credential event may already have restored the connection.
    current = await settled()
    if (current.status.status !== "connected") {
      await api.experimental.mcp.connect({ server, location }, options)
      current = await settled()
    }
  }
  if (current.status.status !== "connected")
    throw Error("error" in current.status ? current.status.error : "Sem conexão ativa.")
  ctx.data.location.mcp.server.invalidate(location)
  ctx.data.location.mcp.resource.invalidate(location)
  await ctx.data.location.mcp.server.sync(location)
  return current.status
}
