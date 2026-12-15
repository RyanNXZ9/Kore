import { createEffect, createSignal, For, Match, onCleanup, onMount, Show, Switch } from "solid-js"
import { Portal } from "solid-js/web"
import { Session } from "@opencode/schema/session"
import { SessionMessage } from "@opencode/schema/session-message"
import type {
  DotPersonalityProfile,
  MorningBriefingConfig,
  MorningBriefingData,
  RoutinesState,
  VisualMemoryEntry,
  VisualMemoryState,
} from "@opencode/util/dot-personal"
import { useGlobal } from "@/runtime/server/runtime"
import { ServerConnection, useServers } from "@/runtime/server/registry"
import { useTabs, type Tab } from "@/shell/tabs/tabs"
import { emitKoreToast, getKoreBridge } from "./api"
import "./dot-personal.css"

export type PersonalTab = "companion" | "live" | "visual" | "routines" | "briefing" | "personality"

const SECTIONS: Array<{ id: PersonalTab; label: string; short: string }> = [
  { id: "companion", label: "Dot Companion", short: "Companion" },
  { id: "live", label: "Modo Live", short: "Live" },
  { id: "visual", label: "Memória visual", short: "Visual" },
  { id: "routines", label: "Rotinas inteligentes", short: "Rotinas" },
  { id: "briefing", label: "Briefing matinal", short: "Briefing" },
  { id: "personality", label: "Personalidade", short: "Estilo" },
]

const [companionOn, setCompanionOn] = createSignal(false)
const [visualOn, setVisualOn] = createSignal(false)
const [routineCount, setRoutineCount] = createSignal(0)
const [learnedCount, setLearnedCount] = createSignal(0)

export function openDotPersonal(tab?: PersonalTab) {
  window.dispatchEvent(new CustomEvent("kore:dot-personal-open", { detail: { tab } }))
}

export function launchLiveVoice() {
  window.dispatchEvent(new CustomEvent("kore:voice-open", { detail: { live: true } }))
}

/**
 * 6 cartões claros e rápidos mostrados na tela inicial do Dot (sem bloquear o chat).
 */
export function DotPersonalStrip(props: { compact?: boolean }) {
  const bridge = getKoreBridge()
  if (!bridge?.dotPersonal) return null

  onMount(() => {
    void bridge
      .dotPersonal?.({ action: "state" })
      .then((res) => {
        if (!res?.ok) return
        setCompanionOn(Boolean(res.companion?.enabled))
        setVisualOn(Boolean(res.visualMemory?.config?.enabled))
        setRoutineCount(
          (res.routines?.suggestions ?? []).filter((s: any) => !s.accepted && !s.dismissed).length,
        )
        setLearnedCount(Number(res.personality?.samplesAnalyzed) || 0)
      })
      .catch(() => {})
  })

  return (
    <div class="kdot-strip" style={props.compact ? { "margin-top": "6px" } : undefined}>
      <button type="button" class="kdot-tile" onClick={() => openDotPersonal("companion")}>
        <div class="kdot-tile-top">
          <strong>Dot Companion</strong>
          <span class={`kdot-badge ${companionOn() ? "on" : ""}`}>{companionOn() ? "Na tela" : "Soltar"}</span>
        </div>
        <small>Mascote flutuante que anda pela área de trabalho, reage ao que você faz e conversa.</small>
      </button>

      <button type="button" class="kdot-tile" onClick={() => launchLiveVoice()}>
        <div class="kdot-tile-top">
          <strong>Modo Live</strong>
          <span class="kdot-badge on">Tela + Voz</span>
        </div>
        <small>Compartilha sua tela com voz contínua para mostrar um problema em tempo real.</small>
      </button>

      <button type="button" class="kdot-tile" onClick={() => openDotPersonal("briefing")}>
        <div class="kdot-tile-top">
          <strong>Briefing matinal</strong>
          <span class="kdot-badge">Resumo</span>
        </div>
        <small>Apresenta seus compromissos, mensagens, clima, notícias e pendências do dia.</small>
      </button>

      <button type="button" class="kdot-tile" onClick={() => openDotPersonal("visual")}>
        <div class="kdot-tile-top">
          <strong>Memória visual</strong>
          <span class={`kdot-badge ${visualOn() ? "on" : ""}`}>{visualOn() ? "Ativa" : "Desativada"}</span>
        </div>
        <small>Lembra de interfaces, telas e documentos anteriores quando você ativar.</small>
      </button>

      <button type="button" class="kdot-tile" onClick={() => openDotPersonal("routines")}>
        <div class="kdot-tile-top">
          <strong>Rotinas inteligentes</strong>
          <span class={`kdot-badge ${routineCount() > 0 ? "on" : ""}`}>
            {routineCount() > 0 ? `${routineCount()} nova(s)` : "Aprendendo"}
          </span>
        </div>
        <small>Aprende seus hábitos de uso e sugere automações prontas em 1 clique.</small>
      </button>

      <button type="button" class="kdot-tile" onClick={() => openDotPersonal("personality")}>
        <div class="kdot-tile-top">
          <strong>Personalidade adaptativa</strong>
          <span class="kdot-badge on">{learnedCount() > 0 ? "Adaptada" : "Automática"}</span>
        </div>
        <small>Aprende como você prefere conversar e receber explicações do Dot.</small>
      </button>
    </div>
  )
}

