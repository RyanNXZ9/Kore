import { createMemo, createSignal, For, Show, onCleanup, onMount } from "solid-js"
import { areas, tools, type CreativeTool } from "@opencode/util/kore-tools"
import { usePlatform } from "@/runtime/platform/platform"
import { getKoreBridge } from "./api"
import { registry } from "./studio-connect"
import "./studio-tools.css"

function Workspace(p: { tool: CreativeTool; back: () => void }) {
  const platform = usePlatform()
  const key = crypto.randomUUID()
  let el!: HTMLDivElement
  const [status, message] = createSignal("Abrindo serviço…")
  const send = (command: string) => {
    const { x, y, width, height } = el.getBoundingClientRect()
    return getKoreBridge()!.studio!({ action: "tool", key, command, name: p.tool.name, frame: { x, y, width, height } })
  }
  onMount(() => {
    const observer = new ResizeObserver(() => void send("resize").catch(() => {}))
    const frame = requestAnimationFrame(() => {
      void send("open").then(
        () => message(""),
        () => message("O serviço não abriu aqui. Tente no navegador."),
      )
      observer.observe(el)
    })
    onCleanup(() => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      void send("close").catch(() => {})
    })
  })
  return (
    <>
      <div class="ks-row ks-bar">
        <button onClick={p.back}>‹ Ferramentas</button>
        <strong>{p.tool.name}</strong>
        <span class="ks-space">{new URL(p.tool.url).hostname}</span>
        <button onClick={() => void send("back")}>Voltar</button>
        <button onClick={() => void send("reload")}>Recarregar</button>
        <button onClick={() => platform.openExternal(p.tool.url)}>No navegador ↗</button>
      </div>
      <div class="kt-frame" ref={el}>
        {status()}
      </div>
    </>
  )
}
const clean = (v: string) =>
  v
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
export function StudioTools(p: {
  connect: (id: string) => void
  ask: (tool: CreativeTool, goal: string) => Promise<void>
}) {
  const platform = usePlatform()
  const [query, search] = createSignal(""),
    [category, filter] = createSignal(""),
    [current, open] = createSignal<CreativeTool>(),
    [chosen, select] = createSignal<CreativeTool>()
  const [goal, setGoal] = createSignal(""),
    [working, setWorking] = createSignal(false)
  const key = "kore:tool-stars"
  const [stars, pin] = createSignal(tools.filter((t) => localStorage.getItem(key + t.name) === "1").map((t) => t.name))
  const favorite = (t: CreativeTool) => stars().includes(t.name)
  const list = createMemo(() =>
    tools.filter(
      (t) =>
        (!category() || category() === t.area || (category() === "Favoritas" && favorite(t))) &&
        clean([t.name, t.area, t.purpose, t.mcp ? "MCP" : ""].join(" ")).includes(clean(query())),
    ),
  )
  function toggle(t: CreativeTool) {
    localStorage.setItem(key + t.name, favorite(t) ? "0" : "1")
    pin(favorite(t) ? stars().filter((n) => n !== t.name) : [...stars(), t.name])
  }
  return (
    <Show
      when={current()}
      keyed
      fallback={
        <section class="kt-library">
          <div class="kt-head">
            <h3>Ferramentas</h3>
            <small>
              {list().length} de {tools.length}
            </small>
            <input
              type="search"
              aria-label="Buscar ferramentas"
              placeholder="Buscar por nome ou tarefa…"
              value={query()}
              onInput={(e) => search(e.currentTarget.value)}
            />
          </div>
          <div class="kt-filters">
            <For each={["", "Favoritas", ...areas]}>
              {(a) => (
                <button aria-pressed={category() === a} onClick={() => filter(a)}>
                  {a || "Todas"}
                </button>
              )}
            </For>
          </div>
          <p>
            Use sua conta em cada serviço. Para microfone ou login incompatível, abra no navegador. MCP permite conectar
            o serviço aos agentes.
          </p>
          <div class="kt-list">
            <For
              each={list()}
              fallback={
                <button
                  onClick={() => {
                    filter("")
                    search("")
                  }}
                >
                  Nenhum resultado · Limpar filtros
                </button>
              }
            >
              {(t) => {
                const m = registry.find((r) => r.name === t.mcp)
                return (
                  <section class="kt-item">
                    <div class="kt-head">
                      <span class="kt-icon">{t.name.slice(0, 2)}</span>
                      <div>
                        <strong>{t.name}</strong>
                        <small>{t.area}</small>
                      </div>
                      <button
                        class="kt-star"
                        aria-label={"Favoritar " + t.name}
                        aria-pressed={favorite(t)}
                        onClick={() => toggle(t)}
                      >
                        {favorite(t) ? "★" : "☆"}
                      </button>
                    </div>
                    <p>{t.purpose}</p>
                    <div class="kt-filters">
                      <button class="primary" onClick={() => open(t)}>
                        Abrir no Kore
                      </button>
                      <button
                        onClick={() => {
                          setGoal("")
                          select(t)
                        }}
                      >
                        Assistente
                      </button>
                      <button
                        title="Abrir no navegador"
                        aria-label={"Abrir " + t.name + " no navegador"}
                        onClick={() => platform.openExternal(t.url)}
                      >
                        ↗
                      </button>
                      <Show when={m}>
                        {(item) => <button onClick={() => p.connect(item().id)}>Conectar MCP</button>}
                      </Show>
                    </div>
                  </section>
                )
              }}
            </For>
          </div>
          <Show when={chosen()}>
            {(t) => (
              <div class="ks-cover">
                <section>
                  <h3>Assistente · {t().name}</h3>
                  <p>
                    Descreva sua ideia para preparar o trabalho no chat. O assistente só acessa contas com uma
                    integração autorizada.
                  </p>
                  <textarea
                    rows="5"
                    value={goal()}
                    onInput={(e) => setGoal(e.currentTarget.value)}
                    placeholder="Qual resultado você quer alcançar?"
                  />
                  <div class="ks-row">
                    <button onClick={() => select(undefined)}>Cancelar</button>
                    <button
                      class="primary"
                      disabled={working() || !goal().trim()}
                      onClick={async () => {
                        setWorking(true)
                        try {
                          await p.ask(t(), goal().trim())
                        } finally {
                          setWorking(false)
                        }
                      }}
                    >
                      Enviar ao chat
                    </button>
                  </div>
                </section>
              </div>
            )}
          </Show>
        </section>
      }
    >
      {(tool) => <Workspace tool={tool} back={() => open(undefined)} />}
    </Show>
  )
}
