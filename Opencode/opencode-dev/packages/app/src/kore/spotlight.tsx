import { Library, sections } from "./library"
import { modelScore, sensitive } from "./commons"
import { ServerConnection, serverLabel, useServers } from "@/runtime/server/registry"
import { createEffect, createSignal, For, onCleanup, onMount, Show } from "solid-js"
import { Portal } from "solid-js/web"
import { Session } from "@opencode/schema/session"
import { SessionMessage } from "@opencode/schema/session-message"
import { useGlobal } from "@/runtime/server/runtime"
import { type Tab, useTabs } from "@/shell/tabs/tabs"
import { getKoreBridge, emitKoreToast } from "./api"
import { launchDevSuite } from "./dev-suite"
import { launchCreateStudio } from "./create-studio"
import "./spotlight.css"

export function KoreSpotlight(p: { current: () => Tab | undefined; search: () => void; settings: () => void }) {
  const servers = useServers()
  const [destination, target] = createSignal(""),
    [path, remoteDir] = createSignal("")
  const remote = () =>
    servers.visible.filter((c) => c.type === "http" && !/^(https?:\/\/)?(localhost|127\.|\[::1\])/i.test(c.http.url))
  const tabs = useTabs(),
    global = useGlobal()
  const [query, type] = createSignal(""),
    [busy, wait] = createSignal(false),
    [error, warn] = createSignal("")
  const [page, setPage] = createSignal("Buscar"),
    [result, setResult] = createSignal("")
  const [images, allowImages] = createSignal(false)
  const [clip, enable] = createSignal(false),
    [items, update] = createSignal<{ text: string; image?: string }[]>([])
  const [privateMode, privateOnly] = createSignal(false)
  let history = "",
    ticket = 0
  const [chart, setChart] = createSignal(false)
  const [research, track] = createSignal("")
  let generation = 0
  onCleanup(() => generation++)
  const [artifact, setArtifact] = createSignal<string | undefined>(),
    [preview, render] = createSignal(false)
  const [tokens, usage] = createSignal(Number(localStorage.getItem("kore.local.tokens")) || 0)
  const [price, rate] = createSignal(Number(localStorage.getItem("kore.local.price")) || 0)
  let modal!: HTMLDialogElement, input!: HTMLTextAreaElement
  function open(text = "") {
    if (modal.open) return
    window.dispatchEvent(new Event("kore:workflow-back"))
    type(text)
    warn("")
    setPage("Buscar")
    setResult("")
    modal.showModal()
    input.focus()
  }
  function close() {
    ticket++
    history = ""
    privateOnly(false)
    modal.close()
    type("")
    warn("")
    setResult("")
  }
  function capture(text: string, image?: string) {
    if ((image && !images()) || privateMode() || !clip() || !text.trim() || text.length > 16000 || sensitive(text))
      return
    update((old) => [{ text, image }, ...old.filter((i) => (image ? image !== i.image : text !== i.text))].slice(0, 20))
  }
  const [system, watch] = createSignal(false)
  createEffect(() => {
    const sample = getKoreBridge()?.clipboardSample
    if (!sample || !clip() || !system() || privateMode()) return
    const include = images()
    let end = false,
      first = true,
      pending = false,
      previous = ""
    const tick = async () => {
      if (end || pending) return
      pending = true
      try {
        const current = await sample(include)
        if (end) return
        const value = current?.image || current?.text || ""
        if (!first && current && previous !== value) capture(current.text, current.image)
        previous = current && !sensitive(current.text) ? value : ""
        first = false
      } catch {
        watch(false)
      } finally {
        pending = false
      }
    }
    void tick()
    const timer = setInterval(tick, 1200)
    onCleanup(() => {
      end = true
      clearInterval(timer)
    })
  })
  onMount(() => {
    const launch = (e:Event) => {
      open()
      const section=(e as CustomEvent).detail
      if([...sections,"Histórico","Cloud Workspace"].includes(section))setPage(section)
    }
    let lastKey = 0
    const toggle = () => {
      if (Date.now() - lastKey < 180) return
      lastKey = Date.now()
      modal.open ? close() : open(window.getSelection()?.toString().slice(0, 16000))
    }
    window.addEventListener("kore:spotlight-key", toggle)
    onCleanup(() => window.removeEventListener("kore:spotlight-key", toggle))
    const key = (e: KeyboardEvent) => {
      if (e.altKey && e.code === "Space" && !e.repeat) {
        e.preventDefault()
        toggle()
      }
    }
    const copy = (e: ClipboardEvent) => {
      if (!clip() || !e.isTrusted || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)
        return
      capture(window.getSelection()?.toString() || "")
    }
    const paste = (e: ClipboardEvent) => {
      if (!clip() || !e.isTrusted || (e.target instanceof HTMLInputElement && e.target.type === "password")) return
      const f = e.clipboardData?.files[0]
      if (f && images() && /^image\/(png|jpeg|webp)$/.test(f.type) && f.size < 1500000) {
        const reader = new FileReader()
        reader.onload = () => capture("Imagem", String(reader.result))
        reader.readAsDataURL(f)
      } else capture(e.clipboardData?.getData("text/plain") || "")
    }
    const file = (e: Event) => open((e as CustomEvent<string>).detail)
    window.addEventListener("keydown", key, true)
    window.addEventListener("copy", copy)
    window.addEventListener("paste", paste)
    window.addEventListener("kore:spotlight", launch)
    window.addEventListener("kore:file-question", file)
    onCleanup(() => {
      window.removeEventListener("keydown", key, true)
      window.removeEventListener("copy", copy)
      window.removeEventListener("paste", paste)
      window.removeEventListener("kore:spotlight", launch)
      window.removeEventListener("kore:file-question", file)
    })
  })
  async function ask(mode: string) {
    const idRequest = ticket
    const text = query().trim()
    if (!text || busy()) return
    wait(true)
    warn("")
    try {
      if (mode === "local") {
        privateOnly(true)
        const data = await getKoreBridge()?.privateQuery?.(
          (history ? history.slice(-14000) + "\n\nPergunta — " : "") + text,
        )
        if (!data) throw Error("Atualize o Kore Desktop.")
        if (!modal.open || idRequest !== ticket) return
        history = (history + "\nPergunta — " + text + "\nResposta — " + data.answer).slice(-14000)
        type("")
        setResult(data.answer)
        usage(tokens() + data.tokens)
        localStorage.setItem("kore.local.tokens", String(tokens()))
        return
      }
      if (mode === "cloud") {
        const connection = remote().find((c) => ServerConnection.key(c) === destination())
        if (!connection || !path().trim()) throw Error("Selecione o servidor e a pasta remota.")
        const server = ServerConnection.key(connection)
        const api = global.serverCtx(server)?.sdk.api
        if (!api) throw Error("Conecte o servidor nas configurações.")
        const directory = path().trim()
        const models = (await api.model.list({ location: { directory }, types: ["chat"] })).data.filter(
          (m) => m.enabled,
        )
        const best = models.sort((a, b) => modelScore(b, text) - modelScore(a, text))[0]
        if (!best) throw Error("Ative um modelo no servidor remoto.")
        if (!confirm("Executar em " + serverLabel(connection) + " com " + best.id + " na pasta " + directory + "?"))
          return
        const sessionID = Session.ID.create()
        await api.session.create({
          id: sessionID,
          agent: "build",
          title: text.slice(0, 64),
          model: { id: best.id, providerID: best.providerID },
          location: { directory },
        })
        await api.session.prompt({ sessionID, id: SessionMessage.ID.create(), delivery: "steer", text })
        tabs.select(tabs.addSessionTab({ server, sessionId: sessionID }))
        close()
        return
      }
      const tab = p.current()
      if (tab?.type !== "draft" && tab?.type !== "session") throw Error("Abra um projeto ou uma conversa.")
      const api = global.serverCtx(tab.server)?.sdk.api
      if (!api) throw Error("Servidor indisponível.")
      const session = tab.type === "session" ? await api.session.get({ sessionID: tab.sessionId }) : undefined
      const directory =
        (tab.type === "draft" ? tab.directory : session?.location.directory) ||
        (await getKoreBridge()?.dotDirectory?.())
      if (!directory) throw Error("Selecione um projeto.")
      const chip = Array.from(document.querySelectorAll<HTMLElement>("[data-kore-model][data-kore-provider]")).find(
        (el) => el.getClientRects().length,
      )
      let model = chip ? { id: chip.dataset.koreModel!, providerID: chip.dataset.koreProvider! } : session?.model
      if (mode === "auto") {
        const models = (await api.model.list({ location: { directory }, types: ["chat"] })).data.filter(
          (m) => m.enabled,
        )
        const best = models.sort((a, b) => modelScore(b, text) - modelScore(a, text))[0]
        if (best) model = { id: best.id, providerID: best.providerID }
      }
      if (!model) throw Error("Escolha um modelo no chat.")
      if (mode === "research" && research()) throw Error("Já há uma pesquisa em andamento.")
      const sessionID = Session.ID.create()
      await api.session.create({
        id: sessionID,
        title: text.slice(0, 70),
        agent: mode === "research" ? "plan" : "dots",
        location: { directory },
        model,
      })
      const instruction =
        mode === "research"
          ? "Pesquise na web em etapas. Consulte fontes primárias independentes, confira datas e divergências e escreva relatório com conclusão, comparação, limitações e links junto de cada afirmação. Se não conseguir acessar as fontes, declare isso e não invente referências. Tema — "
          : ""
      const id = SessionMessage.ID.create()
      await api.session.prompt({ sessionID, id, delivery: "steer", text: instruction + text })
      if (mode === "research") {
        track("Coletando fontes")
        const ticket = ++generation
        void (async () => {
          for (let i = 0; i < 180 && ticket === generation; i++) {
            await new Promise((r) => setTimeout(r, 2000))
            if (ticket !== generation) return
            const rows = (await api.message.list({ sessionID, order: "desc", limit: 64 })).data
            const user = rows.find((r) => r.type === "user")
            if (user && user.id !== id) return
            const last = rows.find((r) => r.type === "assistant")
            if (last?.error) throw Error(last.error.message)
            if (!last?.time.completed || last.finish === "tool-calls" || last.content.at(-1)?.type === "tool") continue
            const sources = new Set<string>()
            for (const row of rows)
              if (row.type === "assistant")
                for (const part of row.content) {
                  if (part.type !== "tool" || part.state.status !== "completed") continue
                  for (const url of JSON.stringify(part.state).match(/https?:\/\/[^\s"'<>\\]+/g) || []) {
                    try {
                      sources.add(new URL(url).hostname)
                    } catch {}
                  }
                }
            if (ticket !== generation) return
            track("Revisando a pesquisa")
            await api.session.prompt({
              sessionID,
              id: SessionMessage.ID.create(),
              delivery: "steer",
              text:
                (sources.size < 2
                  ? "Faltam evidências de consulta a duas fontes distintas. Busque fontes adicionais antes de concluir. "
                  : "Verifique as fontes citadas e procure contraexemplos. ") +
                "Entregue o relatório final com tabela de comparação, data, links diretos, grau de confiança e lacunas. Separe resultados consultados de suposições e sinalize se não houve acesso à web.",
            })
            return
          }
          if (ticket === generation) emitKoreToast("A revisão não começou a tempo. Veja a conversa.")
        })()
          .catch((e) => emitKoreToast(String(e)))
          .finally(() => {
            if (ticket === generation) track("")
          })
      }
      tabs.select(tabs.addSessionTab({ server: tab.server, sessionId: sessionID }))
      close()
    } catch (e) {
      warn(e instanceof Error ? e.message : String(e))
    } finally {
      wait(false)
    }
  }
  function edit(text: string) {
    setChart(false)
    setArtifact(text.replace(/^\x60{3}(html|svg)?\s*\n([\s\S]*?)\n\x60{3}$/i, "$2"))
    render(false)
    close()
  }
  const actions: [string, () => void][] = [
    ...[...sections, "Cloud Workspace"].map((label): [string, () => void] => [label, () => setPage(label)]),
    ["Pesquisar conversas", p.search],
    ["Kore Agents", () => window.dispatchEvent(new CustomEvent("kore:studio", { detail: {} }))],
    ["Kore Dev", () => launchDevSuite()],
    ["Estúdio de criação", () => launchCreateStudio()],
    ["Fluxos · n8n", () => window.dispatchEvent(new Event("kore:workflows"))],
    ["Configurações", p.settings],
  ]
  return (
    <Portal>
      <dialog
        class="kspot"
        classList={{ wide: page() === sections[0] }}
        ref={modal}
        onCancel={close}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <header>
          <strong>{page() === "Buscar" ? "Spotlight" : page()}</strong>
          <button
            disabled={privateMode()}
            onClick={() => {
              warn("")
              setPage(page() === "Buscar" ? "Histórico" : "Buscar")
            }}
          >
            {page() === "Buscar" ? "Área de transferência" : "Voltar"}
          </button>
          <button onClick={close}>Esc</button>
        </header>
        <Show when={sections.includes(page())}>
          <Library
            section={page()}
            change={setPage}
            close={close}
            query={query()}
            session={() => {
              const t = p.current()
              return t?.type === "session" ? "Sessão " + t.sessionId + "\n" + query() : query()
            }}
            open={(text) => {
              setPage("Buscar")
              type(text)
              input.focus()
            }}
          />
        </Show>
        <Show when={page() === "Cloud Workspace"}>
          <p>
            Escolha um servidor Kore remoto já conectado. O trabalho depende do servidor ligado e pode aguardar
            aprovações.
          </p>
          <select value={destination()} onChange={(e) => target(e.currentTarget.value)}>
            <option value="">Servidor remoto</option>
            <For each={remote()}>{(c) => <option value={ServerConnection.key(c)}>{serverLabel(c)}</option>}</For>
          </select>
          <button
            onClick={() => {
              close()
              p.settings()
            }}
          >
            Gerenciar servidores nas configurações
          </button>
          <input
            placeholder="Pasta do projeto no servidor"
            value={path()}
            onInput={(e) => remoteDir(e.currentTarget.value)}
          />
          <textarea placeholder="Tarefa remota" value={query()} onInput={(e) => type(e.currentTarget.value)} />
          <button disabled={busy() || !query().trim()} onClick={() => ask("cloud")}>
            {busy() ? "Enviando…" : "Executar no servidor"}
          </button>
          <p role="alert">{error()}</p>
        </Show>
        <Show when={page() === "Histórico"}>
          <label>
            <input
              type="checkbox"
              checked={clip()}
              onChange={(e) => {
                enable(e.currentTarget.checked)
                allowImages(false)
                watch(false)
                update([])
              }}
            />{" "}
            Guardar nesta janela · até 20 itens
          </label>
          <Show when={clip()}>
            <label>
              <input type="checkbox" checked={system()} onChange={(e) => watch(e.currentTarget.checked)} /> Incluir
              cópias de outros aplicativos até fechar o Kore
            </label>
            <label>
              <input
                type="checkbox"
                checked={images()}
                onChange={(e) => {
                  allowImages(e.currentTarget.checked)
                  update((old) => old.filter((i) => !i.image))
                }}
              />{" "}
              Incluir imagens de até 1,5 MB
            </label>
          </Show>
          <p>Por padrão, apenas texto do Kore. O filtro de segredos é parcial. Imagens não são analisadas.</p>
          <button onClick={() => update([])}>Limpar histórico</button>
          <For each={items()}>
            {(item) => (
              <button
                onClick={async () => {
                  if (item.image) {
                    try {
                      const image = new Image()
                      image.src = item.image
                      await image.decode()
                      if (image.width * image.height > 16000000) throw Error()
                      const canvas = document.createElement("canvas")
                      canvas.width = image.width
                      canvas.height = image.height
                      canvas.getContext("2d")!.drawImage(image, 0, 0)
                      const blob = await new Promise<Blob>((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail())))
                      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })])
                      close()
                    } catch {
                      emitKoreToast("Não consegui copiar a imagem.")
                    }
                  } else {
                    type(item.text)
                    setPage("Buscar")
                  }
                }}
              >
                {item.image ? <img width="80" src={item.image} /> : item.text.slice(0, 90)}
              </button>
            )}
          </For>
        </Show>
        <Show when={page() === "Buscar"}>
          <textarea
            ref={input}
            value={query()}
            onInput={(e) => type(e.currentTarget.value)}
            placeholder="Busque uma ação ou faça uma pergunta"
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
                e.preventDefault()
                void ask(privateMode() ? "local" : "dot")
              }
            }}
          />
          <Show when={research()}>
            <button
              onClick={() => {
                generation++
                track("")
              }}
            >
              {research()} · Cancelar revisão automática
            </button>
          </Show>
          <Show when={privateMode()}>
            <strong>Privado · Somente modelo local</strong>
            <button onClick={close}>Encerrar e apagar conversa</button>
          </Show>
          <Show when={query().trim() && !privateMode()}>
            <div class="kspot-modes">
              <For
                each={[
                  ["dot", "Dot"],
                  ["auto", "Automático"],
                  ["research", "Pesquisa"],
                  ["local", "Privado · local"],
                ]}
              >
                {(m) => (
                  <button disabled={busy()} onClick={() => ask(m[0]!)}>
                    {m[1]}
                  </button>
                )}
              </For>
              <button onClick={() => edit(query())}>Abrir ao lado</button>
              <button onClick={() => setPage(sections[0]!)}>Canvas</button>
              <button onClick={() => setPage("Cloud Workspace")}>Nuvem</button>
            </div>
          </Show>
          <Show when={query().trim() && privateMode()}>
            <button onClick={() => ask("local")}>Enviar localmente</button>
          </Show>
          <Show when={busy()}>Processando…</Show>
          <Show when={error()}>
            <p role="alert">{error()}</p>
          </Show>
          <Show when={result()}>
            <pre>{result()}</pre>
            <button onClick={() => edit(result())}>Editar ao lado</button>
            <label>
              Comparar com US${" "}
              <input
                type="number"
                min="0"
                value={price()}
                onChange={(e) => {
                  rate(Math.max(0, Number(e.currentTarget.value)))
                  localStorage.setItem("kore.local.price", String(price()))
                }}
              />{" "}
              por milhão de tokens
            </label>
            <p>
              {tokens()} tokens locais no Spotlight · custo externo estimado em US${" "}
              {((price() * tokens()) / 1e6).toFixed(4)}
            </p>
          </Show>
          <For
            each={
              privateMode() ? [] : actions.filter(([name]) => name.toLowerCase().includes(query().trim().toLowerCase()))
            }
          >
            {(a) => (
              <button
                onClick={() => {
                  if (!sections.includes(a[0]) && a[0] !== "Cloud Workspace") close()
                  a[1]()
                }}
              >
                {a[0]}
              </button>
            )}
          </For>
        </Show>
      </dialog>
      <Show when={artifact() !== undefined}>
        <aside class="kspot-art">
          <header>
            <strong>Artefato</strong>
            <button
              onClick={() => {
                render(false)
                setChart(!chart())
              }}
            >
              {chart() ? "Texto" : "Gráfico"}
            </button>
            <button
              onClick={() => {
                setChart(false)
                render(!preview())
              }}
            >
              {preview() ? "Editar" : "Ver HTML"}
            </button>
            <button onClick={() => navigator.clipboard.writeText(artifact() || "")}>Copiar</button>
            <button onClick={() => setArtifact(undefined)}>Fechar</button>
          </header>
          <Show when={chart()}>
            <p>Uma linha por valor, por exemplo “Vendas, 125”. Edite abaixo.</p>
            <For
              each={(artifact() || "")
                .split("\n")
                .map((l) => l.match(/^(.+?)[,;:\t]\s*(\d+(?:\.\d+)?)\s*$/))
                .filter(Boolean)
                .slice(0, 60)}
            >
              {(row, _) => (
                <div>
                  {row![1]} · {row![2]}
                  <div
                    style={{
                      height: "10px",
                      background: "var(--v2-text-text-accent,#4ecab5)",
                      width:
                        Math.min(
                          100,
                          (100 * Number(row![2])) /
                            Math.max(
                              1,
                              ...Array.from((artifact() || "").matchAll(/[,;:\t]\s*(\d+(?:\.\d+)?)\s*$/gm), (m) =>
                                Number(m[1]),
                              ),
                            ),
                        ) + "%",
                    }}
                  />
                </div>
              )}
            </For>
          </Show>
          <Show
            when={preview()}
            fallback={<textarea value={artifact()} onInput={(e) => setArtifact(e.currentTarget.value)} />}
          >
            <iframe
              sandbox=""
              title="Prévia isolada"
              srcdoc={
                "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data:\">" +
                artifact()
              }
            />
          </Show>
        </aside>
      </Show>
    </Portal>
  )
}