/**
 * Painel lateral acoplado ao lado do chat + automações silenciosas (Briefing ao iniciar, aprendizado de estilo e comandos no chat do Dot).
 */
export function DotPersonalHost(props: { current: () => Tab | undefined }) {
  const bridge = getKoreBridge()
  if (!bridge?.dotPersonal) return null
  const ipc = bridge.dotPersonal

  const global = useGlobal()
  const servers = useServers()
  const tabs = useTabs()

  const [open, setOpen] = createSignal(false)
  const [tab, setTab] = createSignal<PersonalTab>("companion")
  const [companionWalk, setCompanionWalk] = createSignal(true)
  const [companionActivity, setCompanionActivity] = createSignal("na área de trabalho")
  const [visualState, setVisualState] = createSignal<VisualMemoryState | null>(null)
  const [visualQuery, setVisualQuery] = createSignal("")
  const [visualNote, setVisualNote] = createSignal("")
  const [visualHits, setVisualHits] = createSignal<VisualMemoryEntry[]>([])
  const [routines, setRoutines] = createSignal<RoutinesState | null>(null)
  const [briefingCfg, setBriefingCfg] = createSignal<MorningBriefingConfig | null>(null)
  const [briefing, setBriefing] = createSignal<MorningBriefingData | null>(null)
  const [personality, setPersonality] = createSignal<DotPersonalityProfile | null>(null)
  const [speaking, setSpeaking] = createSignal(false)

  createEffect(() => {
    const root = document.documentElement
    if (open()) root.dataset.kdotOpen = "1"
    else delete root.dataset.kdotOpen
  })

  const refresh = async () => {
    const res = await ipc({ action: "state" }).catch(() => null)
    if (!res?.ok) return
    setCompanionOn(Boolean(res.companion?.enabled))
    setCompanionWalk(res.companion?.walk !== false)
    setCompanionActivity(String(res.companion?.activity || "na área de trabalho"))
    setVisualState(res.visualMemory)
    setVisualOn(Boolean(res.visualMemory?.config?.enabled))
    setVisualHits(res.visualMemory?.entries ?? [])
    setRoutines(res.routines)
    setRoutineCount(
      (res.routines?.suggestions ?? []).filter((s: any) => !s.accepted && !s.dismissed).length,
    )
    setBriefingCfg(res.briefingConfig)
    setPersonality(res.personality)
    setLearnedCount(Number(res.personality?.samplesAnalyzed) || 0)
  }

  const loadBriefingNow = async (markShown = false) => {
    const res = await ipc({ action: "briefing.get", markShown }).catch(() => null)
    if (res?.ok) {
      setBriefing(res.briefing)
      setBriefingCfg(res.config)
    }
    return res?.briefing as MorningBriefingData | undefined
  }

  const speakText = (text: string) => {
    if (!("speechSynthesis" in window)) return
    window.speechSynthesis.cancel()
    if (speaking()) {
      setSpeaking(false)
      return
    }
    const u = new SpeechSynthesisUtterance(text)
    u.lang = "pt-BR"
    u.onend = () => setSpeaking(false)
    u.onerror = () => setSpeaking(false)
    setSpeaking(true)
    window.speechSynthesis.speak(u)
  }

  const sendToDotChat = async (text: string, files: Array<{ uri: string; name: string }> = [], title = "Dot") => {
    const conn = servers.visible.find((c) => c.type === "sidecar")
    if (!conn) return
    const key = ServerConnection.key(conn)
    const api = global.serverCtx(key)?.sdk.api
    if (!api) return

    const cur = props.current()
    let sessionID = cur?.type === "session" ? cur.sessionId : ""
    const dir = (await bridge.dotDirectory?.().catch(() => "")) || "."

    if (!sessionID) {
      sessionID = Session.ID.create()
      await api.session.create({
        id: sessionID,
        title,
        agent: "dots",
        location: { directory: dir },
      })
      tabs.select(tabs.addSessionTab({ server: key, sessionId: sessionID }))
    }

    await api.session.prompt({
      sessionID,
      id: SessionMessage.ID.create(),
      delivery: "steer",
      text,
      files,
    } as Parameters<typeof api.session.prompt>[0])
    emitKoreToast("Enviado para a conversa com o Dot.")
  }

  const openPanel = async (nextTab?: PersonalTab) => {
    window.dispatchEvent(new CustomEvent("kore:dock-exclusive", { detail: { owner: "dot" } }))
    if (nextTab) setTab(nextTab)
    setOpen(true)
    await refresh()
    if ((nextTab ?? tab()) === "briefing") {
      await loadBriefingNow(false)
    }
  }

  onMount(() => {
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent<{ tab?: PersonalTab }>).detail
      void openPanel(detail?.tab)
    }
    const onExclusive = (e: Event) => {
      if ((e as CustomEvent<{ owner?: string }>).detail?.owner !== "dot") setOpen(false)
    }
    window.addEventListener("kore:dock-exclusive", onExclusive)
    window.addEventListener("kore:dot-personal-open", onOpen)

    // 1. Auto Morning Briefing once on first startup of the day
    setTimeout(async () => {
      const st = await ipc({ action: "state" }).catch(() => null)
      if (!st?.ok) return
      setCompanionOn(Boolean(st.companion?.enabled))
      setVisualOn(Boolean(st.visualMemory?.config?.enabled))
      const today = new Date().toISOString().slice(0, 10)
      if (st.briefingConfig?.autoOnStartup && st.briefingConfig?.lastShownDate !== today) {
        const b = await loadBriefingNow(true)
        if (b) {
          emitKoreToast(`${b.greeting}! Seu Briefing matinal do ${b.assistantName} está pronto.`)
        }
      }
    }, 3200)

    // 2. Background observer for Dot sessions: learns adaptive personality, habits, and natural commands
    const seen = new Map<string, string>()
    let busy = false
    const watchDot = async () => {
      if (busy) return
      const cur = props.current()
      if (cur?.type !== "session") return
      const conn = servers.visible.find((c) => c.type === "sidecar")
      if (!conn) return
      const api = global.serverCtx(ServerConnection.key(conn))?.sdk.api
      if (!api) return
      busy = true
      try {
        const list = await api.message.list({ sessionID: cur.sessionId, order: "desc", limit: 5 }).catch(() => null)
        const latestUser = (list?.data ?? []).find((m: any) => m.type === "user") as
          | { id?: string; text?: string; content?: Array<{ text?: string }> }
          | undefined
        const msgId = String(latestUser?.id || "")
        if (!msgId) return

        const prev = seen.get(cur.sessionId)
        seen.set(cur.sessionId, msgId)
        if (!prev || prev === msgId) return

        const text = String(latestUser?.text || latestUser?.content?.[0]?.text || "").trim()
        if (!text) return

        // Always learn user's preferred style silently
        const learned = await ipc({ action: "personality.learn", message: text }).catch(() => null)
        if (learned?.personality) {
          setPersonality(learned.personality)
          setLearnedCount(Number(learned.personality.samplesAnalyzed) || 0)
        }

        // Observe topic habit for Smart Routines
        const topicWord = text.slice(0, 36)
        if (topicWord.length >= 6) {
          void ipc({ action: "routines.observe", kind: "topic", target: topicWord }).catch(() => {})
        }

        // Natural language shortcuts when talking to Dot / chat
        const low = text.toLowerCase()
        if (/\b(ativar\s+companion|soltar\s+(?:o\s+)?mascote|chamar\s+(?:o\s+)?dot\s+na\s+tela)\b/i.test(low)) {
          const res = await ipc({ action: "companion.toggle", enabled: true })
          setCompanionOn(Boolean(res?.companion?.enabled))
          emitKoreToast("Dot Companion liberado na área de trabalho!")
        } else if (/\b(desativar\s+companion|guardar\s+mascote)\b/i.test(low)) {
          const res = await ipc({ action: "companion.toggle", enabled: false })
          setCompanionOn(Boolean(res?.companion?.enabled))
          emitKoreToast("Dot Companion recolhido.")
        } else if (/\b(iniciar\s+modo\s+live|abrir\s+modo\s+live|compartilhar\s+tela\s+com\s+voz)\b/i.test(low)) {
          launchLiveVoice()
        } else if (/\b(briefing\s+matinal|resumo\s+do\s+meu\s+dia)\b/i.test(low)) {
          await openPanel("briefing")
        } else if (/\b(lembrar\s+desta\s+tela|salvar\s+na\s+mem[oó]ria\s+visual)\b/i.test(low)) {
          const res = await ipc({ action: "visual.capture", note: text })
          if (res?.ok) emitKoreToast("Tela salva na Memória visual do Dot.")
        }
      } finally {
        busy = false
      }
    }
    const timer = setInterval(() => void watchDot(), 3800)

    onCleanup(() => {
      window.removeEventListener("kore:dock-exclusive", onExclusive)
      window.removeEventListener("kore:dot-personal-open", onOpen)
      clearInterval(timer)
      window.speechSynthesis?.cancel()
      delete document.documentElement.dataset.kdotOpen
    })
  })

  const toggleCompanion = async (enabled: boolean) => {
    const res = await ipc({ action: "companion.toggle", enabled, walk: companionWalk() })
    setCompanionOn(Boolean(res?.companion?.enabled))
    emitKoreToast(enabled ? "Dot Companion está andando pela sua área de trabalho!" : "Dot Companion recolhido.")
  }

  const toggleVisual = async (enabled: boolean) => {
    const res = await ipc({ action: "visual.toggle", enabled })
    if (res?.visualMemory) {
      setVisualState(res.visualMemory)
      setVisualOn(Boolean(res.visualMemory.config.enabled))
      setVisualHits(res.visualMemory.entries)
    }
    emitKoreToast(enabled ? "Memória visual ativada (janelas de senha/banco são ignoradas)." : "Memória visual pausada.")
  }

  const captureVisualNow = async () => {
    const res = await ipc({ action: "visual.capture", note: visualNote() })
    if (!res?.ok) {
      emitKoreToast(res?.error || "Não foi possível salvar a tela.")
      return
    }
    setVisualNote("")
    setVisualState(res.visualMemory)
    setVisualHits(res.visualMemory.entries)
    emitKoreToast("Tela salva na Memória visual.")
  }

  const runVisualSearch = async () => {
    const res = await ipc({ action: "visual.search", query: visualQuery() })
    if (res?.hits) setVisualHits(res.hits)
  }

  const savePersPatch = async (patch: Partial<DotPersonalityProfile>) => {
    const res = await ipc({ action: "personality.save", patch })
    if (res?.personality) setPersonality(res.personality)
  }

  return (
    <Show when={open()}>
      <Portal>
        <aside class="kdot-dock" aria-label="Dot Assistente Pessoal">
          <header class="kdot-head">
            <strong>{SECTIONS.find((s) => s.id === tab())?.label ?? "Dot"}</strong>
            <button type="button" class="kdot-ico-btn" onClick={() => setOpen(false)} title="Fechar">
              ✕
            </button>
          </header>

          <nav class="kdot-nav" role="tablist">
            <For each={SECTIONS}>
              {(s) => (
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab() === s.id}
                  class={`kdot-chip ${tab() === s.id ? "active" : ""}`}
                  onClick={() => {
                    setTab(s.id)
                    if (s.id === "briefing") void loadBriefingNow(false)
                  }}
                >
                  {s.short}
                </button>
              )}
            </For>
          </nav>

          <div class="kdot-body">
            <Switch>
              {/* 1. DOT COMPANION */}
              <Match when={tab() === "companion"}>
                <div class="kdot-hint">
                  <strong>O que faz:</strong> coloca o mascote do Dot flutuando sobre a sua área de trabalho. Ele caminha pela tela, reage ao programa aberto ou música tocando, e abre um balão de conversa quando você clica nele.
                </div>

                <label class="kdot-toggle">
                  <span>
                    <strong>Mostrar Dot Companion na área de trabalho</strong>
                    <small>Status atual: {companionActivity()}</small>
                  </span>
                  <input
                    type="checkbox"
                    checked={companionOn()}
                    onChange={(e) => void toggleCompanion(e.currentTarget.checked)}
                  />
                </label>

                <label class="kdot-toggle">
                  <span>
                    <strong>Caminhar livremente pela tela</strong>
                    <small>Desmarque se preferir deixá-lo parado onde você arrastar.</small>
                  </span>
                  <input
                    type="checkbox"
                    checked={companionWalk()}
                    onChange={(e) => {
                      const val = e.currentTarget.checked
                      setCompanionWalk(val)
                      void ipc({ action: "companion.walk", walk: val })
                    }}
                  />
                </label>
              </Match>

              {/* 2. MODO LIVE */}
              <Match when={tab() === "live"}>
                <div class="kdot-hint">
                  <strong>O que faz:</strong> abre uma conversa por voz com compartilhamento contínuo da sua tela. Basta falar e mostrar qualquer janela ou erro — o Dot vê em tempo real e responde falando.
                </div>

                <div class="kdot-card">
                  <h3>Tela + Voz em tempo real</h3>
                  <p class="kdot-sub">
                    Você também pode iniciar falando no chat: <code>iniciar modo live</code>.
                  </p>
                  <button
                    type="button"
                    class="kdot-btn primary"
                    onClick={() => {
                      setOpen(false)
                      launchLiveVoice()
                    }}
                  >
                    Iniciar Modo Live agora
                  </button>
                </div>
              </Match>

              {/* 3. MEMÓRIA VISUAL */}
              <Match when={tab() === "visual"}>
                <div class="kdot-hint">
                  <strong>O que faz:</strong> desligada por padrão. Quando você ativa, o Dot guarda miniaturas e títulos das janelas para lembrar de documentos e telas anteriores (ignorando automaticamente senhas, bancos e abas anônimas).
                </div>

                <label class="kdot-toggle">
                  <span>
                    <strong>Ativar Memória visual</strong>
                    <small>{visualState()?.entries.length ?? 0} lembrança(s) salva(s) localmente.</small>
                  </span>
                  <input
                    type="checkbox"
                    checked={visualOn()}
                    onChange={(e) => void toggleVisual(e.currentTarget.checked)}
                  />
                </label>

                <div class="kdot-card">
                  <h3>Lembrar da tela atual agora</h3>
                  <div class="kdot-row">
                    <input
                      class="kdot-input"
                      style={{ flex: "1" }}
                      value={visualNote()}
                      onInput={(e) => setVisualNote(e.currentTarget.value)}
                      placeholder="Nota opcional (ex: layout do cliente)"
                    />
                    <button type="button" class="kdot-btn primary" onClick={() => void captureVisualNow()}>
                      Salvar tela
                    </button>
                  </div>
                </div>

                <div class="kdot-card">
                  <div class="kdot-row" style={{ "justify-content": "space-between" }}>
                    <h3>Buscar lembranças</h3>
                    <Show when={(visualState()?.entries.length ?? 0) > 0}>
                      <button
                        type="button"
                        class="kdot-btn"
                        onClick={() =>
                          void ipc({ action: "visual.delete" }).then((r) => {
                            setVisualState(r.visualMemory)
                            setVisualHits([])
                          })
                        }
                      >
                        Limpar tudo
                      </button>
                    </Show>
                  </div>
                  <div class="kdot-row">
                    <input
                      class="kdot-input"
                      style={{ flex: "1" }}
                      value={visualQuery()}
                      onInput={(e) => setVisualQuery(e.currentTarget.value)}
                      onKeyDown={(e) => e.key === "Enter" && void runVisualSearch()}
                      placeholder="Ex: figma, contrato, planilha..."
                    />
                    <button type="button" class="kdot-btn" onClick={() => void runVisualSearch()}>
                      Buscar
                    </button>
                  </div>

                  <For each={visualHits().slice(0, 10)}>
                    {(item) => (
                      <div class="kdot-vmem-item">
                        <Show when={item.thumbnailDataUrl}>
                          <img src={item.thumbnailDataUrl} alt={item.windowTitle} />
                        </Show>
                        <div style={{ flex: "1", "min-width": "0" }}>
                          <strong style={{ "font-size": "12px", display: "block" }}>{item.appName}</strong>
                          <small class="kdot-sub" style={{ display: "block" }}>
                            {item.summary}
                          </small>
                          <div class="kdot-row" style={{ "margin-top": "4px" }}>
                            <button
                              type="button"
                              class="kdot-btn"
                              onClick={() =>
                                void sendToDotChat(
                                  `[Memória visual · ${item.appName} (${new Date(item.capturedAt).toLocaleString()})]\nJanela: ${item.windowTitle}\nAjude-me com base nesta tela salva:`,
                                  item.thumbnailDataUrl ? [{ uri: item.thumbnailDataUrl, name: "memoria.png" }] : [],
                                )
                              }
                            >
                              Perguntar no chat
                            </button>
                            <button
                              type="button"
                              class="kdot-btn"
                              onClick={() =>
                                void ipc({ action: "visual.delete", id: item.id }).then((r) => {
                                  setVisualState(r.visualMemory)
                                  setVisualHits(r.visualMemory.entries)
                                })
                              }
                            >
                              Excluir
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </For>
                </div>
              </Match>

              {/* 4. ROTINAS INTELIGENTES */}
              <Match when={tab() === "routines"}>
                <div class="kdot-hint">
                  <strong>O que faz:</strong> observa quais aplicativos e assuntos você repete nos mesmos horários e sugere automações prontas. Clique em <strong>Ativar</strong> para transformar em automação real do Kore.
                </div>

                <label class="kdot-toggle">
                  <span>
                    <strong>Aprender meus hábitos automaticamente</strong>
                    <small>{routines()?.observations.length ?? 0} padrão(ões) observado(s).</small>
                  </span>
                  <input
                    type="checkbox"
                    checked={routines()?.enabled !== false}
                    onChange={(e) =>
                      void ipc({ action: "routines.toggle", enabled: e.currentTarget.checked }).then((r) =>
                        setRoutines(r.routines),
                      )
                    }
                  />
                </label>

                <div class="kdot-card">
                  <h3>Sugestões para você</h3>
                  <Show
                    when={(routines()?.suggestions.length ?? 0) > 0}
                    fallback={
                      <p class="kdot-sub">
                        Continue usando o PC normalmente — assim que um hábito se repetir 3 vezes no mesmo horário, a sugestão aparece aqui.
                      </p>
                    }
                  >
                    <For each={routines()?.suggestions ?? []}>
                      {(sug) => (
                        <div class="kdot-card" style={{ padding: "9px 10px" }}>
                          <strong>{sug.title}</strong>
                          <p class="kdot-sub">{sug.reason}</p>
                          <div class="kdot-row">
                            <Show
                              when={!sug.accepted}
                              fallback={<span class="kdot-badge on">Automação ativa</span>}
                            >
                              <button
                                type="button"
                                class="kdot-btn primary"
                                onClick={() =>
                                  void ipc({ action: "routines.accept", id: sug.id }).then((r) => {
                                    setRoutines(r.routines)
                                    setRoutineCount(
                                      r.routines.suggestions.filter((x: any) => !x.accepted && !x.dismissed).length,
                                    )
                                    emitKoreToast("Rotina ativada nas automações do Kore!")
                                  })
                                }
                              >
                                Ativar rotina
                              </button>
                              <button
                                type="button"
                                class="kdot-btn"
                                onClick={() =>
                                  void ipc({ action: "routines.dismiss", id: sug.id }).then((r) => {
                                    setRoutines(r.routines)
                                  })
                                }
                              >
                                Ignorar
                              </button>
                            </Show>
                          </div>
                        </div>
                      )}
                    </For>
                  </Show>
                </div>
              </Match>

              {/* 5. BRIEFING MATINAL */}
              <Match when={tab() === "briefing"}>
                <div class="kdot-hint">
                  <strong>O que faz:</strong> junta seus compromissos do dia, e-mails recentes, clima, notícias e tarefas abertas num único resumo ao ligar o PC.
                </div>

                <label class="kdot-toggle">
                  <span>
                    <strong>Apresentar automaticamente ao iniciar o dia</strong>
                    <small>Mostra uma vez no primeiro uso de cada manhã.</small>
                  </span>
                  <input
                    type="checkbox"
                    checked={briefingCfg()?.autoOnStartup !== false}
                    onChange={(e) =>
                      void ipc({ action: "briefing.config", patch: { autoOnStartup: e.currentTarget.checked } }).then(
                        (r) => setBriefingCfg(r.config),
                      )
                    }
                  />
                </label>

                <Show when={briefing()}>
                  {(b) => (
                    <div class="kdot-card">
                      <h3>
                        {b().greeting} · {b().dateLabel}
                      </h3>
                      <p class="kdot-sub" style={{ color: "var(--dp-fg)" }}>
                        {b().summaryText}
                      </p>
                      <div class="kdot-row">
                        <button type="button" class="kdot-btn primary" onClick={() => speakText(b().summaryText)}>
                          {speaking() ? "Parar leitura" : "Ouvir resumo"}
                        </button>
                        <button
                          type="button"
                          class="kdot-btn"
                          onClick={() =>
                            void sendToDotChat(
                              `Com base no meu Briefing matinal de hoje, me ajude a priorizar o dia:\n\n${b().summaryText}`,
                            )
                          }
                        >
                          Planejar dia no chat
                        </button>
                        <button type="button" class="kdot-btn" onClick={() => void loadBriefingNow(false)}>
                          Atualizar
                        </button>
                      </div>
                    </div>
                  )}
                </Show>
              </Match>

              {/* 6. PERSONALIDADE ADAPTATIVA */}
              <Match when={tab() === "personality"}>
                <div class="kdot-hint">
                  <strong>O que faz:</strong> aprende sozinho com as suas mensagens se você prefere papo informal ou direto, respostas curtas ou completas, exemplos ou passo a passo — e aplica isso no Dot, no Companion e no Modo Live.
                </div>

                <Show when={personality()}>
                  {(p) => (
                    <>
                      <label class="kdot-toggle">
                        <span>
                          <strong>Aprender automaticamente enquanto converso</strong>
                          <small>{p().samplesAnalyzed} mensagem(ns) analisada(s).</small>
                        </span>
                        <input
                          type="checkbox"
                          checked={p().autoLearn}
                          onChange={(e) => void savePersPatch({ autoLearn: e.currentTarget.checked })}
                        />
                      </label>

                      <div class="kdot-card">
                        <h3>Preferências atuais</h3>
                        <label class="kdot-sub">
                          Tom da conversa
                          <select
                            class="kdot-select"
                            value={p().tone}
                            onChange={(e) => void savePersPatch({ tone: e.currentTarget.value as any })}
                          >
                            <option value="casual">Informal e próximo</option>
                            <option value="equilibrado">Equilibrado e amigável</option>
                            <option value="direto">Direto e objetivo</option>
                          </select>
                        </label>

                        <label class="kdot-sub">
                          Tamanho das respostas
                          <select
                            class="kdot-select"
                            value={p().depth}
                            onChange={(e) => void savePersPatch({ depth: e.currentTarget.value as any })}
                          >
                            <option value="curto">Curto e enxuto</option>
                            <option value="medio">Equilibrado</option>
                            <option value="detalhado">Completo e detalhado</option>
                          </select>
                        </label>

                        <label class="kdot-sub">
                          Jeito de explicar
                          <select
                            class="kdot-select"
                            value={p().explanation}
                            onChange={(e) => void savePersPatch({ explanation: e.currentTarget.value as any })}
                          >
                            <option value="direto-ao-ponto">Direto ao ponto primeiro</option>
                            <option value="exemplos">Com exemplos práticos</option>
                            <option value="passo-a-passo">Passo a passo guiado</option>
                          </select>
                        </label>

                        <label class="kdot-sub">
                          Observação extra para o Dot (opcional)
                          <textarea
                            class="kdot-textarea"
                            value={p().customNotes}
                            onChange={(e) => void savePersPatch({ customNotes: e.currentTarget.value })}
                            placeholder="Ex: Sempre me responda sem jargão difícil..."
                          />
                        </label>
                      </div>

                      <Show when={p().learnedTraits.length > 0}>
                        <div class="kdot-card">
                          <h3>O que o Dot já aprendeu sobre você</h3>
                          <For each={p().learnedTraits}>
                            {(t) => <span class="kdot-sub">• {t}</span>}
                          </For>
                        </div>
                      </Show>
                    </>
                  )}
                </Show>
              </Match>
            </Switch>
          </div>
        </aside>
      </Portal>
    </Show>
  )
}
