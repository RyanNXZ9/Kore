import { Flight } from "./flight"
import { modelScore } from "./commons"
import { createEffect, createSignal, For, Match, onCleanup, onMount, Show, Switch } from "solid-js"
import { Portal } from "solid-js/web"
import { Session } from "@opencode/schema/session"
import { SessionMessage } from "@opencode/schema/session-message"
import type {
  ArenaCandidate,
  ArenaJudgeVerdict,
  ArenaRun,
  BugLogEntry,
  BugRecording,
  BugScreenshot,
  BugStep,
  OvernightQueue,
  OvernightTask,
  PreviewElement,
  ProjectDNA,
  TerminalDiagnostic,
  TimeMachineCheckpoint,
} from "@opencode/util/kore-dev"
import { useGlobal } from "@/runtime/server/runtime"
import { ServerConnection, useServers } from "@/runtime/server/registry"
import { useTabs, type Tab } from "@/shell/tabs/tabs"
import { emitKoreToast, getKoreBridge } from "./api"
import "./dev-suite.css"

type DevTab = "preview" | "timemachine" | "arena" | "autofix" | "dna" | "overnight" | "bugs"
type DockView = "menu" | DevTab

interface ModelChoice {
  id: string
  providerID: string
  name: string
}

const TOOLS: Array<{ id: DevTab; label: string; short: string; desc: string; auto?: string }> = [
  {
    id: "preview",
    label: "Kore Preview",
    short: "Preview",
    desc: "Veja seu site ou app ao lado do chat, clique no que quer mudar e peça a alteração.",
  },
  {
    id: "timemachine",
    label: "Time Machine",
    short: "Time Machine",
    desc: "Salva pontos de restauração do projeto para voltar atrás se algo quebrar.",
    auto: "Automático",
  },
  {
    id: "arena",
    label: "Arena de modelos",
    short: "Arena",
    desc: "3 modelos resolvem o mesmo pedido e um 4º escolhe qual ficou melhor.",
  },
  {
    id: "autofix",
    label: "Autofix",
    short: "Autofix",
    desc: "Rode um comando ou cole um erro — descobre a causa e manda a correção.",
  },
  {
    id: "dna",
    label: "Project DNA",
    short: "DNA",
    desc: "Guarda as regras, tecnologias e decisões deste projeto para a IA lembrar.",
    auto: "No chat/Dot",
  },
  {
    id: "overnight",
    label: "Modo madrugada",
    short: "Madrugada",
    desc: "Deixe uma lista de tarefas pronta e aprove tudo com relatório e testes.",
  },
  {
    id: "bugs",
    label: "Gravador de bugs",
    short: "Bugs",
    desc: "Grava passos, prints e logs do problema e entrega pronto para a IA.",
  },
]

function ToolIcon(props: { id: DevTab }) {
  return (
    <Switch>
      <Match when={props.id === "preview"}>
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5">
          <rect x="2.5" y="3.5" width="15" height="13" rx="2.5" />
          <path d="M2.5 7.5h15" />
          <circle cx="5.5" cy="5.5" r="0.6" fill="currentColor" />
          <circle cx="8" cy="5.5" r="0.6" fill="currentColor" />
        </svg>
      </Match>
      <Match when={props.id === "timemachine"}>
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5">
          <path d="M3.5 10a6.5 6.5 0 1 0 1.8-4.5L3 7.5" stroke-linecap="round" stroke-linejoin="round" />
          <path d="M3 3.5v4h4" stroke-linecap="round" stroke-linejoin="round" />
          <path d="M10 6.5v3.8l2.5 1.5" stroke-linecap="round" />
        </svg>
      </Match>
      <Match when={props.id === "arena"}>
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5">
          <path d="M6 4h8v4a4 4 0 0 1-8 0V4Z" />
          <path d="M6 5.5H3.5v1.5A2.5 2.5 0 0 0 6 9.5M14 5.5h2.5v1.5A2.5 2.5 0 0 1 14 9.5" />
          <path d="M10 12v4M7 16h6" stroke-linecap="round" />
        </svg>
      </Match>
      <Match when={props.id === "autofix"}>
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5">
          <path d="M11.2 2.5 4.8 11h4.7l-.7 6.5 6.4-8.5h-4.7l.7-6.5Z" stroke-linejoin="round" />
        </svg>
      </Match>
      <Match when={props.id === "dna"}>
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5">
          <path d="M5 3c0 4 10 4 10 8s-10 4-10 6M15 3c0 4-10 4-10 8s10 4 10 6" stroke-linecap="round" />
          <path d="M7 6h6M7 14h6" stroke-linecap="round" />
        </svg>
      </Match>
      <Match when={props.id === "overnight"}>
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5">
          <path d="M15.8 12.6A6.5 6.5 0 0 1 7.4 4.2a6.5 6.5 0 1 0 8.4 8.4Z" stroke-linejoin="round" />
        </svg>
      </Match>
      <Match when={props.id === "bugs"}>
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5">
          <circle cx="10" cy="10" r="6.5" />
          <circle cx="10" cy="10" r="2.6" fill="currentColor" />
        </svg>
      </Match>
    </Switch>
  )
}

const [recordingIndicator, setRecordingIndicator] = createSignal(false)

export function launchDevSuite(tab?: DevTab) {
  window.dispatchEvent(new CustomEvent("kore:dev-suite", { detail: { tab } }))
}

export function DevSuiteLaunch() {
  return (
    <Show when={getKoreBridge()?.dev}>
      <button
        type="button"
        class="kdev-open"
        title="Kore Dev · Painel lateral ao lado do chat (Ctrl+Shift+D)"
        aria-label="Kore Dev"
        onClick={() => launchDevSuite()}
      >
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5">
          <path d="M6.5 6 2.5 10l4 4" stroke-linecap="round" stroke-linejoin="round" />
          <path d="M13.5 6 17.5 10l-4 4" stroke-linecap="round" stroke-linejoin="round" />
          <path d="M11.2 4.5 8.8 15.5" stroke-linecap="round" />
        </svg>
        <Show when={recordingIndicator()}>
          <i />
        </Show>
      </button>
    </Show>
  )
}

