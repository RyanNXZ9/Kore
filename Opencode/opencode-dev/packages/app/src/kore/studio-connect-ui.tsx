import { For, Show, createSignal as signal, createMemo, onMount, onCleanup } from "solid-js"
import { usePlatform } from "@/runtime/platform/platform"
import type { ServerCtx } from "@/runtime/server/runtime"
import { getKoreBridge } from "./api"
import { authorize, configured, registry, type Connector } from "./studio-connect"

export function StudioConnect(p: {
  context: () => ServerCtx
  directory: string
  initial?: { connect?: string; disable?: boolean }
}) {
  const bridge = getKoreBridge()!,
    platform = usePlatform()
  const [rows, update] = signal<any[]>([]),
    [search, query] = signal(""),
    [cat, group] = signal("")
  const [state, states] = signal<Record<string, string>>({}),
    [busy, select] = signal(""),
    [msg, say] = signal("")
  const [secret, key] = signal(""),
    [paste, request] = signal(""),
    [url, show] = signal("")
  const all = createMemo(() => [...registry, ...configured(rows())])
  const entries = () =>
    all().filter(
      (m) =>
        (!cat() || cat() === m.category) &&
        (m.name + " " + m.source).toLowerCase().includes(search().trim().toLowerCase()),
    )
  const enabled = (id: string) => rows().some((r) => r.id === id && r.enabled)
  const location = { directory: p.directory }
  let ctrl: AbortController | undefined,
    reply: (s: string) => void = () => {}
  const cancel = () => {
    ctrl?.abort()
    reply("")
  }
  onCleanup(cancel)
  const fail = (err: unknown) => say(err instanceof Error ? err.message : String(err))
  const refresh = async () => {
    update((await bridge.connectorsGet!()).mcpServers as any[])
    const list = await p.context().sdk.api.mcp.list({ location })
    states(Object.fromEntries(list.data.map((s) => [s.name, s.status.status])))
  }
  const persist = async (m: Connector, enabled: boolean) => {
    const servers = (await bridge.connectorsGet!()).mcpServers as any[]
    const row = {
      id: m.id,
      name: m.name,
      description: m.url || m.name,
      category: "custom",
      builtin: false,
      enabled,
      transport: m.url ? "http" : "stdio",
      url: m.url,
      command: m.command?.[0],
      args: m.command?.slice(1),
    }
    await bridge.connectorsSave!({ mcpServers: [...servers.filter((s) => s.id !== m.id), row] })
  }
  async function start(
    m: Connector,
    disable = false,
    token?: string,
    client?: { client_id: string; client_secret?: string },
  ) {
    if (busy()) return
    ctrl = new AbortController()
    select(m.id)
    key("")
    show("")
    say("")
    try {
      const ctx = p.context()
      if (disable) {
        const api = ctx.sdk.api.experimental.mcp,
          args = { location, server: m.id }
        if (state()[m.id]) {
          await api.disconnect(args)
          await api.remove(args).catch(() => {})
        }
        await persist(m, false)
        say(m.name + " desativado.")
      } else {
        await authorize(
          ctx,
          p.directory,
          m,
          {
            signal: ctrl.signal,
            open: (u) => {
              show(u)
              return platform.openExternal(u)
            },
            progress: (t) => say(m.name + " · " + t),
            paste: (s) =>
              new Promise((resolve) => {
                request(s || "Cole o código de autorização.")
                reply = resolve
              }),
          },
          token,
          client,
        )
        if (!token && !client) await persist(m, true)
        say(
          m.name +
            (token || client
              ? " conectado nesta sessão."
              : " conectado. Configuração salva para o Kore e agentes ACP locais."),
        )
      }
    } catch (err) {
      if (ctrl.signal.aborted) say("Conexão cancelada.")
      else {
        fail(err)
        if (m.url && /aplicativo OAuth registrado|cadastro de aplicativo|chave de acesso|client registration|invalid_client|unauthorized|401/i.test(String(err))) key(m.id)
      }
    } finally {
      reply("")
      reply = () => {}
      request("")
      show("")
      select("")
      await refresh().catch(fail)
    }
  }
  onMount(
    () =>
      void refresh()
        .then(() => {
          const m = all().find((a) => a.id === p.initial?.connect)
          if (m) {
            query(m.name)
            void start(m, p.initial?.disable)
          }
        })
        .catch(fail),
  )
  return (
    <>
      <div class="ks-row ks-bar">
        <input
          class="ks-space"
          placeholder={"Buscar entre " + all().length + " conectores MCP"}
          onInput={(e) => query(e.currentTarget.value)}
          value={search()}
        />
        <select aria-label="Categoria" onChange={(e) => group(e.currentTarget.value)}>
          <option value="">Todas as categorias</option>
          <For each={[...new Set(all().map((m) => m.category))]}>{(c) => <option>{c}</option>}</For>
        </select>
        <button disabled={!!busy()} onClick={() => refresh().catch(fail)}>
          Atualizar
        </button>
      </div>
      <div class="ks-row ks-bar" role="status">
        <span>
          {msg() ||
            "O login abre no navegador quando o serviço oferece OAuth. Alguns serviços exigem token ou aplicativo instalado."}
        </span>
        <Show when={url()}>
          <button onClick={() => platform.openExternal(url())}>Reabrir login</button>
        </Show>
        <Show when={busy()}>
          <button onClick={cancel}>Cancelar</button>
        </Show>
      </div>
      <Show when={paste()}>
        <form
          class="ks-row ks-bar"
          onSubmit={(e) => {
            e.preventDefault()
            reply(String(new FormData(e.currentTarget).get("code") || ""))
            request("")
          }}
        >
          {paste()}
          <input type="password" name="code" required />
          <button>Confirmar</button>
        </form>
      </Show>
      <div class="ks-grid">
        <For each={entries()} fallback={<p>Nenhum conector encontrado.</p>}>
          {(m) => (
            <article>
              <small>
                {m.category} ·{" "}
                {state()[m.id] === "connected"
                  ? "Conectado"
                  : state()[m.id] === "needs_auth"
                    ? "Autorizar"
                    : state()[m.id] === "failed"
                      ? "Falha de conexão"
                      : enabled(m.id)
                        ? "Configurado"
                        : "Disponível"}
              </small>
              <h3>{m.name}</h3>
              <p>{m.url || m.command?.join(" ")}</p>
              <Show when={m.id === "mcp-shopify-dev"}>
                <small>
                  Documentação de desenvolvimento. Requer Node 20+ e baixa o pacote oficial pelo npx. Para pedidos, use
                  Contas &amp; MCP.
                </small>
              </Show>
              <Show when={m.id === "mcp-github" && state()[m.id] !== "connected"}>
                <small>
                  O MCP remoto pede credenciais próprias. Para acesso pelo Dot, também há login pelo GitHub CLI.
                </small>
                <button
                  disabled={!!busy()}
                  onClick={async () => {
                    select("gh")
                    say("GitHub CLI · Autorize no navegador com o código copiado.")
                    try {
                      const result = await bridge.connectAccount?.("github")
                      say(
                        result?.connected
                          ? "GitHub conectado em Contas do Kore para o Dot. O MCP remoto é separado."
                          : result?.error || "Confira o GitHub CLI.",
                      )
                    } catch (err) {
                      fail(err)
                    } finally {
                      select("")
                    }
                  }}
                >
                  Entrar no GitHub pelo Kore
                </button>
              </Show>
              <Show when={m.id === "mcp-docker"}>
                <small>Requer Docker Desktop com MCP Toolkit ativo.</small>
              </Show>
              <div class="ks-row">
                <Show when={enabled(m.id) || state()[m.id] === "connected"}>
                  <button disabled={!!busy()} onClick={() => start(m, true)}>
                    Desativar
                  </button>
                </Show>
                <Show when={state()[m.id] !== "connected"}>
                  <button class="primary" disabled={!!busy()} onClick={() => start(m)}>
                    {busy() === m.id ? "Conectando…" : "Conectar"}
                  </button>
                  <Show when={m.url}>
                    <button disabled={!!busy()} onClick={() => key(secret() === m.id ? "" : m.id)}>
                      Credenciais
                    </button>
                  </Show>
                </Show>
              </div>
              <Show when={secret() === m.id}>
                <form
                  class="ks-row"
                  onSubmit={(e) => {
                    e.preventDefault()
                    const t = String(new FormData(e.currentTarget).get("token") || "").trim()
                    if (t) void start(m, false, t)
                  }}
                >
                  <input
                    class="ks-space"
                    name="token"
                    type="password"
                    required
                    autocomplete="off"
                    placeholder="Bearer · só nesta sessão"
                  />
                  <button>Usar</button>
                </form>
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    const data = new FormData(e.currentTarget)
                    const client_id = String(data.get("client_id") || "").trim()
                    const client_secret = String(data.get("client_secret") || "").trim()
                    if (client_id)
                      void start(m, false, undefined, { client_id, client_secret: client_secret || undefined })
                  }}
                >
                  <small>Aplicativo OAuth próprio · configuração nesta sessão</small>
                  <input name="client_id" required autocomplete="off" placeholder="Client ID" />
                  <input
                    name="client_secret"
                    type="password"
                    autocomplete="off"
                    placeholder="Client secret, se exigido"
                  />
                  <button>Autorizar no navegador</button>
                </form>
              </Show>
            </article>
          )}
        </For>
      </div>
    </>
  )
}
