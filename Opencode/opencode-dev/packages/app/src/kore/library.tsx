import { createSignal, For, Show, onMount } from "solid-js"
import { getKoreBridge, updateKoreVisual, useKoreVisual } from "./api"
import { ASCII_THEMES } from "./ascii-themes"
import { base, importAssistants } from "./studio-engine"
import { cards, kinds, parseEntry, safeFlow, template, type Card, type Entry } from "./commons"

export const sections = ["Canvas infinito", "Comunidade", "Automações prontas", "Temas animados", "Conquistas"]
export function Library(p: {
  section: string
  query: string
  open: (text: string) => void
  close: () => void
  change: (s: string) => void
  session: () => string
}) {
  const [agent, pick] = createSignal(base[0]?.id || "")
  const [entries, set] = createSignal<Entry[]>([]),
    [folder, dir] = createSignal(""),
    [notice, tell] = createSignal(""),
    [busy, lock] = createSignal(false)
  const [nodes, draw] = createSignal<Card[]>([]),
    [name, title] = createSignal("Meu projeto"),
    [zoom, scale] = createSignal(1),
    [pos, move] = createSignal([0, 0])
  const [filter, search] = createSignal(""),
    [source, raw] = createSignal(""),
    [kind, choose] = createSignal<"agent" | "flow">("agent")
  const bridge = getKoreBridge(),
    visual = useKoreVisual()
  const count = Number(localStorage.getItem("kore.deliveries")) || 0
  const key = "kore.workspace.canvas"
  let drag: { node?: Card; x: number; y: number; left: number; top: number } | undefined
  onMount(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) || "null")
      if (saved) {
        draw(cards(JSON.stringify(saved.cards)))
        title(saved.name)
      }
    } catch {
      tell("Não consegui ler o quadro salvo.")
    }
  })
  function persist() {
    try {
      localStorage.setItem(key, JSON.stringify({ name: name(), cards: nodes() }))
    } catch {
      tell("Espaço local esgotado. O quadro está só na memória.")
    }
  }
  function add(type: Card["kind"], text = "") {
    if (nodes().length >= 200) {
      tell("Limite de 200 cartões por quadro.")
      return
    }
    const i = nodes().length % 6
    draw([
      ...nodes(),
      {
        kind: type,
        id: crypto.randomUUID(),
        text: text.slice(0, 12000),
        x: (24 - pos()[0]!) / zoom() + (i % 3) * 255,
        y: (24 - pos()[1]!) / zoom() + Math.floor(i / 3) * 194,
      },
    ])
    persist()
  }
  function fit() {
    move([0, 0])
    scale(1)
  }
  async function attempt(fn: () => Promise<void>) {
    if (busy()) return
    lock(true)
    tell("")
    try {
      await fn()
    } catch (e) {
      tell(e instanceof Error ? e.message : String(e))
    } finally {
      lock(false)
    }
  }
  async function sync(action: string, item?: Entry) {
    if (!bridge?.exchange) throw Error("Requer o Kore Desktop atualizado.")
    const reply = await bridge.exchange(action, item && JSON.stringify(item))
    if (!reply) return
    dir(reply.name)
    set(
      reply.items
        .map(parseEntry)
        .filter((e): e is Entry => !!e)
        .sort((a, b) => b.at - a.at),
    )
    if (item) tell("Publicado em " + reply.name)
  }
  function publish(type: Entry["kind"], label: string, body: string) {
    return attempt(async () => {
      if (!label.trim() || !body.trim()) throw Error("Preencha o nome e o conteúdo.")
      if (
        !confirm(
          "Publicar em " +
            folder() +
            "? Todos com acesso à pasta poderão ler este conteúdo. Confira os dados privados antes de continuar.",
        )
      )
        return
      await sync("publish", { name: label.slice(0, 100), body, id: crypto.randomUUID(), kind: type, at: Date.now() })
    })
  }
  async function install(text: string) {
    const flow = safeFlow(text)
    if (!bridge?.importFlow) throw Error("Atualize o Kore Desktop.")
    const result = await bridge.importFlow(flow)
    tell("Fluxo criado no n8n · " + result.id)
  }
  const library = () => (
    <div class="kspot-modes">
      <button disabled={busy()} onClick={() => attempt(() => sync("choose"))}>
        {folder() || "Escolher pasta compartilhada"}
      </button>
      <Show when={folder()}>
        <button onClick={() => attempt(() => sync("list"))}>Atualizar</button>
      </Show>
    </div>
  )
  const samples = [
    template(
      "Clima em São Paulo",
      "https://api.open-meteo.com/v1/forecast?latitude=-23.55&longitude=-46.63&current=temperature_2m",
    ),
    template("Feriados nacionais", "https://brasilapi.com.br/api/feriados/v1/" + new Date().getFullYear()),
    template("Último lançamento do n8n", "https://api.github.com/repos/n8n-io/n8n/releases/latest"),
  ]
  return (
    <>
      <Show when={notice() || busy()}>
        <p role="status">{busy() ? "Aguarde…" : notice()}</p>
      </Show>
      <Show when={p.section === sections[0]}>
        <div class="kspot-modes">
          <input
            aria-label="Projeto"
            maxlength={80}
            value={name()}
            onInput={(e) => {
              title(e.currentTarget.value)
              persist()
            }}
          />
          <For each={kinds}>
            {(k) => (
              <button
                onClick={() =>
                  add(
                    k,
                    k === "Conversa"
                      ? p.session()
                      : k === "Agente"
                        ? (base.find((a) => a.id === agent())?.name || "") + "\n" + p.query
                        : p.query,
                  )
                }
              >
                + {k}
              </button>
            )}
          </For>
          <select title="Agente do próximo cartão" value={agent()} onChange={(e) => pick(e.currentTarget.value)}>
            <For each={base}>{(a) => <option value={a.id}>{a.name}</option>}</For>
          </select>
          <label>
            + Texto de arquivo
            <input
              type="file"
              hidden
              onChange={(e) => {
                const f = e.currentTarget.files?.[0]
                if (f) void attempt(async () => add("Arquivo", f.name + "\n" + (await f.slice(0, 12000).text())))
              }}
            />
          </label>
          <button onClick={fit}>Centralizar</button>
          <button
            onClick={() => {
              if (confirm("Limpar o quadro local?")) {
                draw([])
                fit()
                persist()
              }
            }}
          >
            Limpar
          </button>
        </div>
        <div
          class="kc-stage"
          onWheel={(e) => {
            e.preventDefault()
            const r = e.currentTarget.getBoundingClientRect(),
              z = Math.max(0.22, Math.min(2.5, zoom() * Math.exp(-e.deltaY * 0.002)))
            move([e.clientX - r.left, e.clientY - r.top].map((x, i) => x - ((x - pos()[i]!) * z) / zoom()))
            scale(z)
          }}
          onPointerDown={(e) => {
            if ((e.target as Element).closest("button,textarea,input")) return
            const node = nodes().find((n) => n.id === (e.target as HTMLElement).closest("article")?.id)
            drag = { node, x: e.clientX, y: e.clientY, left: node?.x ?? pos()[0]!, top: node?.y ?? pos()[1]! }
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={(e) => {
            if (!drag) return
            const { node, x, y, left, top } = drag
            if (!node) return move([left + e.clientX - x, top + e.clientY - y])
            node.x = left + (e.clientX - x) / zoom()
            node.y = top + (e.clientY - y) / zoom()
            const el = document.getElementById(node.id)
            if (el) {
              el.style.left = node.x + "px"
              el.style.top = node.y + "px"
            }
          }}
          onLostPointerCapture={() => {
            drag = undefined
            persist()
          }}
        >
          <div
            style={{
              transform: "translate(" + pos()[0] + "px," + pos()[1] + "px) scale(" + zoom() + ")",
              "transform-origin": "0 0",
            }}
          >
            <For each={nodes()}>
              {(n) => (
                <article id={n.id} style={{ left: n.x + "px", top: n.y + "px" }}>
                  <header>
                    <strong>{n.kind}</strong>
                    <button onClick={() => p.open(n.text)}>Perguntar</button>
                    <button
                      aria-label="Excluir"
                      onClick={() => {
                        draw(nodes().filter((i) => i !== n))
                        persist()
                      }}
                    >
                      ×
                    </button>
                  </header>
                  <Show when={n.kind === "Agente"}>
                    <button
                      onClick={() => {
                        const a = base.find((a) => a.name === n.text.split("\n")[0])
                        if (!a) return tell("Mantenha o nome do agente na primeira linha.")
                        p.close()
                        window.dispatchEvent(
                          new CustomEvent("kore:studio", {
                            detail: { agent: a.id, goal: n.text.split("\n").slice(1).join("\n") },
                          }),
                        )
                      }}
                    >
                      Abrir agente
                    </button>
                  </Show>
                  <textarea
                    maxlength={12000}
                    placeholder="Escreva aqui…"
                    value={n.text}
                    onInput={(e) => {
                      n.text = e.currentTarget.value
                      persist()
                    }}
                  />
                </article>
              )}
            </For>
          </div>
        </div>
        <div class="kspot-modes">
          {library()}
          <button disabled={!folder()} onClick={() => publish("board", name(), JSON.stringify(nodes()))}>
            Compartilhar versão
          </button>
          <button onClick={() => p.change(sections[1]!)}>Ver versões</button>
          <button
            onClick={() =>
              p.open(
                nodes()
                  .map((n) => n.kind + " — " + n.text)
                  .join("\n\n")
                  .slice(0, 16000),
              )
            }
          >
            Levar à IA
          </button>
        </div>
        <p>Arraste o fundo ou os títulos. Use a roda para ampliar. O quadro fica salvo neste dispositivo.</p>
      </Show>
      <Show when={p.section === sections[1] || p.section === sections[2]}>
        {library()}
        <p>
          Use a mesma pasta de rede ou sincronizada da equipe. Revise os prompts, endereços e parâmetros antes de
          importar. Compartilhe apenas dados que possam ser lidos pela equipe.
        </p>
        <Show
          when={p.section === sections[2]}
          fallback={
            <select
              onChange={(e) => {
                choose("agent")
                raw(JSON.stringify(base[Number(e.currentTarget.value)], null, 2) || "")
              }}
            >
              <option value="-1">Escolher um agente</option>
              <For each={base}>{(a, i) => <option value={i()}>{a.name}</option>}</For>
            </select>
          }
        >
          <For each={samples}>
            {(s) => (
              <button
                onClick={() => {
                  choose("flow")
                  raw(s)
                }}
              >
                {JSON.parse(s).name} · Consultar via HTTP
              </button>
            )}
          </For>
        </Show>
        <input
          type="file"
          accept=".json"
          onChange={(e) => {
            const f = e.currentTarget.files?.[0]
            if (f)
              void attempt(async () => {
                if (f.size > 200000) throw Error("Máximo de 200 KB.")
                choose(p.section === sections[2] ? "flow" : "agent")
                raw(await f.text())
              })
          }}
        />
        <textarea
          rows={4}
          placeholder="Cole o JSON ou escolha um arquivo"
          value={source()}
          onInput={(e) => {
            choose(p.section === sections[2] ? "flow" : "agent")
            raw(e.currentTarget.value)
          }}
        />
        <Show when={source()}>
          <div class="kspot-modes">
            <button
              onClick={() =>
                attempt(async () => {
                  if (kind() === "flow") return install(source())
                  importAssistants(source())
                  p.close()
                  window.dispatchEvent(new CustomEvent("kore:shared-agent", { detail: source() }))
                })
              }
            >
              Importar {kind() === "flow" ? "no n8n" : "no Kore Agents"}
            </button>
            <button
              disabled={!folder()}
              onClick={() => {
                try {
                  const data = kind() === "flow" ? safeFlow(source()) : JSON.stringify(importAssistants(source())[0])
                  void publish(kind(), JSON.parse(data).name, data)
                } catch {
                  tell("Revise o JSON da publicação.")
                }
              }}
            >
              Publicar {kind() === "agent" ? "primeiro agente" : "fluxo"}
            </button>
          </div>
        </Show>
        <For
          each={entries().filter(
            (e) => e.kind !== "vote" && (p.section === sections[2] ? e.kind === "flow" : e.kind !== "flow"),
          )}
        >
          {(entry) => {
            const votes = entries().filter((v) => v.kind === "vote" && v.name === entry.id)
            return (
              <details>
                <summary>
                  {entry.name} · {entry.kind === "board" ? "Quadro" : entry.kind === "flow" ? "Automação" : "Agente"} ·{" "}
                  {new Date(entry.at).toLocaleString()}{" "}
                  {votes.length
                    ? " · " + (votes.reduce((t, v) => t + Number(v.body), 0) / votes.length).toFixed(1) + "/5"
                    : ""}
                </summary>
                <pre>{entry.body.slice(0, 10000)}</pre>
                <button
                  onClick={() =>
                    attempt(async () => {
                      if (entry.kind === "board") {
                        const data = cards(entry.body)
                        if (nodes().length && !confirm("Substituir a versão local do quadro?")) return
                        draw(data)
                        title(entry.name)
                        persist()
                        fit()
                        p.change(sections[0]!)
                      } else {
                        choose(entry.kind === "agent" ? "agent" : "flow")
                        raw(entry.body)
                        tell("Conteúdo carregado para revisão acima.")
                      }
                    })
                  }
                >
                  Carregar versão
                </button>
                <button
                  onClick={() => {
                    const a = document.createElement("a")
                    a.href = URL.createObjectURL(new Blob([entry.body], { type: "application/json" }))
                    a.download = entry.id + ".json"
                    a.click()
                    setTimeout(() => URL.revokeObjectURL(a.href), 2000)
                  }}
                >
                  Baixar
                </button>
                <Show when={entry.kind === "agent"}>
                  Avaliar{" "}
                  <For each={[1, 2, 3, 4, 5]}>
                    {(v) => <button onClick={() => publish("vote", entry.id, String(v))}>{v}</button>}
                  </For>
                </Show>
              </details>
            )
          }}
        </For>
      </Show>
      <Show when={p.section === sections[3]}>
        <input placeholder="Filtrar temas" value={filter()} onInput={(e) => search(e.currentTarget.value)} />
        <div class="kc-themes">
          <For each={ASCII_THEMES.filter((t) => t.name.toLowerCase().includes(filter().toLowerCase()))}>
            {(t) => (
              <button
                style={{ background: "linear-gradient(115deg," + t.sky + "," + t.floor + ")", color: t.fg }}
                onClick={() => updateKoreVisual({ asciiScene: t.id, asciiPaused: false })}
              >
                <span style={{ color: t.accent }}>✦ </span>
                {t.name} {visual().asciiScene === t.id ? " · ativo" : ""}
              </button>
            )}
          </For>
        </div>
        <label>
          Velocidade{" "}
          <input
            type="range"
            min=".1"
            max="2"
            step=".1"
            value={visual().asciiSpeed}
            onInput={(e) => updateKoreVisual({ asciiSpeed: e.currentTarget.valueAsNumber })}
          />
        </label>
      </Show>
      <Show when={p.section === sections[4]}>
        <strong>
          Nível {1 + Math.floor(Math.sqrt(count))} · {count} entregas concluídas no Kore Agents
        </strong>
        <For
          each={
            [
              [1, "Primeira entrega"],
              [5, "Ritmo de equipe"],
              [20, "Especialista"],
              [50, "Veterano"],
              [100, "Centenário"],
            ] as const
          }
        >
          {(m) => (
            <p>
              {m[1]} · {count >= m[0] ? "Conquistada" : count + " / " + m[0]}
            </p>
          )}
        </For>
      </Show>
    </>
  )
}