export function KoreDevSuite(props: { current: () => Tab | undefined }) {
  const bridge = getKoreBridge()
  if (!bridge?.dev) return null
  const devIpc = bridge.dev

  const global = useGlobal()
  const servers = useServers()
  const tabs = useTabs()

  let previewStageRef: HTMLDivElement | undefined
  let resizeObserver: ResizeObserver | undefined

  const [open, setOpen] = createSignal(false)
  const [view, setView] = createSignal<DockView>("menu")
  const [dockWidth, setDockWidth] = createSignal(430)
  const [dragging, setDragging] = createSignal(false)
  const [directory, setDirectory] = createSignal("")
  const [models, setModels] = createSignal<ModelChoice[]>([])
  const [busy, setBusy] = createSignal("")
  const [errorMsg, setErrorMsg] = createSignal("")
  const [autoTimeMachine, setAutoTimeMachine] = createSignal(localStorage.getItem("kore.dev.autoTm") !== "0")
  const [autoChatTriggers, setAutoChatTriggers] = createSignal(localStorage.getItem("kore.dev.autoChat") !== "0")

  const toggleAutoTm = (val: boolean) => {
    setAutoTimeMachine(val)
    localStorage.setItem("kore.dev.autoTm", val ? "1" : "0")
  }
  const toggleAutoChat = (val: boolean) => {
    setAutoChatTriggers(val)
    localStorage.setItem("kore.dev.autoChat", val ? "1" : "0")
  }

  // 1. Kore Preview state
  const [previewUrl, setPreviewUrl] = createSignal("http://localhost:3000")
  const [previewLive, setPreviewLive] = createSignal(false)
  const [picking, setPicking] = createSignal(false)
  const [pickedElement, setPickedElement] = createSignal<PreviewElement | null>(null)
  const [previewPrompt, setPreviewPrompt] = createSignal("")
  const [previewLogs, setPreviewLogs] = createSignal<BugLogEntry[]>([])

  // 2. Time Machine state
  const [checkpoints, setCheckpoints] = createSignal<TimeMachineCheckpoint[]>([])
  const [tmLabel, setTmLabel] = createSignal("")
  const [sessionMessages, setSessionMessages] = createSignal<Array<{ id: string; text: string }>>([])

  // 3. Arena de Modelos state
  const [arenaPrompt, setArenaPrompt] = createSignal("")
  const [solverIds, setSolverIds] = createSignal<[string, string, string]>(["", "", ""])
  const [judgeId, setJudgeId] = createSignal("")
  const [arenaCandidates, setArenaCandidates] = createSignal<ArenaCandidate[]>([])
  const [arenaVerdict, setArenaVerdict] = createSignal<ArenaJudgeVerdict | null>(null)
  const [arenaHistory, setArenaHistory] = createSignal<ArenaRun[]>([])

  // 4. Autofix state
  const [autofixCmd, setAutofixCmd] = createSignal("bun test")
  const [autofixPaste, setAutofixPaste] = createSignal("")
  const [autofixOutput, setAutofixOutput] = createSignal("")
  const [autofixDiag, setAutofixDiag] = createSignal<TerminalDiagnostic | null>(null)
  const [autofixPrompt, setAutofixPrompt] = createSignal("")

  // 5. Project DNA state
  const [dna, setDna] = createSignal<ProjectDNA | null>(null)
  const [dnaContext, setDnaContext] = createSignal("")
  const [newConvention, setNewConvention] = createSignal("")
  const [newDecTitle, setNewDecTitle] = createSignal("")
  const [newDecRationale, setNewDecRationale] = createSignal("")

  // 6. Modo Madrugada state
  const [overnight, setOvernight] = createSignal<OvernightQueue | null>(null)
  const [overnightReport, setOvernightReport] = createSignal("")
  const [nightTitle, setNightTitle] = createSignal("")
  const [nightPrompt, setNightPrompt] = createSignal("")
  const [nightTestCmd, setNightTestCmd] = createSignal("")

  // 7. Gravador de Bugs state
  const [bugRecording, setBugRecording] = createSignal(false)
  const [bugTitle, setBugTitle] = createSignal("")
  const [bugNotes, setBugNotes] = createSignal("")
  const [bugSteps, setBugSteps] = createSignal<BugStep[]>([])
  const [bugLogs, setBugLogs] = createSignal<BugLogEntry[]>([])
  const [bugShots, setBugShots] = createSignal<BugScreenshot[]>([])
  const [bugStartedAt, setBugStartedAt] = createSignal("")
  const [manualStep, setManualStep] = createSignal("")
  const [savedBugs, setSavedBugs] = createSignal<BugRecording[]>([])

  // Sync root CSS so main chat shrinks cleanly beside the docked panel
  createEffect(() => {
    const isOpen = open()
    const w = dockWidth()
    const root = document.documentElement
    if (isOpen) {
      root.dataset.kdevOpen = "1"
      root.style.setProperty("--kdev-dock-width", `${w}px`)
    } else {
      delete root.dataset.kdevOpen
      root.style.removeProperty("--kdev-dock-width")
    }
  })

  const getServer = () => {
    const conn = servers.visible.find((c) => c.type === "sidecar")
    if (!conn) throw Error("Servidor local do Kore não está conectado.")
    const key = ServerConnection.key(conn)
    const ctx = global.serverCtx(key)
    if (!ctx) throw Error("Servidor local do Kore ainda iniciando.")
    return { key, ctx, api: ctx.sdk.api }
  }

  const resolveActiveDirectory = async (): Promise<string> => {
    try {
      const { ctx, api } = getServer()
      const current = props.current()
      if (current?.type === "session") {
        const s = await api.session.get({ sessionID: current.sessionId }).catch(() => null)
        if (s?.location?.directory) return s.location.directory
      } else if (current?.type === "draft" && current.directory) {
        return current.directory
      }
      const projs = ctx.projects.list()
      if (projs[0]?.worktree) return projs[0].worktree
    } catch {
      // Fallback below
    }
    return (await bridge.dotDirectory?.().catch(() => "")) || "."
  }

  const sendToActiveChat = async (text: string, files: Array<{ uri: string; name: string }> = [], title?: string) => {
    const { key, api } = getServer()
    const current = props.current()
    let sessionID = current?.type === "session" ? current.sessionId : ""
    const dir = directory() || (await resolveActiveDirectory())

    if (!sessionID) {
      sessionID = Session.ID.create()
      await api.session.create({
        id: sessionID,
        title: title || "Kore Dev",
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
    emitKoreToast("Enviado para o chat ao lado.")
  }

  const runModelOnce = async (
    model: { id: string; providerID: string } | undefined,
    promptText: string,
    title: string,
    dir: string,
  ): Promise<{ answer: string; durationMs: number; error?: string }> => {
    const started = performance.now()
    try {
      const { api } = getServer()
      const sessionID = Session.ID.create()
      await api.session.create({
        id: sessionID,
        title,
        ...(model ? { model } : {}),
        location: { directory: dir },
      })
      await api.session.prompt({
        sessionID,
        id: SessionMessage.ID.create(),
        delivery: "steer",
        text: promptText,
        files: [],
      } as Parameters<typeof api.session.prompt>[0])

      for (let i = 0; i < 240; i++) {
        await new Promise((r) => setTimeout(r, 500))
        const list = await api.message.list({ sessionID, order: "desc", limit: 10 }).catch(() => ({ data: [] }))
        const assistant = list.data?.find((m) => m.type === "assistant") as
          | {
              type: "assistant"
              time?: { completed?: number }
              error?: { message?: string }
              content?: Array<{ type: string; text?: string }>
            }
          | undefined
        if (!assistant) continue
        if (assistant.error?.message) {
          return { answer: "", durationMs: Math.round(performance.now() - started), error: assistant.error.message }
        }
        const text = (assistant.content ?? [])
          .filter((p) => p.type === "text" && typeof p.text === "string")
          .map((p) => p.text)
          .join("\n")
          .trim()
        if (text && assistant.time?.completed && assistant.content?.at(-1)?.type !== "tool") {
          return { answer: text, durationMs: Math.round(performance.now() - started) }
        }
      }
      return { answer: "", durationMs: Math.round(performance.now() - started), error: "Tempo limite aguardando resposta." }
    } catch (err) {
      return {
        answer: "",
        durationMs: Math.round(performance.now() - started),
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }

  const refreshModels = async (dir: string) => {
    try {
      const { api } = getServer()
      const list = await api.model.list({ location: { directory: dir }, types: ["chat"] })
      const available: ModelChoice[] = list.data
        .filter((m) => m.enabled)
        .map((m) => ({ id: m.id, providerID: m.providerID, name: m.name || m.id }))
      setModels(available)
      if (available.length > 0) {
        const keyOf = (m: ModelChoice) => `${m.providerID}::${m.id}`
        const m0 = keyOf(available[0]!)
        const m1 = keyOf(available[1] ?? available[0]!)
        const m2 = keyOf(available[2] ?? available[0]!)
        const mj = keyOf(available[3] ?? available[0]!)
        if (!solverIds()[0]) setSolverIds([m0, m1, m2])
        if (!judgeId()) setJudgeId(mj)
      }
    } catch {
      // Server may not be ready yet
    }
  }

  const refreshSessionMessages = async () => {
    const current = props.current()
    if (current?.type !== "session") {
      setSessionMessages([])
      return
    }
    try {
      const { api } = getServer()
      const list = await api.message.list({ sessionID: current.sessionId, order: "desc", limit: 15 })
      const users = (list.data ?? [])
        .filter((m: any) => m.type === "user")
        .map((m: any) => ({
          id: String(m.id || ""),
          text: String(m.text || m.content?.[0]?.text || "Mensagem").slice(0, 90),
        }))
      setSessionMessages(users)
    } catch {
      setSessionMessages([])
    }
  }

  const refreshTabData = async (activeView: DockView, dir: string) => {
    if (activeView === "menu") return
    setErrorMsg("")
    try {
      if (activeView === "timemachine") {
        const [res] = await Promise.all([
          devIpc({ action: "timemachine.list", directory: dir }),
          refreshSessionMessages(),
        ])
        if (res?.items) setCheckpoints(res.items)
      } else if (activeView === "arena") {
        const [res] = await Promise.all([devIpc({ action: "arena.list", directory: dir }), refreshModels(dir)])
        if (res?.runs) setArenaHistory(res.runs)
      } else if (activeView === "dna") {
        const res = await devIpc({ action: "dna.get", directory: dir })
        if (res?.dna) {
          setDna(res.dna)
          setDnaContext(res.context || "")
        }
      } else if (activeView === "overnight") {
        const res = await devIpc({ action: "overnight.get", directory: dir })
        if (res?.queue) {
          setOvernight(res.queue)
          setOvernightReport(res.report || "")
        }
      } else if (activeView === "bugs") {
        const res = await devIpc({ action: "bugs.list", directory: dir })
        if (res?.items) setSavedBugs(res.items)
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    }
  }

  const syncPreviewBounds = () => {
    if (!previewLive() || !open() || view() !== "preview" || !previewStageRef) return
    const r = previewStageRef.getBoundingClientRect()
    void devIpc({
      action: "preview.resize",
      frame: { x: r.left, y: r.top, width: r.width, height: r.height },
    }).catch(() => {})
  }

  const closePreviewView = async () => {
    if (!previewLive()) return
    setPreviewLive(false)
    setPicking(false)
    await devIpc({ action: "preview.close" }).catch(() => {})
  }

  const openDock = async (initialTab?: DevTab) => {
    if (open() && !initialTab) {
      closeDock()
      return
    }
    const dir = await resolveActiveDirectory()
    setDirectory(dir)
    const target: DockView = initialTab ?? "menu"
    window.dispatchEvent(new CustomEvent("kore:dock-exclusive", { detail: { owner: "dev" } }))
    setView(target)
    setOpen(true)
    if (target !== "menu") {
      void refreshTabData(target, dir)
    }
  }

  const closeDock = () => {
    void closePreviewView()
    setOpen(false)
  }

  const switchView = (next: DockView) => {
    if (view() === "preview" && next !== "preview") {
      void closePreviewView()
    }
    setView(next)
    if (next !== "menu") {
      void refreshTabData(next, directory())
    }
  }

  const startResize = (e: MouseEvent) => {
    e.preventDefault()
    setDragging(true)
    const onMove = (ev: MouseEvent) => {
      const maxW = Math.max(460, Math.floor(window.innerWidth * 0.65))
      const next = Math.min(maxW, Math.max(330, window.innerWidth - ev.clientX))
      setDockWidth(next)
      syncPreviewBounds()
    }
    const onUp = () => {
      setDragging(false)
      window.removeEventListener("mousemove", onMove)
      window.removeEventListener("mouseup", onUp)
      syncPreviewBounds()
    }
    window.addEventListener("mousemove", onMove)
    window.addEventListener("mouseup", onUp)
  }

  onMount(() => {
    const onLaunch = (e: Event) => {
      const detail = (e as CustomEvent<{ tab?: DevTab }>).detail
      void openDock(detail?.tab)
    }
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "d") {
        e.preventDefault()
        if (open()) closeDock()
        else void openDock()
      }
    }
    const onExclusive = (e: Event) => {
      if ((e as CustomEvent<{ owner?: string }>).detail?.owner !== "dev") closeDock()
    }
    window.addEventListener("kore:dock-exclusive", onExclusive)
    window.addEventListener("kore:dev-suite", onLaunch)
    window.addEventListener("keydown", onKey)
    window.addEventListener("resize", syncPreviewBounds)

    const unsub = bridge.onDevEvent?.((evt: any) => {
      if (!evt || typeof evt !== "object") return
      if (evt.type === "preview:picked" && evt.element) {
        setPicking(false)
        setPickedElement(evt.element as PreviewElement)
        emitKoreToast(`Elemento selecionado: ${evt.element.selector}`)
      } else if (evt.type === "preview:pick-cancel") {
        setPicking(false)
      } else if (evt.type === "preview:navigated" && evt.url) {
        setPreviewUrl(String(evt.url))
      } else if (evt.type === "preview:log" && evt.entry) {
        setPreviewLogs((prev) => [...prev.slice(-49), evt.entry as BugLogEntry])
        if (bugRecording()) {
          setBugLogs((prev) => [...prev.slice(-79), evt.entry as BugLogEntry])
        }
      } else if (evt.type === "bug:step" && evt.step && bugRecording()) {
        setBugSteps((prev) => [...prev.slice(-79), evt.step as BugStep])
      }
    })

    const seenBySession = new Map<string, string>()
    let polling = false
    const watchSession = async () => {
      if (polling || (!autoTimeMachine() && !autoChatTriggers())) return
      const cur = props.current()
      if (cur?.type !== "session") return
      polling = true
      try {
        const { api } = getServer()
        const list = await api.message.list({ sessionID: cur.sessionId, order: "desc", limit: 6 }).catch(() => null)
        const latestUser = (list?.data ?? []).find((m: any) => m.type === "user") as
          | { id?: string; text?: string; content?: Array<{ text?: string }> }
          | undefined
        const msgId = String(latestUser?.id || "")
        if (!msgId) return

        const prevId = seenBySession.get(cur.sessionId)
        seenBySession.set(cur.sessionId, msgId)
        // First time observing this session: seed without triggering on historical messages.
        if (!prevId || prevId === msgId) return

        const text = String(latestUser?.text || latestUser?.content?.[0]?.text || "").trim()
        if (!text) return
        const dir = await resolveActiveDirectory()

        if (autoTimeMachine()) {
          void devIpc({
            action: "timemachine.create",
            directory: dir,
            label: `Antes de: ${text.slice(0, 56)}`,
            sessionId: cur.sessionId,
            messageId: msgId,
          }).catch(() => {})
        }

        if (autoChatTriggers()) {
          const low = text.toLowerCase()
          const previewMatch = text.match(/(?:abrir\s+preview|kore\s+preview|mostrar\s+preview)\s+(https?:\/\/\S+|localhost:\d+\S*|127\.0\.0\.1:\d+\S*)/i)
          if (previewMatch) {
            setPreviewUrl(previewMatch[1]!)
            await openDock("preview")
            setTimeout(() => void openPreview(), 150)
            return
          }
          const dnaMatch = text.match(/^(?:salvar\s+no\s+dna|regra\s+do\s+projeto|dna\s+do\s+projeto)\s*[:\-]\s*(.+)$/i)
          if (dnaMatch) {
            const rule = dnaMatch[1]!.trim()
            const curDna = await devIpc({ action: "dna.get", directory: dir }).catch(() => null)
            if (curDna?.dna && rule) {
              await devIpc({
                action: "dna.save",
                dna: { ...curDna.dna, conventions: [...(curDna.dna.conventions || []), rule] },
              }).catch(() => {})
              emitKoreToast("Regra salva automaticamente no Project DNA.")
            }
            return
          }
          const arenaMatch = text.match(/^(?:arena\s+de\s+modelos|comparar\s+3\s+modelos)\s*[:\-]\s*(.+)$/i)
          if (arenaMatch) {
            setArenaPrompt(arenaMatch[1]!.trim())
            await openDock("arena")
            return
          }
          if (/\b(gravar\s+bug|iniciar\s+gravador\s+de\s+bugs)\b/i.test(low)) {
            await openDock("bugs")
            if (!bugRecording()) void toggleBugRecording()
            return
          }
          if (/\b(abrir\s+time\s+machine|voltar\s+projeto\s+no\s+tempo)\b/i.test(low)) {
            await openDock("timemachine")
            return
          }
          if (/\b(abrir\s+modo\s+madrugada)\b/i.test(low)) {
            await openDock("overnight")
          }
        }
      } catch {
        // Silent background observer
      } finally {
        polling = false
      }
    }
    const watchTimer = setInterval(() => void watchSession(), 3500)

    onCleanup(() => {
      clearInterval(watchTimer)
      window.removeEventListener("kore:dock-exclusive", onExclusive)
      window.removeEventListener("kore:dev-suite", onLaunch)
      window.removeEventListener("keydown", onKey)
      window.removeEventListener("resize", syncPreviewBounds)
      resizeObserver?.disconnect()
      unsub?.()
      delete document.documentElement.dataset.kdevOpen
      document.documentElement.style.removeProperty("--kdev-dock-width")
      void closePreviewView()
    })
  })

  createEffect(() => {
    if (open() && view() === "preview" && previewStageRef) {
      resizeObserver?.disconnect()
      resizeObserver = new ResizeObserver(() => syncPreviewBounds())
      resizeObserver.observe(previewStageRef)
      syncPreviewBounds()
    }
  })

  // --- Feature 1: Kore Preview ---
  const openPreview = async () => {
    setErrorMsg("")
    if (!previewStageRef) return
    const r = previewStageRef.getBoundingClientRect()
    try {
      const res = await devIpc({
        action: "preview.open",
        url: previewUrl(),
        frame: { x: r.left, y: r.top, width: r.width, height: r.height },
      })
      if (res?.url) setPreviewUrl(res.url)
      setPreviewLive(true)
      if (bugRecording()) {
        await devIpc({ action: "preview.record", enabled: true }).catch(() => {})
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    }
  }

  const togglePicker = async () => {
    setErrorMsg("")
    try {
      const next = !picking()
      await devIpc({ action: "preview.pick", enabled: next })
      setPicking(next)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    }
  }

  const sendPreviewEdit = async () => {
    const el = pickedElement()
    if (!el) return
    setBusy("Enviando alteração…")
    try {
      const formatted = await devIpc({
        action: "preview.format-prompt",
        element: el,
        instruction: previewPrompt(),
      })
      const cap = await devIpc({ action: "preview.capture" }).catch(() => null)
      const files = cap?.dataUrl ? [{ uri: String(cap.dataUrl), name: "kore-preview.png" }] : []
      await sendToActiveChat(String(formatted.prompt || previewPrompt()), files, "Kore Preview")
      setPreviewPrompt("")
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy("")
    }
  }

  // --- Feature 2: Time Machine ---
  const createCheckpoint = async (labelOverride?: string, messageId?: string) => {
    setBusy("Salvando ponto no Time Machine…")
    setErrorMsg("")
    try {
      const current = props.current()
      const res = await devIpc({
        action: "timemachine.create",
        directory: directory(),
        label: labelOverride || tmLabel().trim() || "Checkpoint manual",
        sessionId: current?.type === "session" ? current.sessionId : undefined,
        messageId,
      })
      if (res?.items) setCheckpoints(res.items)
      setTmLabel("")
      emitKoreToast("Estado salvo no Time Machine.")
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy("")
    }
  }

  const restoreCheckpoint = async (cp: TimeMachineCheckpoint) => {
    setBusy(`Restaurando "${cp.label}"…`)
    setErrorMsg("")
    try {
      await devIpc({ action: "timemachine.restore", directory: directory(), id: cp.id })
      await refreshTabData("timemachine", directory())
      emitKoreToast(`Projeto restaurado para "${cp.label}" (backup automático criado).`)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy("")
    }
  }

  const deleteCheckpoint = async (id: string) => {
    setErrorMsg("")
    try {
      const res = await devIpc({ action: "timemachine.delete", directory: directory(), id })
      if (res?.items) setCheckpoints(res.items)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    }
  }

  // --- Feature 3: Arena de Modelos ---
  const parseModelKey = (key: string): { id: string; providerID: string; label: string } | undefined => {
    if (!key) return undefined
    const [providerID, id] = key.split("::")
    if (!providerID || !id) return undefined
    const found = models().find((m) => m.providerID === providerID && m.id === id)
    return { id, providerID, label: found ? `${found.name} (${providerID})` : `${id} (${providerID})` }
  }

  const runArena = async () => {
    const problem = arenaPrompt().trim()
    if (!problem) {
      setErrorMsg("Descreva o problema para a Arena de modelos.")
      return
    }
    setErrorMsg("")
    setArenaCandidates([])
    setArenaVerdict(null)
    setBusy("Rodando 3 modelos em paralelo…")
    try {
      const dir = directory()
      const chosen = solverIds().map((k, idx) => {
        const m = parseModelKey(k)
        return {
          cid: `c${idx + 1}`,
          model: m ? { id: m.id, providerID: m.providerID } : undefined,
          label: m?.label ?? `Modelo ${idx + 1}`,
        }
      })

      const results = await Promise.all(
        chosen.map(async (slot) => {
          const res = await runModelOnce(slot.model, problem, `Arena · ${slot.label}`, dir)
          const cand: ArenaCandidate = {
            id: slot.cid,
            modelId: slot.model?.id || "default",
            providerID: slot.model?.providerID || "default",
            label: slot.label,
            answer: res.answer,
            durationMs: res.durationMs,
            error: res.error,
          }
          return cand
        }),
      )
      setArenaCandidates(results)

      setBusy("Modelo juiz avaliando as 3 soluções…")
      const judge = parseModelKey(judgeId())
      const built = await devIpc({ action: "arena.build-judge", problem, candidates: results })
      const judgeRes = await runModelOnce(
        judge ? { id: judge.id, providerID: judge.providerID } : undefined,
        String(built.prompt || ""),
        "Arena · Juiz",
        dir,
      )
      const parsed = await devIpc({
        action: "arena.parse-verdict",
        raw: judgeRes.answer || judgeRes.error || "",
        candidateIds: results.map((r) => r.id),
      })
      const verdict = parsed.verdict as ArenaJudgeVerdict
      setArenaVerdict(verdict)

      const run: ArenaRun = {
        id: `arena-${Date.now().toString(36)}`,
        directory: dir,
        prompt: problem,
        createdAt: new Date().toISOString(),
        judgeModel: judge ?? { id: "default", providerID: "default", label: "Modelo ativo" },
        candidates: results,
        verdict,
      }
      const saved = await devIpc({ action: "arena.save", run })
      if (saved?.runs) setArenaHistory(saved.runs)
      emitKoreToast("Arena concluída! Juiz escolheu a melhor solução.")
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy("")
    }
  }

  // --- Feature 4: Autofix ---
  const runAutofixCommand = async () => {
    setBusy(`Executando "${autofixCmd()}"…`)
    setErrorMsg("")
    try {
      const res = await devIpc({ action: "autofix.run", directory: directory(), command: autofixCmd() })
      setAutofixOutput(res.output || "")
      setAutofixDiag(res.diagnostic || null)
      setAutofixPrompt(res.fixPrompt || "")
      if (res.exitCode === 0) emitKoreToast("Comando terminou sem erros.")
      else emitKoreToast("Erro detectado pelo Autofix.")
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy("")
    }
  }

  const analyzePastedError = async () => {
    setErrorMsg("")
    const res = await devIpc({
      action: "autofix.analyze",
      directory: directory(),
      command: autofixCmd() || "terminal",
      output: autofixPaste(),
    })
    setAutofixDiag(res.diagnostic || null)
    setAutofixPrompt(res.fixPrompt || "")
    if (!res.diagnostic) {
      setErrorMsg("Nenhum padrão de erro reconhecido no texto colado.")
    }
  }

  // --- Feature 5: Project DNA ---
  const scanDna = async () => {
    setBusy("Escaneando projeto…")
    try {
      const res = await devIpc({ action: "dna.scan", directory: directory() })
      if (res?.dna) {
        setDna(res.dna)
        setDnaContext(res.context || "")
      }
      emitKoreToast("Project DNA atualizado.")
    } finally {
      setBusy("")
    }
  }

  const saveDnaNow = async (nextDna: ProjectDNA) => {
    const res = await devIpc({ action: "dna.save", dna: nextDna })
    if (res?.dna) {
      setDna(res.dna)
      setDnaContext(res.context || "")
      emitKoreToast("Project DNA salvo.")
    }
  }

  const addConvention = async () => {
    const current = dna()
    const text = newConvention().trim()
    if (!current || !text) return
    setNewConvention("")
    await saveDnaNow({ ...current, conventions: [...current.conventions, text] })
  }

  const addDecision = async () => {
    const current = dna()
    const title = newDecTitle().trim()
    const rationale = newDecRationale().trim()
    if (!current || !title) return
    setNewDecTitle("")
    setNewDecRationale("")
    await saveDnaNow({
      ...current,
      decisions: [
        ...current.decisions,
        { id: `dec-${Date.now().toString(36)}`, title, rationale, date: new Date().toISOString().slice(0, 10) },
      ],
    })
  }

  // --- Feature 6: Modo Madrugada ---
  const addNightTask = async () => {
    setErrorMsg("")
    try {
      const res = await devIpc({
        action: "overnight.add",
        directory: directory(),
        title: nightTitle(),
        prompt: nightPrompt(),
        testCommand: nightTestCmd(),
      })
      if (res?.queue) {
        setOvernight(res.queue)
        setOvernightReport(res.report || "")
      }
      setNightTitle("")
      setNightPrompt("")
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    }
  }

  const runOvernightQueue = async () => {
    const q = overnight()
    if (!q) return
    const queued = q.tasks.filter((t) => t.status === "queued")
    if (queued.length === 0) {
      emitKoreToast("Nenhuma tarefa pendente na fila.")
      return
    }
    setErrorMsg("")
    const dir = directory()
    try {
      const dnaRes = await devIpc({ action: "dna.get", directory: dir }).catch(() => null)
      const dnaPrefix = dnaRes?.context ? `${dnaRes.context}\n\n` : ""

      for (const task of queued) {
        setBusy(`Madrugada: "${task.title}"…`)
        let checkpointId: string | undefined
        try {
          const cp = await devIpc({
            action: "timemachine.create",
            directory: dir,
            label: `Antes da madrugada: ${task.title}`,
          })
          checkpointId = cp?.checkpoint?.id
        } catch {
          // Non-git project continues without checkpoint
        }

        await devIpc({
          action: "overnight.update",
          directory: dir,
          id: task.id,
          running: true,
          patch: { status: "running", startedAt: new Date().toISOString(), checkpointId },
        })

        const res = await runModelOnce(
          undefined,
          `${dnaPrefix}[Kore Modo Madrugada · Tarefa: ${task.title}]\n${task.prompt}`,
          `Madrugada · ${task.title}`,
          dir,
        )

        if (res.error) {
          const upd = await devIpc({
            action: "overnight.update",
            directory: dir,
            id: task.id,
            patch: { status: "failed", finishedAt: new Date().toISOString(), error: res.error },
          })
          setOvernight(upd.queue)
          setOvernightReport(upd.report)
          continue
        }

        const verify = await devIpc({
          action: "overnight.verify",
          directory: dir,
          testCommand: task.testCommand || "",
        })
        const upd = await devIpc({
          action: "overnight.update",
          directory: dir,
          id: task.id,
          patch: {
            status: "ready",
            finishedAt: new Date().toISOString(),
            summary: res.answer.slice(0, 600),
            branch: verify.branch,
            diffStat: verify.diffStat,
            diff: verify.diff,
            testPassed: verify.testPassed,
            testOutput: verify.testOutput,
          },
        })
        setOvernight(upd.queue)
        setOvernightReport(upd.report)
      }
      emitKoreToast("Modo madrugada concluído! Revise e aprove ao lado.")
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      const done = await devIpc({ action: "overnight.update", directory: dir, id: "", running: false, patch: {} }).catch(
        () => null,
      )
      if (done?.queue) {
        setOvernight(done.queue)
        setOvernightReport(done.report)
      }
      setBusy("")
    }
  }

  const decideNightTask = async (task: OvernightTask, approve: boolean) => {
    setErrorMsg("")
    try {
      const dir = directory()
      if (!approve && task.checkpointId) {
        await devIpc({ action: "timemachine.restore", directory: dir, id: task.checkpointId })
      }
      const upd = await devIpc({
        action: "overnight.update",
        directory: dir,
        id: task.id,
        patch: { status: approve ? "approved" : "rejected" },
      })
      setOvernight(upd.queue)
      setOvernightReport(upd.report)
      emitKoreToast(approve ? `Tarefa "${task.title}" aprovada.` : `Tarefa "${task.title}" revertida.`)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    }
  }

  // --- Feature 7: Gravador de Bugs ---
  const toggleBugRecording = async () => {
    const next = !bugRecording()
    setBugRecording(next)
    setRecordingIndicator(next)
    if (next) {
      setBugStartedAt(new Date().toISOString())
      setBugSteps([])
      setBugLogs([...previewLogs().slice(-10)])
      setBugShots([])
      await devIpc({ action: "preview.record", enabled: true }).catch(() => {})
      emitKoreToast("Gravador de bugs ativo.")
    } else {
      await devIpc({ action: "preview.record", enabled: false }).catch(() => {})
      emitKoreToast("Gravação pausada.")
    }
  }

  const captureBugScreenshot = async () => {
    const cap = await devIpc({ action: "preview.capture" }).catch(() => null)
    if (!cap?.dataUrl) {
      setErrorMsg("Não foi possível capturar a imagem.")
      return
    }
    setBugShots((prev) => [
      ...prev,
      {
        at: new Date().toISOString().slice(11, 19),
        label: `Print #${prev.length + 1}`,
        dataUrl: String(cap.dataUrl),
      },
    ])
    emitKoreToast("Print anexado à gravação.")
  }

  const addManualBugStep = () => {
    const text = manualStep().trim()
    if (!text) return
    setBugSteps((prev) => [...prev, { at: new Date().toISOString().slice(11, 19), action: "passo", detail: text }])
    setManualStep("")
  }

  const sendBugToAI = async () => {
    const rec: BugRecording = {
      id: `bug-${Date.now().toString(36)}`,
      directory: directory(),
      title: bugTitle().trim() || "Bug gravado no Kore",
      url: previewLive() ? previewUrl() : undefined,
      startedAt: bugStartedAt() || new Date().toISOString(),
      endedAt: new Date().toISOString(),
      steps: bugSteps(),
      logs: bugLogs(),
      screenshots: bugShots(),
      notes: bugNotes().trim() || undefined,
    }
    setBusy("Enviando pacote de bug…")
    try {
      if (bugRecording()) {
        setBugRecording(false)
        setRecordingIndicator(false)
        await devIpc({ action: "preview.record", enabled: false }).catch(() => {})
      }
      const saved = await devIpc({ action: "bugs.save", recording: rec })
      if (saved?.items) setSavedBugs(saved.items)
      const files = rec.screenshots.slice(0, 4).map((s, idx) => ({
        uri: s.dataUrl,
        name: `bug-${idx + 1}.png`,
      }))
      await sendToActiveChat(String(saved.prompt || ""), files, `Bug · ${rec.title}`)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy("")
    }
  }

  const activeTitle = () => {
    const v = view()
    if (v === "menu") return "Programação & Dev"
    return TOOLS.find((t) => t.id === v)?.label ?? "Kore Dev"
  }

  const shortDir = () => {
    const d = directory().replace(/[/\\]+$/, "")
    const parts = d.split(/[/\\]/)
    return parts[parts.length - 1] || d
  }

  return (
    <Show when={open()}>
      <Portal>
        <aside class="kdev-dock" aria-label="Kore Dev">
          <div
            class={`kdev-resizer ${dragging() ? "dragging" : ""}`}
            onMouseDown={startResize}
            title="Arraste para redimensionar"
          />

          <header class="kdev-head">
            <Show when={view() !== "menu"}>
              <button
                type="button"
                class="kdev-icon-btn"
                title="Voltar ao menu"
                aria-label="Voltar"
                onClick={() => switchView("menu")}
              >
                <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7">
                  <path d="M12.5 5 7.5 10l5 5" stroke-linecap="round" stroke-linejoin="round" />
                </svg>
              </button>
            </Show>
            <span class="kdev-head-title">{activeTitle()}</span>
            <span class="kdev-head-dir" title={directory()}>
              {shortDir()}
            </span>
            <button
              type="button"
              class="kdev-icon-btn"
              title="Fechar painel (Ctrl+Shift+D)"
              aria-label="Fechar"
              onClick={closeDock}
            >
              <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7">
                <path d="M5 5l10 10M15 5 5 15" stroke-linecap="round" />
              </svg>
            </button>
          </header>

          <Show when={view() !== "menu"}>
            <nav class="kdev-strip" role="tablist">
              <For each={TOOLS}>
                {(item) => (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={view() === item.id}
                    class={`kdev-chip ${view() === item.id ? "active" : ""}`}
                    onClick={() => switchView(item.id)}
                  >
                    {item.short}
                  </button>
                )}
              </For>
            </nav>
          </Show>

          <div class="kdev-body" onScroll={() => syncPreviewBounds()}>
            <Show when={busy()}>
              <div class="kdev-pill warn">{busy()}</div>
            </Show>
            <Show when={errorMsg()}>
              <div class="kdev-pill err">{errorMsg()}</div>
            </Show>

            <Switch>
              {/* MENU LATERAL LIMPO */}
              <Match when={view() === "menu"}>
                <Show when={directory()} keyed>{dir=><Flight dir={dir} call={devIpc} chats={async signal=>{
                  const {api}=getServer()
                  const path=(s:string)=>s.replaceAll("\\","/").toLowerCase().replace(/\/$/,"")
                  const rows:{title:string,body:string,at:number}[]=[]
                  let cursor:string|undefined
                  do{
                    signal.throwIfAborted()
                    const page=await api.session.list({order:"desc",limit:100,cursor})
                    for(const session of page.data){
                      if(path(session.location.directory||"")!==path(dir))continue
                      let next:string|undefined
                      do{
                        signal.throwIfAborted()
                        const messages=await api.message.list({sessionID:session.id,order:"desc",limit:100,cursor:next})
                        for(const m of messages.data){
                          const body=m.type==="user"?m.text:m.type==="assistant"?m.content.flatMap(part=>part.type==="text"?[part.text]:[]).join("\n"):""
                          if(body?.trim())rows.push({title:(m.type==="user"?"Você":session.agent)+" · "+session.title,at:Number(m.time.created),body:body.slice(0,1800)})
                          if(rows.length>=5000)return rows
                        }
                        next=messages.cursor.next||undefined
                      }while(next)
                    }
                    cursor=page.cursor.next||undefined
                  }while(cursor)
                  return rows
                }} ask={async task=>{
                  const {api}=getServer()
                  const dir=task.dir
                  const sessionID=Session.ID.create()
                  const {signal}=task
                  const interrupt=()=>void api.session.interrupt({sessionID}).catch(()=>{})
                  let model
                  if(task.economy){
                    const choices=(await api.model.list({location:{directory:dir},types:["chat"]})).data.filter(m=>m.enabled)
                    const prompt=task.title+" "+task.text.slice(0,task.build?1200:350)
                    const best=choices.sort((a,b)=>modelScore(b,prompt)-modelScore(a,prompt))[0]
                    if(!best)throw Error("Nenhum modelo disponível.")
                    model={id:best.id,providerID:best.providerID}
                  }
                  signal.throwIfAborted()
                  await api.session.create({id:sessionID,title:"Autopilot · "+task.title,agent:task.build?"build":"plan",location:{directory:dir},...(model?{model}:{})})
                  signal.addEventListener("abort",interrupt)
                  try{
                    signal.throwIfAborted()
                    await api.session.prompt({sessionID,id:SessionMessage.ID.create(),text:task.text,delivery:"steer"})
                    for(let i=0;i<600;i++){
                      await new Promise(r=>setTimeout(r,1000))
                      signal.throwIfAborted()
                      const m=(await api.message.list({sessionID,order:"desc",limit:10})).data.find(m=>m.type==="assistant")
                      if(!m)continue
                      if(m.error)throw Error(m.error.message)
                      const text=m.content.flatMap(part=>part.type==="text"?[part.text]:[]).join("\n").trim()
                      if(text&&m.time.completed&&m.content.at(-1)?.type!=="tool")return text
                    }
                    throw Error("Tempo esgotado em "+task.title)
                  }catch(e){interrupt();throw e}
                  finally{signal.removeEventListener("abort",interrupt)}
                }}/> }</Show>
                <div class="kdev-menu">
                  <div class="kdev-menu-label">Programação ao lado do chat</div>
                  <For each={TOOLS}>
                    {(item, idx) => (
                      <button
                        type="button"
                        class={`kdev-menu-item ${idx() === 0 ? "featured" : ""}`}
                        onClick={() => switchView(item.id)}
                      >
                        <span class="kdev-menu-ico">
                          <ToolIcon id={item.id} />
                        </span>
                        <span class="kdev-menu-text">
                          <span class="kdev-menu-top">
                            <strong>{item.label}</strong>
                            <Show when={item.auto}>
                              <span class="kdev-tag-auto">{item.auto}</span>
                            </Show>
                          </span>
                          <span>{item.desc}</span>
                        </span>
                      </button>
                    )}
                  </For>
                </div>

                <label class="kdev-toggle">
                  <span>
                    <strong>Time Machine automático</strong>
                    <small>Salva um ponto antes de cada mensagem no chat/Dot.</small>
                  </span>
                  <input
                    type="checkbox"
                    checked={autoTimeMachine()}
                    onChange={(e) => toggleAutoTm(e.currentTarget.checked)}
                  />
                </label>

                <label class="kdev-toggle">
                  <span>
                    <strong>Atalhos pelo chat e Dot</strong>
                    <small>Ex.: “abrir preview localhost:3000”, “salvar no dna: …”, “gravar bug”.</small>
                  </span>
                  <input
                    type="checkbox"
                    checked={autoChatTriggers()}
                    onChange={(e) => toggleAutoChat(e.currentTarget.checked)}
                  />
                </label>
              </Match>

              {/* 1. KORE PREVIEW */}
              <Match when={view() === "preview"}>
                <div class="kdev-hint">
                  <strong>Como usar:</strong> cole o endereço do site/app, clique em <strong>Abrir</strong> e depois em{" "}
                  <strong>Selecionar elemento</strong> para apontar na tela o que deseja mudar.
                </div>
                <div class="kdev-row">
                  <input
                    class="kdev-input"
                    style={{ flex: "1" }}
                    value={previewUrl()}
                    onInput={(e) => setPreviewUrl(e.currentTarget.value)}
                    onKeyDown={(e) => e.key === "Enter" && void openPreview()}
                    placeholder="http://localhost:3000"
                  />
                  <button type="button" class="kdev-btn primary" onClick={() => void openPreview()}>
                    Abrir
                  </button>
                </div>
                <div class="kdev-row">
                  <button
                    type="button"
                    class="kdev-btn"
                    disabled={!previewLive()}
                    onClick={() => void devIpc({ action: "preview.back" })}
                  >
                    Voltar
                  </button>
                  <button
                    type="button"
                    class="kdev-btn"
                    disabled={!previewLive()}
                    onClick={() => void devIpc({ action: "preview.reload" })}
                  >
                    Recarregar
                  </button>
                  <button
                    type="button"
                    class={`kdev-btn ${picking() ? "primary" : ""}`}
                    disabled={!previewLive()}
                    onClick={() => void togglePicker()}
                  >
                    {picking() ? "Clique na página (ESC)" : "Selecionar elemento"}
                  </button>
                  <Show when={previewLive() && bugRecording()}>
                    <button type="button" class="kdev-btn ok" onClick={() => void captureBugScreenshot()}>
                      Print Bug ({bugShots().length})
                    </button>
                  </Show>
                  <Show when={previewLive()}>
                    <button type="button" class="kdev-btn danger" onClick={() => void closePreviewView()}>
                      Fechar
                    </button>
                  </Show>
                </div>

                <div ref={previewStageRef} class="kdev-preview-stage">
                  <Show when={!previewLive()}>
                    <span>Abra uma URL local ou HTTPS acima para ver o app ao lado do chat.</span>
                  </Show>
                </div>

                <div class="kdev-section">
                  <h3>Elemento selecionado</h3>
                  <Show
                    when={pickedElement()}
                    fallback={
                      <p class="kdev-sub">
                        Use <strong>Selecionar elemento</strong> e clique em qualquer parte da página para pedir alterações direto no chat ao lado.
                      </p>
                    }
                  >
                    {(el) => (
                      <>
                        <div class="kdev-pill">{el().selector}</div>
                        <textarea
                          class="kdev-textarea"
                          value={previewPrompt()}
                          onInput={(e) => setPreviewPrompt(e.currentTarget.value)}
                          placeholder="Descreva a alteração desejada neste elemento..."
                        />
                        <button
                          type="button"
                          class="kdev-btn primary"
                          disabled={Boolean(busy())}
                          onClick={() => void sendPreviewEdit()}
                        >
                          Pedir alteração no chat (com print)
                        </button>
                      </>
                    )}
                  </Show>
                </div>
              </Match>

              {/* 2. TIME MACHINE */}
              <Match when={view() === "timemachine"}>
                <div class="kdev-hint">
                  <strong>Como usar:</strong> o Kore salva pontos automáticos antes das suas mensagens. Se algo quebrar, clique em{" "}
                  <strong>Voltar para este estado</strong> (um backup do estado atual é criado antes).
                </div>
                <div class="kdev-section">
                  <h3>Salvar ponto no tempo</h3>
                  <div class="kdev-row">
                    <input
                      class="kdev-input"
                      style={{ flex: "1" }}
                      value={tmLabel()}
                      onInput={(e) => setTmLabel(e.currentTarget.value)}
                      placeholder="Ex: Antes de alterar o login"
                    />
                    <button type="button" class="kdev-btn primary" onClick={() => void createCheckpoint()}>
                      Salvar
                    </button>
                  </div>
                  <Show when={sessionMessages().length > 0}>
                    <p class="kdev-sub">Vincular a uma mensagem do chat:</p>
                    <For each={sessionMessages().slice(0, 4)}>
                      {(m) => (
                        <div class="kdev-row" style={{ "justify-content": "space-between" }}>
                          <span class="kdev-sub" style={{ flex: "1" }}>
                            {m.text}
                          </span>
                          <button
                            type="button"
                            class="kdev-btn"
                            onClick={() => void createCheckpoint(`Antes de: ${m.text.slice(0, 48)}`, m.id)}
                          >
                            Marcar
                          </button>
                        </div>
                      )}
                    </For>
                  </Show>
                </div>

                <div class="kdev-section">
                  <h3>Linha do tempo ({checkpoints().length})</h3>
                  <Show
                    when={checkpoints().length > 0}
                    fallback={<p class="kdev-sub">Nenhum checkpoint salvo neste projeto.</p>}
                  >
                    <For each={checkpoints()}>
                      {(cp) => (
                        <div class="kdev-section" style={{ padding: "8px 10px" }}>
                          <div class="kdev-row" style={{ "justify-content": "space-between" }}>
                            <strong>{cp.label}</strong>
                            <span class="kdev-pill">{cp.ref.slice(0, 7)}</span>
                          </div>
                          <span class="kdev-sub">
                            {new Date(cp.createdAt).toLocaleString()} · {cp.changedFiles.length} arq.
                          </span>
                          <div class="kdev-row">
                            <button type="button" class="kdev-btn primary" onClick={() => void restoreCheckpoint(cp)}>
                              Voltar para este estado
                            </button>
                            <button type="button" class="kdev-btn danger" onClick={() => void deleteCheckpoint(cp.id)}>
                              Excluir
                            </button>
                          </div>
                        </div>
                      )}
                    </For>
                  </Show>
                </div>
              </Match>

              {/* 3. ARENA DE MODELOS */}
              <Match when={view() === "arena"}>
                <div class="kdev-hint">
                  <strong>Como usar:</strong> escreva o pedido, escolha 3 modelos para competir e 1 juiz para dar nota e apontar a melhor solução.
                </div>
                <div class="kdev-section">
                  <h3>Problema para os 3 modelos</h3>
                  <textarea
                    class="kdev-textarea"
                    value={arenaPrompt()}
                    onInput={(e) => setArenaPrompt(e.currentTarget.value)}
                    placeholder="Descreva o problema de código..."
                  />
                  <For each={[0, 1, 2] as const}>
                    {(idx) => (
                      <label class="kdev-sub">
                        Modelo {idx + 1}
                        <select
                          class="kdev-select"
                          value={solverIds()[idx]}
                          onChange={(e) => {
                            const next: [string, string, string] = [...solverIds()]
                            next[idx] = e.currentTarget.value
                            setSolverIds(next)
                          }}
                        >
                          <option value="">Padrão do servidor</option>
                          <For each={models()}>
                            {(m) => (
                              <option value={`${m.providerID}::${m.id}`}>
                                {m.name} ({m.providerID})
                              </option>
                            )}
                          </For>
                        </select>
                      </label>
                    )}
                  </For>
                  <label class="kdev-sub">
                    Modelo Juiz
                    <select class="kdev-select" value={judgeId()} onChange={(e) => setJudgeId(e.currentTarget.value)}>
                      <option value="">Padrão do servidor</option>
                      <For each={models()}>
                        {(m) => (
                          <option value={`${m.providerID}::${m.id}`}>
                            {m.name} ({m.providerID})
                          </option>
                        )}
                      </For>
                    </select>
                  </label>
                  <button type="button" class="kdev-btn primary" disabled={Boolean(busy())} onClick={() => void runArena()}>
                    Iniciar Arena (3 + 1)
                  </button>
                </div>

                <Show when={arenaVerdict()}>
                  {(v) => (
                    <div class="kdev-section kdev-winner">
                      <div class="kdev-row" style={{ "justify-content": "space-between" }}>
                        <h3>Veredito do Juiz</h3>
                        <span class="kdev-pill ok">
                          {arenaCandidates().find((c) => c.id === v().winnerId)?.label ?? v().winnerId}
                        </span>
                      </div>
                      <p class="kdev-sub" style={{ color: "var(--kd-fg)" }}>
                        {v().rationale}
                      </p>
                    </div>
                  )}
                </Show>

                <For each={arenaCandidates()}>
                  {(c) => {
                    const isWinner = () => arenaVerdict()?.winnerId === c.id
                    const score = () => arenaVerdict()?.scores?.[c.id]
                    return (
                      <div class={`kdev-section ${isWinner() ? "kdev-winner" : ""}`}>
                        <div class="kdev-row" style={{ "justify-content": "space-between" }}>
                          <strong>{c.label}</strong>
                          <Show when={score() !== undefined}>
                            <span class={`kdev-pill ${isWinner() ? "ok" : ""}`}>{score()}/100</span>
                          </Show>
                        </div>
                        <pre class="kdev-pre">{c.error ? `Erro: ${c.error}` : c.answer}</pre>
                        <Show when={c.answer}>
                          <button
                            type="button"
                            class="kdev-btn"
                            onClick={() =>
                              void sendToActiveChat(
                                `[Arena de Modelos · Solução (${c.label})]\n\n${c.answer}`,
                                [],
                                "Arena de Modelos",
                              )
                            }
                          >
                            Enviar solução ao chat
                          </button>
                        </Show>
                      </div>
                    )
                  }}
                </For>

                <Show when={arenaHistory().length > 0}>
                  <div class="kdev-section">
                    <h3>Histórico ({arenaHistory().length})</h3>
                    <For each={arenaHistory().slice(0, 4)}>
                      {(run) => (
                        <div class="kdev-row" style={{ "justify-content": "space-between" }}>
                          <span class="kdev-sub" style={{ flex: "1" }}>
                            {run.prompt.slice(0, 64)}
                          </span>
                          <span class="kdev-pill ok">
                            {run.candidates.find((c) => c.id === run.verdict?.winnerId)?.label ?? "-"}
                          </span>
                        </div>
                      )}
                    </For>
                  </div>
                </Show>
              </Match>

              {/* 4. AUTOFIX */}
              <Match when={view() === "autofix"}>
                <div class="kdev-hint">
                  <strong>Como usar:</strong> rode um comando (como <code>bun test</code> ou <code>npm run build</code>) ou cole um erro — o Kore identifica a causa e manda a correção pro chat.
                </div>
                <div class="kdev-section">
                  <h3>Monitorar terminal</h3>
                  <div class="kdev-row">
                    <input
                      class="kdev-input"
                      style={{ flex: "1" }}
                      value={autofixCmd()}
                      onInput={(e) => setAutofixCmd(e.currentTarget.value)}
                      onKeyDown={(e) => e.key === "Enter" && void runAutofixCommand()}
                      placeholder="bun test / bun run typecheck"
                    />
                    <button
                      type="button"
                      class="kdev-btn primary"
                      disabled={Boolean(busy())}
                      onClick={() => void runAutofixCommand()}
                    >
                      Executar
                    </button>
                  </div>
                  <textarea
                    class="kdev-textarea"
                    value={autofixPaste()}
                    onInput={(e) => setAutofixPaste(e.currentTarget.value)}
                    placeholder="Ou cole aqui o erro/stack trace do terminal..."
                  />
                  <button type="button" class="kdev-btn" onClick={() => void analyzePastedError()}>
                    Analisar erro colado
                  </button>
                </div>

                <Show when={autofixDiag()}>
                  {(d) => (
                    <div class="kdev-section">
                      <div class="kdev-row">
                        <span class="kdev-pill err">{d().category.toUpperCase()}</span>
                        <Show when={d().file}>
                          <span class="kdev-pill">
                            {d().file}
                            {d().line ? `:${d().line}` : ""}
                          </span>
                        </Show>
                      </div>
                      <strong>{d().summary}</strong>
                      <Show when={d().suggestedCommand}>
                        <span class="kdev-pill ok">{d().suggestedCommand}</span>
                      </Show>
                      <pre class="kdev-pre">{d().excerpt}</pre>
                      <button
                        type="button"
                        class="kdev-btn primary"
                        onClick={() => void sendToActiveChat(autofixPrompt(), [], "Kore Autofix")}
                      >
                        Corrigir no chat ao lado
                      </button>
                    </div>
                  )}
                </Show>
                <Show when={autofixOutput() && !autofixDiag()}>
                  <pre class="kdev-pre">{autofixOutput()}</pre>
                </Show>
              </Match>

              {/* 5. PROJECT DNA */}
              <Match when={view() === "dna"}>
                <div class="kdev-hint">
                  <strong>Como usar:</strong> guarda as tecnologias, regras e decisões deste projeto. Você também pode digitar no chat/Dot{" "}
                  <code>salvar no dna: sua regra</code>.
                </div>
                <Show when={dna()}>
                  {(currentDna) => (
                    <>
                      <div class="kdev-section">
                        <div class="kdev-row" style={{ "justify-content": "space-between" }}>
                          <h3>{currentDna().name}</h3>
                          <span class="kdev-pill">{currentDna().architecture.packageManager}</span>
                        </div>
                        <div class="kdev-row">
                          <For each={[...currentDna().architecture.languages, ...currentDna().architecture.frameworks]}>
                            {(item) => <span class="kdev-pill ok">{item}</span>}
                          </For>
                        </div>
                        <div class="kdev-row">
                          <button type="button" class="kdev-btn" onClick={() => void scanDna()}>
                            Reescanear
                          </button>
                          <button
                            type="button"
                            class="kdev-btn primary"
                            onClick={() =>
                              void sendToActiveChat(
                                `Use este Project DNA como contexto permanente:\n\n${dnaContext()}`,
                                [],
                                "Project DNA",
                              )
                            }
                          >
                            Injetar no chat
                          </button>
                        </div>
                      </div>

                      <div class="kdev-section">
                        <h3>Convenções</h3>
                        <div class="kdev-row">
                          <input
                            class="kdev-input"
                            style={{ flex: "1" }}
                            value={newConvention()}
                            onInput={(e) => setNewConvention(e.currentTarget.value)}
                            onKeyDown={(e) => e.key === "Enter" && void addConvention()}
                            placeholder="Adicionar regra/convenção..."
                          />
                          <button type="button" class="kdev-btn" onClick={() => void addConvention()}>
                            +
                          </button>
                        </div>
                        <For each={currentDna().conventions}>
                          {(conv, idx) => (
                            <div class="kdev-row" style={{ "justify-content": "space-between" }}>
                              <span class="kdev-sub" style={{ color: "var(--kd-fg)", flex: "1" }}>
                                • {conv}
                              </span>
                              <button
                                type="button"
                                class="kdev-icon-btn"
                                onClick={() =>
                                  void saveDnaNow({
                                    ...currentDna(),
                                    conventions: currentDna().conventions.filter((_, i) => i !== idx()),
                                  })
                                }
                              >
                                ×
                              </button>
                            </div>
                          )}
                        </For>
                      </div>

                      <div class="kdev-section">
                        <h3>Decisões arquiteturais</h3>
                        <input
                          class="kdev-input"
                          value={newDecTitle()}
                          onInput={(e) => setNewDecTitle(e.currentTarget.value)}
                          placeholder="Decisão"
                        />
                        <input
                          class="kdev-input"
                          value={newDecRationale()}
                          onInput={(e) => setNewDecRationale(e.currentTarget.value)}
                          placeholder="Motivo / trade-off"
                        />
                        <button type="button" class="kdev-btn" onClick={() => void addDecision()}>
                          Registrar decisão
                        </button>
                        <For each={currentDna().decisions}>
                          {(dec) => (
                            <div class="kdev-section" style={{ padding: "7px 9px" }}>
                              <strong>{dec.title}</strong>
                              <span class="kdev-sub">{dec.rationale}</span>
                            </div>
                          )}
                        </For>
                      </div>

                      <div class="kdev-section">
                        <h3>Dependências ({currentDna().dependencies.length})</h3>
                        <div class="kdev-row">
                          <For each={currentDna().dependencies.slice(0, 24)}>
                            {(dep) => (
                              <span class="kdev-pill">
                                {dep.name}@{dep.version}
                              </span>
                            )}
                          </For>
                        </div>
                      </div>
                    </>
                  )}
                </Show>
              </Match>

              {/* 6. MODO MADRUGADA */}
              <Match when={view() === "overnight"}>
                <div class="kdev-hint">
                  <strong>Como usar:</strong> adicione várias tarefas na fila com um comando de teste opcional e clique em{" "}
                  <strong>Iniciar Madrugada</strong>. Depois é só revisar o relatório e clicar em <strong>Aprovar</strong> ou <strong>Reverter</strong>.
                </div>
                <div class="kdev-section">
                  <h3>Nova tarefa</h3>
                  <input
                    class="kdev-input"
                    value={nightTitle()}
                    onInput={(e) => setNightTitle(e.currentTarget.value)}
                    placeholder="Título da tarefa"
                  />
                  <textarea
                    class="kdev-textarea"
                    value={nightPrompt()}
                    onInput={(e) => setNightPrompt(e.currentTarget.value)}
                    placeholder="O que a IA deve implementar..."
                  />
                  <input
                    class="kdev-input"
                    value={nightTestCmd()}
                    onInput={(e) => setNightTestCmd(e.currentTarget.value)}
                    placeholder="Comando de teste (opcional, ex: bun test)"
                  />
                  <div class="kdev-row">
                    <button type="button" class="kdev-btn" onClick={() => void addNightTask()}>
                      Adicionar
                    </button>
                    <button
                      type="button"
                      class="kdev-btn primary"
                      disabled={Boolean(busy())}
                      onClick={() => void runOvernightQueue()}
                    >
                      Iniciar Madrugada
                    </button>
                  </div>
                </div>

                <div class="kdev-section">
                  <h3>Fila e aprovação ({overnight()?.tasks.length ?? 0})</h3>
                  <For each={overnight()?.tasks ?? []}>
                    {(task) => (
                      <div class="kdev-section" style={{ padding: "8px 10px" }}>
                        <div class="kdev-row" style={{ "justify-content": "space-between" }}>
                          <strong>{task.title}</strong>
                          <span
                            class={`kdev-pill ${
                              task.status === "approved" || task.status === "ready"
                                ? "ok"
                                : task.status === "failed" || task.status === "rejected"
                                  ? "err"
                                  : "warn"
                            }`}
                          >
                            {task.status}
                          </span>
                        </div>
                        <p class="kdev-sub">{task.prompt}</p>
                        <Show when={task.diffStat}>
                          <pre class="kdev-pre">{task.diffStat}</pre>
                        </Show>
                        <div class="kdev-row">
                          <Show when={task.status === "ready"}>
                            <button type="button" class="kdev-btn ok" onClick={() => void decideNightTask(task, true)}>
                              Aprovar
                            </button>
                            <button
                              type="button"
                              class="kdev-btn danger"
                              onClick={() => void decideNightTask(task, false)}
                            >
                              Reverter
                            </button>
                          </Show>
                          <button
                            type="button"
                            class="kdev-btn"
                            onClick={() =>
                              void devIpc({ action: "overnight.remove", directory: directory(), id: task.id }).then(
                                (res) => {
                                  setOvernight(res.queue)
                                  setOvernightReport(res.report)
                                },
                              )
                            }
                          >
                            Remover
                          </button>
                        </div>
                      </div>
                    )}
                  </For>
                </div>

                <div class="kdev-section">
                  <div class="kdev-row" style={{ "justify-content": "space-between" }}>
                    <h3>Relatório</h3>
                    <button
                      type="button"
                      class="kdev-btn"
                      onClick={() => {
                        void navigator.clipboard?.writeText(overnightReport())
                        emitKoreToast("Relatório copiado.")
                      }}
                    >
                      Copiar
                    </button>
                  </div>
                  <pre class="kdev-pre">{overnightReport() || "Nenhuma tarefa na fila."}</pre>
                </div>
              </Match>

              {/* 7. GRAVADOR DE BUGS */}
              <Match when={view() === "bugs"}>
                <div class="kdev-hint">
                  <strong>Como usar:</strong> 1) Clique em <strong>Iniciar gravação</strong> → 2) Reproduza o bug (no Preview ou adicionando passos e prints) → 3) Clique em <strong>Enviar à IA</strong>.
                </div>
                <div class="kdev-section">
                  <h3>Gravar reprodução</h3>
                  <input
                    class="kdev-input"
                    value={bugTitle()}
                    onInput={(e) => setBugTitle(e.currentTarget.value)}
                    placeholder="Título do bug"
                  />
                  <textarea
                    class="kdev-textarea"
                    value={bugNotes()}
                    onInput={(e) => setBugNotes(e.currentTarget.value)}
                    placeholder="Esperado vs. observado..."
                  />
                  <div class="kdev-row">
                    <button
                      type="button"
                      class={`kdev-btn ${bugRecording() ? "danger" : "primary"}`}
                      onClick={() => void toggleBugRecording()}
                    >
                      {bugRecording() ? "Parar" : "Iniciar gravação"}
                    </button>
                    <button type="button" class="kdev-btn" onClick={() => void captureBugScreenshot()}>
                      Print ({bugShots().length})
                    </button>
                    <button type="button" class="kdev-btn ok" disabled={Boolean(busy())} onClick={() => void sendBugToAI()}>
                      Enviar à IA
                    </button>
                  </div>
                  <div class="kdev-row">
                    <input
                      class="kdev-input"
                      style={{ flex: "1" }}
                      value={manualStep()}
                      onInput={(e) => setManualStep(e.currentTarget.value)}
                      onKeyDown={(e) => e.key === "Enter" && addManualBugStep()}
                      placeholder="Adicionar passo manual..."
                    />
                    <button type="button" class="kdev-btn" onClick={addManualBugStep}>
                      +
                    </button>
                  </div>
                </div>

                <div class="kdev-section">
                  <h3>
                    Evidências ({bugSteps().length} passos · {bugLogs().length} logs · {bugShots().length} prints)
                  </h3>
                  <Show when={bugShots().length > 0}>
                    <div class="kdev-thumbs">
                      <For each={bugShots()}>
                        {(shot) => (
                          <div class="kdev-thumb">
                            <img src={shot.dataUrl} alt={shot.label} />
                            <span>{shot.label}</span>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                  <Show when={bugSteps().length > 0}>
                    <pre class="kdev-pre">
                      {bugSteps()
                        .map((s, i) => `${i + 1}. [${s.at}] ${s.action} ${s.target || ""} ${s.detail || ""}`)
                        .join("\n")}
                    </pre>
                  </Show>
                  <Show when={bugLogs().length > 0}>
                    <pre class="kdev-pre">
                      {bugLogs()
                        .slice(-12)
                        .map((l) => `[${l.level.toUpperCase()}] ${l.at} ${l.message}`)
                        .join("\n")}
                    </pre>
                  </Show>
                </div>

                <Show when={savedBugs().length > 0}>
                  <div class="kdev-section">
                    <h3>Salvos ({savedBugs().length})</h3>
                    <For each={savedBugs().slice(0, 5)}>
                      {(rec) => (
                        <div class="kdev-row" style={{ "justify-content": "space-between" }}>
                          <span class="kdev-sub" style={{ color: "var(--kd-fg)" }}>
                            {rec.title}
                          </span>
                          <button
                            type="button"
                            class="kdev-btn"
                            onClick={() =>
                              void devIpc({ action: "bugs.build-prompt", recording: rec }).then((res) =>
                                sendToActiveChat(
                                  String(res.prompt || ""),
                                  rec.screenshots.slice(0, 4).map((s, i) => ({ uri: s.dataUrl, name: `bug-${i + 1}.png` })),
                                  `Bug · ${rec.title}`,
                                ),
                              )
                            }
                          >
                            Reenviar
                          </button>
                        </div>
                      )}
                    </For>
                  </div>
                </Show>
              </Match>
            </Switch>
          </div>
        </aside>
      </Portal>
    </Show>
  )
}
