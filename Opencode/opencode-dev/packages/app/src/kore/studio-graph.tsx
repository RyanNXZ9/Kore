import { createSignal as signal, createMemo, onMount, For, Show, onCleanup } from "solid-js"
import { fresh, kinds, type Board, type Specialist, type Step } from "./studio-engine"

export function StudioGraph(p: {
  board: Board
  agents: Specialist[]
  save: (b: Board) => void
  active: string
  url?: string
  linking: boolean
  hook: (pub: boolean) => void
}) {
  const [tower, build] = signal(false),
    [selection, select] = signal(""),
    [scale, zoom] = signal(0.8),
    [angle, turn] = signal(-32)
  const b = () => p.board,
    nodes = () => b().nodes
  const ids = createMemo(() => nodes().map((n) => n.id))
  const find = (id: string) => nodes().find((n) => n.id === id)!
  const picked = () => find(selection()) || nodes()[0]
  const actor = (n: Step) =>
    ["agent", "code", "review"].includes(n.type) ? p.agents.find((a) => a.id === n.agent)?.name : ""
  const title = (n: Step) => ids().indexOf(n.id) + 1 + " · " + (actor(n) || kinds[n.type])
  const patch = (v: Partial<Board>) => p.save({ ...b(), ...v })
  const change = (v: Partial<Step>, id = picked().id) =>
    patch({ nodes: nodes().map((n) => (n.id === id ? { ...n, ...v } : n)) })
  const [kind, setKind] = signal<Step["type"]>("agent")
  const width = () => Math.max(...nodes().map((n) => n.x), 600) + 340
  const height = () => Math.max(...nodes().map((n) => n.y), 340) + 210
  let area!: HTMLDivElement
  const fit = () => {
    if (!area.clientWidth || tower()) return
    const available = area.clientHeight - parseFloat(getComputedStyle(area).paddingBottom)
    zoom(Math.max(0.25, Math.min(1.2, (area.clientWidth - 4) / width(), (available - 4) / height())))
  }
  onMount(() => {
    let frame = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(fit)
    })
    observer.observe(area)
    fit()
    onCleanup(() => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    })
  })
  function insert() {
    const src = picked()
    const next = fresh(kind(), src.x + 40, src.y + 146)
    while (nodes().some((n) => Math.abs(n.x - next.x) < 212 && Math.abs(n.y - next.y) < 112)) next.y += 128
    next.next = src.next
    if (next.type === "condition") next.alt = src.next
    patch({ nodes: [...nodes().map((n) => (n === src && src.type !== "end" ? { ...src, next: next.id } : n)), next] })
    select(next.id)
    area.scrollTo({ top: next.y * scale() - 130, left: next.x * scale() - 130, behavior: "smooth" })
  }
  function remove() {
    const n = picked()
    const skip = (id: string) => (id === n.id ? (n.next === id ? "" : n.next) : id)
    patch({
      nodes: nodes()
        .filter((v) => v !== n)
        .map((v) => ({ ...v, next: skip(v.next), alt: skip(v.alt) })),
    })
    select("")
  }
  let release = () => {}
  onCleanup(() => release())
  function drag(e: PointerEvent, n: Step) {
    if (e.button !== 0) return
    release()
    select(n.id)
    const move = (v: PointerEvent) =>
      change(
        {
          x: Math.max(6, Math.round(n.x + (v.clientX - e.clientX) / scale())),
          y: Math.max(8, Math.round(n.y + (v.clientY - e.clientY) / scale())),
        },
        n.id,
      )
    release = () => {
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", release)
      window.removeEventListener("pointercancel", release)
    }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", release)
    window.addEventListener("pointercancel", release)
  }
  function curve(a: Step, z: Step, alt: boolean) {
    if (alt || z.x <= a.x)
      return (
        "M" +
        (a.x + 98) +
        " " +
        (a.y + 100) +
        " C" +
        (a.x + 155) +
        " " +
        (a.y + 192) +
        " " +
        (z.x + 40) +
        " " +
        (z.y + 192) +
        " " +
        (z.x + 98) +
        " " +
        (z.y + 100)
      )
    return (
      "M" +
      (a.x + 198) +
      " " +
      (a.y + 50) +
      " C" +
      (a.x + 274) +
      " " +
      (a.y + 50) +
      " " +
      (z.x - 76) +
      " " +
      (z.y + 50) +
      " " +
      z.x +
      " " +
      (z.y + 50)
    )
  }
  function output(alt: boolean) {
    const key = alt ? "alt" : "next"
    return (
      <label>
        {alt
          ? picked().type === "review"
            ? "Se pedir revisão"
            : "Se falso"
          : picked().type === "condition"
            ? "Se verdadeiro"
            : "Próxima etapa"}
        <select onChange={(e) => change({ [key]: e.currentTarget.value })}>
          <option value="" selected={!picked()[key]}>
            Sem ligação
          </option>
          <For each={ids()}>
            {(id) => (
              <option value={id} selected={picked()[key] === id}>
                {title(find(id))}
              </option>
            )}
          </For>
        </select>
      </label>
    )
  }
  return (
    <div class="ks-work">
      <div class="ks-viewport">
        <div class="ks-row ks-bar">
          <button aria-pressed={!tower()} onClick={() => build(false)}>
            Grafo
          </button>
          <button aria-pressed={tower()} onClick={() => build(true)}>
            Prédio 3D
          </button>
          <Show
            when={tower()}
            fallback={
              <>
                <button onClick={() => zoom(Math.max(0.25, scale() - 0.1))}>−</button>
                <button
                  title="Enquadrar"
                  onClick={() => {
                    fit()
                    area.scrollTo(0, 0)
                  }}
                >
                  {Math.round(scale() * 100)}%
                </button>
                <button onClick={() => zoom(Math.min(2, scale() + 0.1))}>+</button>
              </>
            }
          >
            <input
              aria-label="Girar prédio"
              type="range"
              min="-180"
              max="180"
              value={angle()}
              onInput={(e) => turn(+e.currentTarget.value)}
            />
          </Show>
          <select aria-label="Tipo de etapa" onChange={(e) => setKind(e.currentTarget.value as Step["type"])}>
            <For each={Object.entries(kinds).slice(1)}>{([k, v]) => <option value={k}>{v}</option>}</For>
          </select>
          <button disabled={nodes().length >= 80} onClick={insert}>
            + Inserir
          </button>
        </div>
        <div class="ks-area" ref={area}>
          <Show
            when={!tower()}
            fallback={
              <div class="ks-tower" style={{ height: nodes().length * 88 + 215 + "px" }}>
                <For each={ids()}>
                  {(id, i) => (
                    <button
                      class="ks-floor"
                      style={{ bottom: 95 + i() * 88 + "px" }}
                      aria-pressed={picked().id === id}
                      data-running={p.active === id}
                      onClick={() => select(id)}
                    >
                      <div style={{ transform: "rotateX(64deg) rotateZ(" + angle() + "deg)" }}>
                        <i />
                        <i />
                        <i />
                        <i />
                      </div>
                      <span>
                        {title(find(id))}
                        <small>{p.active === id ? "Executando" : kinds[find(id).type]}</small>
                      </span>
                    </button>
                  )}
                </For>
              </div>
            }
          >
            <div
              class="ks-sheet"
              style={{ width: width() * scale() + "px", height: height() * scale() + "px", overflow: "hidden" }}
            >
              <div
                class="ks-world"
                style={{ width: width() + "px", height: height() + "px", transform: "scale(" + scale() + ")" }}
              >
                <svg width="100%" height="100%">
                  <defs>
                    <marker id="ks-arrow" markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto">
                      <path d="M0 0L6 3L0 6Z" fill="currentColor" />
                    </marker>
                  </defs>
                  <For each={ids()}>
                    {(id) => (
                      <For each={["next", "alt"] as const}>
                        {(key) => (
                          <Show when={find(find(id)[key])}>
                            {(to) => (
                              <path
                                d={curve(find(id), to(), key === "alt")}
                                stroke={key === "alt" ? "var(--ks-return)" : "currentColor"}
                                stroke-width="1.6"
                                stroke-dasharray={key === "alt" ? "6 4" : ""}
                                fill="none"
                                marker-end="url(#ks-arrow)"
                              />
                            )}
                          </Show>
                        )}
                      </For>
                    )}
                  </For>
                </svg>
                <For each={ids()}>
                  {(id) => {
                    const n = () => find(id)
                    return (
                      <button
                        class="ks-node"
                        style={{ left: n().x + "px", top: n().y + "px" }}
                        aria-pressed={picked().id === id}
                        data-running={p.active === id}
                        onPointerDown={(e) => drag(e, n())}
                        onClick={() => select(id)}
                      >
                        <small>{p.active === id ? "Executando" : kinds[n().type]}</small>
                        <strong>{title(n())}</strong>
                        <span>
                          {n().type === "start" ? b().goal || "Defina o objetivo" : n().task || "Editar etapa"}
                        </span>
                      </button>
                    )
                  }}
                </For>
              </div>
            </div>
          </Show>
        </div>
      </div>
      <aside>
        <h3>Objetivo</h3>
        <textarea
          rows="4"
          placeholder="O que a equipe vai entregar?"
          value={b().goal}
          onInput={(e) => patch({ goal: e.currentTarget.value })}
        />
        <details>
          <summary>Opções do quadro</summary>{" "}
          <input aria-label="Nome do quadro" value={b().name} onInput={(e) => patch({ name: e.currentTarget.value })} />
          <select
            aria-label="Modo"
            value={b().mode}
            onChange={(e) => patch({ mode: e.currentTarget.value as Board["mode"] })}
          >
            <option value="auto">Piloto automático</option>
            <option value="best">Best-of-3 · Seleção pelo líder</option>
            <option value="spec">Spec · Aprovar especificação</option>
          </select>
        </details>
        <Show when={picked().type === "start"}>
          <p>Escreva o resultado esperado e execute a equipe. Clique em uma etapa para ver ou mudar suas instruções.</p>
        </Show>
        <details open={picked().type !== "start"}>
          <summary>{picked().type === "start" ? "Conexão inicial" : "Editar etapa"}</summary> <hr />
          <h3>{title(picked())}</h3>
          <Show when={actor(picked())}>
            <label>
              Assistente
              <select onChange={(e) => change({ agent: e.currentTarget.value })}>
                <For each={p.agents}>
                  {(a) => (
                    <option value={a.id} selected={picked().agent === a.id}>
                      {a.name}
                    </option>
                  )}
                </For>
              </select>
            </label>
          </Show>
          <Show when={picked().type !== "end"}>
            <Show when={picked().type !== "start"}>
              <label>
                {picked().type === "condition" ? "Texto que deve aparecer na saída" : "Instruções"}
                <textarea rows="9" value={picked().task} onInput={(e) => change({ task: e.currentTarget.value })} />
              </label>
            </Show>
            {output(false)}
            <Show when={["condition", "review"].includes(picked().type)}>{output(true)}</Show>
          </Show>
          <Show when={picked().type !== "start"}>
            <button onClick={remove}>Excluir etapa</button>
          </Show>
        </details>
        <hr />
        <details>
          <summary>Horário e webhook</summary>
          <small>Com o Kore aberto, no horário local.</small>
          <label>
            <input
              type="checkbox"
              checked={!!b().weekly}
              onChange={(e) => patch({ weekly: e.currentTarget.checked ? { day: 1, clock: "09:00" } : undefined })}
            />{" "}
            Repetir toda semana
          </label>
          <Show when={b().weekly}>
            {(w) => (
              <div class="ks-row">
                <select onChange={(e) => patch({ weekly: { ...w(), day: +e.currentTarget.value } })}>
                  <For each={["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"]}>
                    {(name, i) => (
                      <option value={i()} selected={i() === w().day}>
                        {name}
                      </option>
                    )}
                  </For>
                </select>
                <input
                  type="time"
                  value={w().clock}
                  onChange={(e) => patch({ weekly: { ...w(), clock: e.currentTarget.value } })}
                />
              </div>
            )}
          </Show>
          <Show
            when={p.url}
            fallback={
              <div class="ks-row">
                <button disabled={p.linking} onClick={() => p.hook(false)}>
                  POST local
                </button>
                <button disabled={p.linking} onClick={() => p.hook(true)}>
                  Túnel público
                </button>
              </div>
            }
          >
            <textarea readOnly onFocus={(e) => e.currentTarget.select()} value={p.url} />
            <button onClick={() => p.hook(false)}>Fechar webhook</button>
          </Show>
        </details>
      </aside>
    </div>
  )
}
