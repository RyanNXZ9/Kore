import { For, Show, createSignal, onMount, onCleanup } from "solid-js"
import { emitKoreToast, getKoreBridge } from "./api"
import { openDotPersonal } from "./dot-personal"

type DashCardId = "market" | "agenda" | "weather" | "tasks" | "news"

interface DashboardPayload {
  layout: { order: DashCardId[]; city: string; watchlist: string[] }
  market: Array<{ ok: boolean; symbol: string; exchange?: string; currency?: string; price?: number; error?: string }>
  agenda: Array<{ id: string; title: string; date: string; source: string }>
  weather: {
    ok: boolean
    city?: string
    tempC?: number
    feelsLikeC?: number
    humidity?: number
    windKmh?: number
    error?: string
  }
  tasks: Array<{ id: string; text: string; done: boolean }>
  news: Array<{ title: string; link: string; pubDate: string }>
}

export function DotDashboard(props: { accent?: string; compact?: boolean }) {
  const [open, setOpen] = createSignal(!props.compact)
  const [busy, setBusy] = createSignal(false)
  const [updated, setUpdated] = createSignal("")
  const [task, setTask] = createSignal("")
  const [saving, setSaving] = createSignal(false)
  const [symbols, setSymbols] = createSignal("")
  const [editingSymbols, setEditingSymbols] = createSignal(false)
  const completed = () => dash()?.tasks.filter((t) => t.done).length ?? 0
  const total = () => dash()?.tasks.length ?? 0
  const saveTask = async (input: { id?: string; text?: string }) => {
    if (!dash() || busy() || saving() || (!input.id && !input.text?.trim())) return
    setSaving(true)
    try {
      const tasks = await bridge()?.dashboardTask?.(input)
      if (!tasks) throw Error()
      setDash((old) => (old ? { ...old, tasks } : old))
      if (!input.id) setTask("")
    } catch {
      emitKoreToast("Não foi possível salvar a tarefa.")
    } finally {
      setSaving(false)
    }
  }
  const [dash, setDash] = createSignal<DashboardPayload | null>(null)
  const [dragCard, setDragCard] = createSignal<DashCardId | null>(null)
  const [editingCity, setEditingCity] = createSignal(false)
  const [cityInput, setCityInput] = createSignal("")
  const [addingEvent, setAddingEvent] = createSignal(false)
  const [evTitle, setEvTitle] = createSignal("")
  const [evDate, setEvDate] = createSignal("")

  const bridge = () => getKoreBridge()

  const load = async () => {
    if (busy() || saving()) return
    setBusy(true)
    const data = await bridge()
      ?.dashboardData?.()
      .catch(() => null)
    setBusy(false)
    if (!data) return emitKoreToast("Não foi possível atualizar o painel.")
    setUpdated(new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }))
    const payload = data as unknown as DashboardPayload
    setDash(payload)
    if (!editingCity()) setCityInput(payload.layout?.city || "")
    if (!editingSymbols()) setSymbols(payload.layout.watchlist.join(", "))
  }

  onMount(() => {
    if (!props.compact) void load()
    const timer = setInterval(() => {
      if (open() && !document.hidden && !editingCity() && !editingSymbols() && !addingEvent()) void load()
    }, 180000)
    onCleanup(() => clearInterval(timer))
  })

  const reorder = async (target: DashCardId) => {
    const from = dragCard()
    const order = dash()?.layout.order
    if (busy() || !from || !order || from === target) return
    const next = order.filter((id) => id !== from)
    next.splice(order.indexOf(target), 0, from)
    setDash((prev) => (prev ? { ...prev, layout: { ...prev.layout, order: next } } : prev))
    await bridge()?.dashboardLayout?.({ order: next })
  }

  const order = () => dash()?.layout.order ?? (["weather", "market", "agenda", "tasks", "news"] as DashCardId[])

  return (
    <Show when={bridge()?.dashboardData}>
      <div class="dot-board" style={{ "--dot-accent": props.accent || "#f4f5ff" }}>
        <div class="dot-board-head">
          <div>
            <strong>Meu dia</strong> ·{" "}
            {new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "short" })}
          </div>
          <button
            type="button"
            class="dot-board-toggle"
            onClick={() => openDotPersonal("briefing")}
          >
            Briefing
          </button>
          <button
            type="button"
            class="dot-board-toggle"
            disabled={busy()}
            onClick={() => {
              setOpen(true)
              void load()
            }}
          >
            {busy() ? "Atualizando…" : updated() ? "↻ " + updated() : "Atualizar"}
          </button>
          <button
            type="button"
            class="dot-board-toggle"
            aria-expanded={open()}
            onClick={() => {
              if (!open()) void load()
              setOpen(!open())
            }}
          >
            {open() ? "Ocultar" : "Mostrar"}
          </button>
        </div>

        <Show when={open()}>
          <div class="dot-board-grid">
            <For each={order()}>
              {(id) => (
                <article
                  class="dot-bubble-card"
                  data-card={id}
                  draggable={true}
                  data-dragging={dragCard() === id}
                  onDragStart={() => setDragCard(id)}
                  onDragEnd={() => setDragCard(null)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault()
                    void reorder(id)
                  }}
                >
                  <Show when={id === "weather"}>
                    <div class="dot-bubble-top">
                      <span>Clima</span>
                      <button
                        type="button"
                        class="dot-subtle-btn"
                        title="Trocar cidade"
                        onClick={() => setEditingCity((v) => !v)}
                      >
                        {dash()?.weather?.city || cityInput() || "Cidade"}
                      </button>
                    </div>
                    <Show
                      when={dash()?.weather?.ok}
                      fallback={<p class="dot-muted">{dash()?.weather?.error || "Carregando clima…"}</p>}
                    >
                      <div class="dot-wx">
                        <strong>{Math.round(dash()?.weather?.tempC ?? 0)}°</strong>
                        <div>
                          <span>Sensação {Math.round(dash()?.weather?.feelsLikeC ?? 0)}°</span>
                          <small>
                            Umidade {dash()?.weather?.humidity ?? 0}% · {dash()?.weather?.windKmh ?? 0} km/h
                          </small>
                        </div>
                      </div>
                    </Show>
                    <Show when={editingCity()}>
                      <form
                        class="dot-mini-form"
                        onSubmit={async (e) => {
                          e.preventDefault()
                          if (busy() || !cityInput().trim()) return
                          await bridge()?.dashboardLayout?.({ city: cityInput().trim() })
                          setEditingCity(false)
                          void load()
                        }}
                      >
                        <input
                          value={cityInput()}
                          onInput={(e) => setCityInput(e.currentTarget.value)}
                          placeholder="Sua cidade..."
                        />
                        <button type="submit">OK</button>
                      </form>
                    </Show>
                  </Show>

                  <Show when={id === "market"}>
                    <div class="dot-bubble-top">
                      <span>Mercado</span>
                      <button type="button" class="dot-subtle-btn" onClick={() => setEditingSymbols(!editingSymbols())}>
                        Ativos
                      </button>
                    </div>
                    <Show when={editingSymbols()}>
                      <form
                        class="dot-mini-form"
                        onSubmit={async (e) => {
                          e.preventDefault()
                          const watchlist = [
                            ...new Set(
                              symbols()
                                .toUpperCase()
                                .split(/[,\s]+/)
                                .filter(Boolean),
                            ),
                          ]
                          if (
                            !watchlist.length ||
                            watchlist.length > 6 ||
                            watchlist.some((s) => !/^[A-Z0-9^][A-Z0-9.=^-]{0,20}$/.test(s))
                          )
                            return emitKoreToast("Informe até seis códigos separados por vírgulas.")
                          await bridge()?.dashboardLayout?.({ watchlist })
                          setEditingSymbols(false)
                          void load()
                        }}
                      >
                        <input
                          aria-label="Ativos"
                          value={symbols()}
                          onInput={(e) => setSymbols(e.currentTarget.value)}
                        />
                        <button disabled={busy()}>Salvar</button>
                      </form>
                    </Show>
                    <div class="dot-items">
                      <For each={dash()?.market ?? []} fallback={<p class="dot-muted">Carregando cotações…</p>}>
                        {(q) => (
                          <div class="dot-item">
                            <div class="dot-item-name">
                              <b>{q.symbol}</b>
                              <small>{q.exchange || ""}</small>
                            </div>
                            <span class="dot-price">
                              {q.ok && q.price !== undefined ? `${q.currency} ${q.price.toFixed(2)}` : "—"}
                            </span>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>

                  <Show when={id === "agenda"}>
                    <div class="dot-bubble-top">
                      <span>Agenda</span>
                      <button
                        type="button"
                        class="dot-subtle-btn"
                        title="Novo compromisso"
                        onClick={() => setAddingEvent((v) => !v)}
                      >
                        {addingEvent() ? "Fechar" : "+ Novo"}
                      </button>
                    </div>
                    <Show when={addingEvent()}>
                      <form
                        class="dot-mini-form"
                        onSubmit={async (e) => {
                          e.preventDefault()
                          if (busy() || !evTitle().trim() || !evDate()) return
                          await bridge()?.connectorsAgendaAdd?.({ title: evTitle().trim(), date: evDate() })
                          setEvTitle("")
                          setAddingEvent(false)
                          emitKoreToast("Compromisso salvo na agenda.")
                          void load()
                        }}
                      >
                        <input
                          value={evTitle()}
                          onInput={(e) => setEvTitle(e.currentTarget.value)}
                          placeholder="Compromisso..."
                        />
                        <input
                          type="date"
                          value={evDate()}
                          onInput={(e) => setEvDate(e.currentTarget.value)}
                          style={{ "max-width": "116px" }}
                        />
                        <button type="submit">Salvar</button>
                      </form>
                    </Show>
                    <div class="dot-items">
                      <For each={dash()?.agenda ?? []} fallback={<p class="dot-muted">Agenda livre por enquanto.</p>}>
                        {(ev) => (
                          <div class="dot-item">
                            <div class="dot-item-name">
                              <b>{ev.title}</b>
                              <small>{ev.date}</small>
                            </div>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>

                  <Show when={id === "tasks"}>
                    <div class="dot-bubble-top">
                      <span>Tarefas</span>
                      <small>{(dash()?.tasks ?? []).filter((t) => !t.done).length} abertas</small>
                    </div>
                    <progress aria-label="Tarefas concluídas" max={total() || 1} value={completed()} />
                    <form
                      class="dot-mini-form"
                      onSubmit={(e) => {
                        e.preventDefault()
                        void saveTask({ text: task() })
                      }}
                    >
                      <input
                        aria-label="Nova tarefa"
                        value={task()}
                        onInput={(e) => setTask(e.currentTarget.value)}
                        placeholder="Nova tarefa"
                        maxlength={1500}
                      />
                      <button disabled={!dash() || busy() || saving()} aria-label="Adicionar tarefa">
                        +
                      </button>
                    </form>
                    <div class="dot-items">
                      <For each={dash()?.tasks ?? []} fallback={<p class="dot-muted">Nenhuma tarefa por aqui.</p>}>
                        {(t) => (
                          <div class="dot-item">
                            <span style={{ "text-decoration": t.done ? "line-through" : "none" }}>{t.text}</span>
                            <button
                              class="dot-subtle-btn"
                              disabled={t.done || busy() || saving()}
                              onClick={() => saveTask({ id: t.id })}
                            >
                              {t.done ? "Feita" : "Concluir"}
                            </button>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>

                  <Show when={id === "news"}>
                    <div class="dot-bubble-top">
                      <span>Notícias</span>
                      <small>Hoje</small>
                    </div>
                    <div class="dot-items">
                      <For each={(dash()?.news ?? []).slice(0, 3)} fallback={<p class="dot-muted">Sem manchetes.</p>}>
                        {(n) => (
                          <div class="dot-item dot-item-news">
                            <Show when={/^https?:\/\//i.test(n.link)} fallback={<b>{n.title}</b>}>
                              <a href={n.link} target="_blank" rel="noopener noreferrer">
                                {n.title}
                              </a>
                            </Show>
                            <small>{(n.pubDate || "").slice(0, 16)}</small>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                </article>
              )}
            </For>
          </div>
        </Show>
      </div>
    </Show>
  )
}
