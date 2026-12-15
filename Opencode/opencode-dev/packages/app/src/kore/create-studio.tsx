import { StudioLab } from "./studio-lab"
import { renderFilm } from "./slide-film"
import { createEffect, createSignal, For, Match, onCleanup, onMount, Show, Switch } from "solid-js"
import { Portal } from "solid-js/web"
import { Session } from "@opencode/schema/session"
import { SessionMessage } from "@opencode/schema/session-message"
import {
  concatPcmWithSilence,
  detectSpeechSegments,
  encodeWav16,
  formatSrt,
  formatVtt,
  type PresentationDeck,
  type PresentationSlide,
  type SubtitleCue,
  type TimeSegment,
} from "@opencode/util/kore-office"
import { useGlobal } from "@/runtime/server/runtime"
import { ServerConnection, useServers } from "@/runtime/server/registry"
import { useTabs, type Tab } from "@/shell/tabs/tabs"
import { emitKoreToast, getKoreBridge } from "./api"
import { sentences } from "./voice-audio"
import "./create-studio.css"

type StudioTool =
  | "image"
  | "slides"
  | "video"
  | "thumb"
  | "meeting"
  | "narration"
  | "podcast"
  | "website"
  | "export"
type StudioView = "menu" | StudioTool

const STUDIO_TOOLS: Array<{ id: StudioTool; label: string; short: string; desc: string }> = [
  { id: "image", label: "Editor de imagens com IA", short: "Imagens", desc: "Ajuste filtros, recorte, texto e peça edições via chat" },
  { id: "slides", label: "Geração de apresentações", short: "Slides", desc: "Cria slides completos com IA e exporta PowerPoint e PDF" },
  { id: "video", label: "Editor de vídeos", short: "Vídeos", desc: "Cortes automáticos de silêncio e legendas sincronizadas" },
  { id: "thumb", label: "Criação de thumbnails", short: "Thumbnails", desc: "Estúdio 1280×720 com templates de alto impacto e PNG" },
  { id: "meeting", label: "Transcrição de reuniões", short: "Reuniões", desc: "Grava ou importa áudio, transcreve e gera ata em Word/PDF" },
  { id: "narration", label: "Geração de narrações", short: "Narração", desc: "Transforma roteiros em áudio falado WAV pronto para usar" },
  { id: "podcast", label: "Documentos em podcasts", short: "Podcast", desc: "Converte documentos em diálogo natural de 2 apresentadores" },
  { id: "website", label: "Criação de sites", short: "Sites", desc: "Descreva o site, veja funcionando ao vivo e exporte HTML" },
  { id: "export", label: "Exportação Office & PDF", short: "Exportar", desc: "Gera arquivos reais em PDF, Word, PowerPoint e Excel" },
]

const DECK_PREVIEW_COLORS: Record<PresentationDeck["theme"], { bg: string; fg: string; accent: string }> = {
  dark: { bg: "#0F131D", fg: "#F4F6FF", accent: "#70E7BC" },
  light: { bg: "#FFFFFF", fg: "#161A26", accent: "#2563EB" },
  neon: { bg: "#0B0D17", fg: "#F8FAFC", accent: "#A78BFA" },
  editorial: { bg: "#FAF6F0", fg: "#1C1917", accent: "#C2410C" },
}

function uint8ToBase64(bytes: Uint8Array): string {
  let bin = ""
  const step = 0x8000
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + step)))
  }
  return btoa(bin)
}

async function decodeToMono16k(arrayBuf: ArrayBuffer): Promise<{ samples: Float32Array; duration: number }> {
  const ctx = new AudioContext()
  try {
    const decoded = await ctx.decodeAudioData(arrayBuf.slice(0))
    const targetLen = Math.max(1, Math.ceil(decoded.duration * 16000))
    const offline = new OfflineAudioContext(1, targetLen, 16000)
    const src = offline.createBufferSource()
    src.buffer = decoded
    src.connect(offline.destination)
    src.start(0)
    const rendered = await offline.startRendering()
    return { samples: rendered.getChannelData(0).slice(), duration: decoded.duration }
  } finally {
    await ctx.close().catch(() => {})
  }
}

function StudioToolIcon(props: { id: StudioTool }) {
  return (
    <Switch>
      <Match when={props.id === "image"}>
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5">
          <rect x="2.5" y="3.5" width="15" height="13" rx="2" />
          <circle cx="7" cy="7.5" r="1.4" />
          <path d="M3 14.5 7.5 10l3.5 3.5 2.5-2.5 3.5 3.5" stroke-linejoin="round" />
        </svg>
      </Match>
      <Match when={props.id === "slides"}>
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5">
          <rect x="2.5" y="3.5" width="15" height="10.5" rx="2" />
          <path d="M10 14v3M7 17h6M6 7.5h8M6 10.5h5" stroke-linecap="round" />
        </svg>
      </Match>
      <Match when={props.id === "video"}>
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5">
          <rect x="2.5" y="4" width="11" height="12" rx="2" />
          <path d="m13.5 8 4-2.5v9L13.5 12" stroke-linejoin="round" />
        </svg>
      </Match>
      <Match when={props.id === "thumb"}>
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5">
          <rect x="2.5" y="4" width="15" height="12" rx="2" />
          <path d="m8.5 7.5 4.5 2.5-4.5 2.5v-5Z" fill="currentColor" />
        </svg>
      </Match>
      <Match when={props.id === "meeting"}>
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5">
          <rect x="7.2" y="2.8" width="5.6" height="9" rx="2.8" />
          <path d="M4.5 9.5a5.5 5.5 0 0 0 11 0M10 15v2.5M7.5 17.5h5" stroke-linecap="round" />
        </svg>
      </Match>
      <Match when={props.id === "narration"}>
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5">
          <path d="M3 10v0M6 7v6M9.5 4.5v11M13 7v6M16.5 9v2" stroke-linecap="round" />
        </svg>
      </Match>
      <Match when={props.id === "podcast"}>
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5">
          <path d="M4 11a6 6 0 1 1 12 0" />
          <rect x="3" y="11" width="3" height="5" rx="1.2" />
          <rect x="14" y="11" width="3" height="5" rx="1.2" />
        </svg>
      </Match>
      <Match when={props.id === "website"}>
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5">
          <circle cx="10" cy="10" r="7" />
          <path d="M3.2 10h13.6M10 3a10 10 0 0 1 0 14M10 3a10 10 0 0 0 0 14" />
        </svg>
      </Match>
      <Match when={props.id === "export"}>
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5">
          <path d="M5 3h7l4 4v10H5V3Z" stroke-linejoin="round" />
          <path d="M12 3v4h4M8 12h4M10 10v4" stroke-linecap="round" />
        </svg>
      </Match>
    </Switch>
  )
}

export function launchCreateStudio(tool?: StudioTool) {
  window.dispatchEvent(new CustomEvent("kore:create-studio", { detail: { tool } }))
}

export function CreateStudioLaunch() {
  return (
    <Show when={getKoreBridge()?.create}>
      <button
        type="button"
        class="kcs-open"
        title="Kore Studio · Criação de conteúdo (Imagens, Slides, Vídeos, Podcast, Sites e Office)"
        aria-label="Kore Studio"
        onClick={() => launchCreateStudio()}
      >
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5">
          <path d="m10 2.5 1.8 4.7 4.7 1.8-4.7 1.8L10 15.5l-1.8-4.7L3.5 9l4.7-1.8L10 2.5Z" stroke-linejoin="round" />
        </svg>
      </button>
    </Show>
  )
}

export function KoreCreateStudio(props: { current: () => Tab | undefined }) {
  const bridge = getKoreBridge()
  if (!bridge?.create) return null
  const createIpc = bridge.create

  const global = useGlobal()
  const servers = useServers()
  const tabs = useTabs()

  const [open, setOpen] = createSignal(false)
  const [view, setView] = createSignal<StudioView>("menu")
  const [dockWidth, setDockWidth] = createSignal(470)
  const [dragging, setDragging] = createSignal(false)
  const [busy, setBusy] = createSignal("")
  const [errorMsg, setErrorMsg] = createSignal("")
  const [lastSavedPath, setLastSavedPath] = createSignal("")

  // 1. Image Editor state
  let imgCanvasRef: HTMLCanvasElement | undefined
  let loadedImg: HTMLImageElement | null = null
  const [imgBrightness, setImgBrightness] = createSignal(100)
  const [imgContrast, setImgContrast] = createSignal(100)
  const [imgSaturate, setImgSaturate] = createSignal(100)
  const [imgBlur, setImgBlur] = createSignal(0)
  const [imgText, setImgText] = createSignal("")
  const [imgTextColor, setImgTextColor] = createSignal("#ffffff")
  const [imgAiPrompt, setImgAiPrompt] = createSignal("")

  // 2. Slides state
  const [deckTopic, setDeckTopic] = createSignal("")
  const [deckCount, setDeckCount] = createSignal(5)
  const [deckTheme, setDeckTheme] = createSignal<PresentationDeck["theme"]>("dark")
  const [seconds, setSeconds] = createSignal(6)
  const [deckSlides, setDeckSlides] = createSignal<PresentationSlide[]>([
    {
      title: "Título da Apresentação",
      subtitle: "Subtítulo ou resumo principal",
      bullets: ["Primeiro ponto-chave", "Segundo ponto com impacto", "Próximo passo"],
    },
  ])
  const [slideIdx, setSlideIdx] = createSignal(0)

  // 3. Video Editor state
  let videoRef: HTMLVideoElement | undefined
  const [videoUrl, setVideoUrl] = createSignal("")
  const [videoName, setVideoName] = createSignal("")
  const [videoFilePath, setVideoFilePath] = createSignal("")
  const [videoBuffer, setVideoBuffer] = createSignal<ArrayBuffer | null>(null)
  const [videoSegments, setVideoSegments] = createSignal<TimeSegment[]>([])
  const [videoCues, setVideoCues] = createSignal<SubtitleCue[]>([])
  const [silenceThreshold, setSilenceThreshold] = createSignal(0.022)
  const [previewCutsOn, setPreviewCutsOn] = createSignal(true)
  const [activeSubtitle, setActiveSubtitle] = createSignal("")

  // 4. Thumbnail state
  let thumbCanvasRef: HTMLCanvasElement | undefined
  let thumbBgImg: HTMLImageElement | null = null
  const [thumbTitle, setThumbTitle] = createSignal("COMO DOMINAR IA EM 2026")
  const [thumbBadge, setThumbBadge] = createSignal("NOVO")
  const [thumbAccent, setThumbAccent] = createSignal("#70e7bc")
  const [thumbTemplate, setThumbTemplate] = createSignal<"impact" | "neon" | "split" | "minimal">("impact")
  const [thumbIdeas, setThumbIdeas] = createSignal<string[]>([])

  // 5. Meeting Transcription state
  const [meetingRecording, setMeetingRecording] = createSignal(false)
  const [meetingTranscript, setMeetingTranscript] = createSignal("")
  const [meetingSummary, setMeetingSummary] = createSignal("")
  let mediaRecorder: MediaRecorder | null = null
  let recordedChunks: Blob[] = []

  // 6. Narration state
  const [narrText, setNarrText] = createSignal("")
  const [narrVoice, setNarrVoice] = createSignal<"dora" | "alex" | "santa">("dora")
  const [narrAudioUrl, setNarrAudioUrl] = createSignal("")
  const [narrWavBytes, setNarrWavBytes] = createSignal<Uint8Array | null>(null)

  // 7. Document-to-Podcast state
  const [podSourceName, setPodSourceName] = createSignal("")
  const [podSourceText, setPodSourceText] = createSignal("")
  const [podScript, setPodScript] = createSignal("")
  const [podAudioUrl, setPodAudioUrl] = createSignal("")
  const [podWavBytes, setPodWavBytes] = createSignal<Uint8Array | null>(null)

  // 8. Website Generator state
  const [siteDesc, setSiteDesc] = createSignal("")
  const [siteStyle, setSiteStyle] = createSignal("moderno escuro")
  const [siteHtml, setSiteHtml] = createSignal("")

  // 9. Office & PDF Export state
  const [expTitle, setExpTitle] = createSignal("Documento Kore")
  const [expContent, setExpContent] = createSignal("# Resumo Executivo\n\n- Ponto 1\n- Ponto 2\n\nTexto detalhado aqui.")
  const [expTable, setExpTable] = createSignal("Item,Categoria,Valor\nKore Studio,Software,0\nTempo economizado,Horas,12")

  createEffect(() => {
    const root = document.documentElement
    if (open()) {
      root.dataset.kcsOpen = "1"
      root.style.setProperty("--kcs-dock-width", `${dockWidth()}px`)
    } else {
      delete root.dataset.kcsOpen
      root.style.removeProperty("--kcs-dock-width")
    }
  })

  const getServer = () => {
    const conn = servers.visible.find((c) => c.type === "sidecar")
    if (!conn) throw Error("Servidor local do Kore não conectado.")
    const key = ServerConnection.key(conn)
    const ctx = global.serverCtx(key)
    if (!ctx) throw Error("Servidor local iniciando.")
    return { key, ctx, api: ctx.sdk.api }
  }

  const resolveDir = async () => {
    try {
      const { ctx, api } = getServer()
      const cur = props.current()
      if (cur?.type === "session") {
        const s = await api.session.get({ sessionID: cur.sessionId }).catch(() => null)
        if (s?.location?.directory) return s.location.directory
      }
      if (cur?.type === "draft" && cur.directory) return cur.directory
      const p = ctx.projects.list()[0]
      if (p?.worktree) return p.worktree
    } catch {
      // Fallback
    }
    return (await bridge.dotDirectory?.().catch(() => "")) || "."
  }

  const askModel = async (prompt: string, title: string): Promise<string> => {
    const { api } = getServer()
    const directory = await resolveDir()
    const sessionID = Session.ID.create()
    await api.session.create({ id: sessionID, title, location: { directory } })
    await api.session.prompt({
      sessionID,
      id: SessionMessage.ID.create(),
      delivery: "steer",
      text: prompt,
      files: [],
    } as Parameters<typeof api.session.prompt>[0])

    for (let i = 0; i < 240; i++) {
      await new Promise((r) => setTimeout(r, 450))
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
      if (assistant.error?.message) throw Error(assistant.error.message)
      const text = (assistant.content ?? [])
        .filter((p) => p.type === "text" && typeof p.text === "string")
        .map((p) => p.text)
        .join("\n")
        .trim()
      if (text && assistant.time?.completed && assistant.content?.at(-1)?.type !== "tool") return text
    }
    throw Error("Tempo limite aguardando resposta da IA.")
  }

  const sendToChat = async (text: string, files: Array<{ uri: string; name: string }> = [], title = "Kore Studio") => {
    const { key, api } = getServer()
    const cur = props.current()
    let sessionID = cur?.type === "session" ? cur.sessionId : ""
    if (!sessionID) {
      sessionID = Session.ID.create()
      await api.session.create({ id: sessionID, title, location: { directory: await resolveDir() } })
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

  const ensureVoicePrepared = async () => {
    if (!bridge.studio) throw Error("Motor de voz do Kore indisponível.")
    const res = await bridge.studio({ action: "voice", command: "prepare", hd: false })
    if (res?.error) throw Error(String(res.error))
  }

  const synthesizeLine = async (text: string, voice: string): Promise<{ samples: Float32Array; sampleRate: number }> => {
    if (!bridge.studio) throw Error("Motor de voz indisponível.")
    const res = await bridge.studio({ action: "voice", command: "speak", text, voice })
    if (res?.error) throw Error(String(res.error))
    return {
      samples: res.samples instanceof Float32Array ? res.samples : new Float32Array(res.samples || []),
      sampleRate: Number(res.sampleRate) || 24000,
    }
  }

  const transcribe16kChunks = async (samples: Float32Array, chunkSec = 18): Promise<SubtitleCue[]> => {
    await ensureVoicePrepared()
    const sr = 16000
    const step = sr * chunkSec
    const cues: SubtitleCue[] = []
    for (let off = 0; off < samples.length; off += step) {
      const end = Math.min(samples.length, off + step)
      const slice = samples.slice(off, end)
      if (slice.length < sr * 0.4) continue
      const text: string = await bridge.studio!({ action: "voice", command: "transcribe", samples: slice })
      if (typeof text === "string" && text.trim()) {
        cues.push({
          start: Number((off / sr).toFixed(2)),
          end: Number((end / sr).toFixed(2)),
          text: text.trim(),
        })
      }
    }
    return cues
  }

  // --- 1. Image Canvas drawing ---
  const renderImageCanvas = () => {
    const canvas = imgCanvasRef
    if (!canvas) return
    const ctx = canvas.getContext("2d")
    if (!ctx) return
    const w = loadedImg ? Math.min(1280, loadedImg.naturalWidth || 960) : 960
    const h = loadedImg ? Math.round((w / (loadedImg.naturalWidth || 960)) * (loadedImg.naturalHeight || 540)) : 540
    canvas.width = w
    canvas.height = h
    ctx.clearRect(0, 0, w, h)
    ctx.filter = `brightness(${imgBrightness()}%) contrast(${imgContrast()}%) saturate(${imgSaturate()}%) blur(${imgBlur()}px)`
    if (loadedImg) {
      ctx.drawImage(loadedImg, 0, 0, w, h)
    } else {
      const g = ctx.createLinearGradient(0, 0, w, h)
      g.addColorStop(0, "#141926")
      g.addColorStop(1, "#1e293b")
      ctx.fillStyle = g
      ctx.fillRect(0, 0, w, h)
    }
    ctx.filter = "none"
    if (imgText().trim()) {
      ctx.font = `700 ${Math.round(w * 0.055)}px "Segoe UI", sans-serif`
      ctx.textAlign = "center"
      ctx.textBaseline = "bottom"
      ctx.lineWidth = Math.max(4, Math.round(w * 0.006))
      ctx.strokeStyle = "rgba(0,0,0,0.75)"
      ctx.strokeText(imgText(), w / 2, h - 32)
      ctx.fillStyle = imgTextColor()
      ctx.fillText(imgText(), w / 2, h - 32)
    }
  }

  createEffect(() => {
    void imgBrightness()
    void imgContrast()
    void imgSaturate()
    void imgBlur()
    void imgText()
    void imgTextColor()
    if (open() && view() === "image") queueMicrotask(renderImageCanvas)
  })

  // --- 4. Thumbnail 1280x720 drawing ---
  const renderThumbCanvas = () => {
    const canvas = thumbCanvasRef
    if (!canvas) return
    const ctx = canvas.getContext("2d")
    if (!ctx) return
    const w = 1280
    const h = 720
    canvas.width = w
    canvas.height = h
    const accent = thumbAccent()
    const tpl = thumbTemplate()

    if (thumbBgImg) {
      ctx.drawImage(thumbBgImg, 0, 0, w, h)
      ctx.fillStyle = "rgba(8, 10, 16, 0.56)"
      ctx.fillRect(0, 0, w, h)
    } else {
      const g = ctx.createLinearGradient(0, 0, w, h)
      if (tpl === "neon") {
        g.addColorStop(0, "#090b16")
        g.addColorStop(1, "#1e123b")
      } else if (tpl === "minimal") {
        g.addColorStop(0, "#111317")
        g.addColorStop(1, "#1c2028")
      } else {
        g.addColorStop(0, "#0d1322")
        g.addColorStop(1, "#1a2845")
      }
      ctx.fillStyle = g
      ctx.fillRect(0, 0, w, h)
    }

    // Accent visual block
    if (tpl === "split") {
      ctx.fillStyle = accent
      ctx.fillRect(0, 0, 26, h)
    } else if (tpl === "impact") {
      ctx.fillStyle = accent
      ctx.globalAlpha = 0.16
      ctx.beginPath()
      ctx.arc(w - 180, 140, 320, 0, Math.PI * 2)
      ctx.fill()
      ctx.globalAlpha = 1
    }

    // Badge
    if (thumbBadge().trim()) {
      ctx.font = '800 34px "Segoe UI", sans-serif'
      const bw = ctx.measureText(thumbBadge().toUpperCase()).width + 44
      ctx.fillStyle = accent
      ctx.beginPath()
      ctx.roundRect(76, 76, bw, 56, 12)
      ctx.fill()
      ctx.fillStyle = "#0b0d12"
      ctx.textAlign = "left"
      ctx.textBaseline = "middle"
      ctx.fillText(thumbBadge().toUpperCase(), 98, 105)
    }

    // Wrapped giant headline
    ctx.font = '900 84px "Segoe UI", sans-serif'
    ctx.textAlign = "left"
    ctx.textBaseline = "top"
    const words = thumbTitle().trim().split(/\s+/)
    const lines: string[] = []
    let line = ""
    for (const word of words) {
      const test = line ? `${line} ${word}` : word
      if (ctx.measureText(test).width > w - 160 && line) {
        lines.push(line)
        line = word
      } else {
        line = test
      }
    }
    if (line) lines.push(line)
    let y = 190
    for (const l of lines.slice(0, 4)) {
      ctx.lineWidth = 14
      ctx.strokeStyle = "rgba(0,0,0,0.82)"
      ctx.strokeText(l, 76, y)
      ctx.fillStyle = "#ffffff"
      ctx.fillText(l, 76, y)
      y += 102
    }
  }

  createEffect(() => {
    void thumbTitle()
    void thumbBadge()
    void thumbAccent()
    void thumbTemplate()
    if (open() && view() === "thumb") queueMicrotask(renderThumbCanvas)
  })

  // --- Slides AI generation ---
  const generateSlidesWithAi = async () => {
    const topic = deckTopic().trim()
    if (!topic) {
      setErrorMsg("Digite o tema da apresentação.")
      return
    }
    setErrorMsg("")
    setBusy("Gerando slides com IA…")
    try {
      const raw = await askModel(
        `Crie uma apresentação profissional em português sobre "${topic}" com exatamente ${deckCount()} slides.
Abra com uma capa sem tópicos. Desenvolva uma ideia por página com título que comunique a conclusão, subtítulo curto e até quatro tópicos concretos. Termine com uma ação. Não invente estatísticas. Inclua notas de apresentação.
Responda APENAS com um JSON válido no formato:
[{"notes":"...","title":"...","subtitle":"...","bullets":["...","...","..."]}]`,
        `Slides · ${topic.slice(0, 40)}`,
      )
      const match = raw.match(/\[[\s\S]*\]/)
      if (match) {
        const parsed = JSON.parse(match[0]) as PresentationSlide[]
        if (Array.isArray(parsed) && parsed.length > 0) {
          setDeckSlides(
            parsed.map((s) => ({
              title: String(s.title || "Slide"),
              notes: String(s.notes || ""),
              subtitle: s.subtitle ? String(s.subtitle) : "",
              bullets: Array.isArray(s.bullets) ? s.bullets.map(String) : [],
            })),
          )
          setSlideIdx(0)
          emitKoreToast(`${parsed.length} slides gerados!`)
          return
        }
      }
      throw Error("A IA não retornou o JSON esperado — tente novamente.")
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy("")
    }
  }

  // --- Video Editor actions ---
  const onVideoUpload = async (file: File) => {
    setErrorMsg("")
    if (videoUrl()) URL.revokeObjectURL(videoUrl())
    setVideoUrl(URL.createObjectURL(file))
    setVideoName(file.name)
    setVideoFilePath(((window as any).electron?.getPathForFile?.(file) as string) || "")
    setVideoSegments([])
    setVideoCues([])
    setVideoBuffer(await file.arrayBuffer())
    emitKoreToast(`Vídeo carregado: ${file.name}`)
  }

  const runVideoAutoCut = async () => {
    const buf = videoBuffer()
    if (!buf) return setErrorMsg("Carregue um vídeo primeiro.")
    setErrorMsg("")
    setBusy("Analisando áudio para cortar silêncios…")
    try {
      const { samples } = await decodeToMono16k(buf)
      const segs = detectSpeechSegments(samples, 16000, silenceThreshold(), 0.65, 0.12)
      setVideoSegments(segs)
      emitKoreToast(`${segs.length} trecho(s) com fala detectados!`)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy("")
    }
  }

  const runVideoSubtitles = async () => {
    const buf = videoBuffer()
    if (!buf) return setErrorMsg("Carregue um vídeo primeiro.")
    setErrorMsg("")
    setBusy("Gerando legendas automáticas…")
    try {
      const { samples } = await decodeToMono16k(buf)
      const cues = await transcribe16kChunks(samples, 15)
      setVideoCues(cues)
      emitKoreToast(`${cues.length} legenda(s) gerada(s)!`)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy("")
    }
  }

  const exportCutVideo = async () => {
    const segs = videoSegments()
    if (!segs.length) return setErrorMsg("Clique em Cortar silêncios primeiro.")
    setErrorMsg("")
    setBusy("Exportando vídeo cortado…")
    try {
      if (videoFilePath()) {
        const ff = await createIpc({ action: "video.ffmpeg-cut", inputPath: videoFilePath(), segments: segs })
        if (ff?.ok) {
          setLastSavedPath(ff.path)
          emitKoreToast("Vídeo MP4 cortado salvo!")
          return
        }
        if (ff?.canceled) return
      }
      // Browser fallback: canvas + MediaRecorder WebM with burned subtitles
      const vid = videoRef
      if (!vid) throw Error("Player de vídeo indisponível.")
      const canvas = document.createElement("canvas")
      canvas.width = vid.videoWidth || 1280
      canvas.height = vid.videoHeight || 720
      const ctx = canvas.getContext("2d")!
      const stream = canvas.captureStream(30)
      const vidStream = (vid as unknown as { captureStream?: () => MediaStream }).captureStream?.()
      vidStream?.getAudioTracks().forEach((track) => stream.addTrack(track))
      const rec = new MediaRecorder(stream, { mimeType: "video/webm" })
      const chunks: Blob[] = []
      rec.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data)
      }
      const done = new Promise<Blob>((resolve) => {
        rec.onstop = () => resolve(new Blob(chunks, { type: "video/webm" }))
      })
      rec.start()
      for (const seg of segs) {
        vid.currentTime = seg.start
        await vid.play()
        while (vid.currentTime < seg.end && !vid.paused) {
          ctx.drawImage(vid, 0, 0, canvas.width, canvas.height)
          const cue = videoCues().find((c) => vid.currentTime >= c.start && vid.currentTime <= c.end)
          if (cue) {
            ctx.font = `700 ${Math.round(canvas.height * 0.05)}px "Segoe UI", sans-serif`
            ctx.textAlign = "center"
            ctx.fillStyle = "rgba(0,0,0,0.72)"
            const tw = ctx.measureText(cue.text).width + 32
            ctx.fillRect((canvas.width - tw) / 2, canvas.height - 76, tw, 46)
            ctx.fillStyle = "#fff"
            ctx.fillText(cue.text, canvas.width / 2, canvas.height - 44)
          }
          await new Promise((r) => setTimeout(r, 33))
        }
        vid.pause()
      }
      rec.stop()
      const blob = await done
      const bytes = new Uint8Array(await blob.arrayBuffer())
      const saved = await createIpc({
        action: "export.file",
        name: (videoName().replace(/\.[^.]+$/, "") || "video") + "-cortado.webm",
        ext: ".webm",
        filterName: "Vídeo WebM",
        base64: uint8ToBase64(bytes),
      })
      if (saved?.ok) {
        setLastSavedPath(saved.path)
        emitKoreToast("Vídeo WebM cortado salvo!")
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy("")
    }
  }

  // --- Meeting Transcription ---
  const toggleMeetingRecord = async () => {
    if (meetingRecording()) {
      mediaRecorder?.stop()
      setMeetingRecording(false)
      return
    }
    setErrorMsg("")
    try {
      const mic = await navigator.mediaDevices.getUserMedia({ audio: true })
      recordedChunks = []
      mediaRecorder = new MediaRecorder(mic)
      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size) recordedChunks.push(e.data)
      }
      mediaRecorder.onstop = async () => {
        mic.getTracks().forEach((t) => t.stop())
        const blob = new Blob(recordedChunks, { type: "audio/webm" })
        setBusy("Transcrevendo reunião gravada…")
        try {
          const { samples } = await decodeToMono16k(await blob.arrayBuffer())
          const cues = await transcribe16kChunks(samples, 20)
          const formatted = cues
            .map((c) => `[${String(Math.floor(c.start / 60)).padStart(2, "0")}:${String(Math.floor(c.start % 60)).padStart(2, "0")}] ${c.text}`)
            .join("\n")
          setMeetingTranscript(formatted || "Nenhuma fala detectada.")
          emitKoreToast("Reunião transcrita!")
        } catch (err) {
          setErrorMsg(err instanceof Error ? err.message : String(err))
        } finally {
          setBusy("")
        }
      }
      mediaRecorder.start()
      setMeetingRecording(true)
      emitKoreToast("Gravando reunião… clique em Parar quando terminar.")
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    }
  }

  const transcribeMeetingFile = async (file: File) => {
    setErrorMsg("")
    setBusy(`Transcrevendo ${file.name}…`)
    try {
      const { samples } = await decodeToMono16k(await file.arrayBuffer())
      const cues = await transcribe16kChunks(samples, 20)
      const formatted = cues
        .map((c) => `[${String(Math.floor(c.start / 60)).padStart(2, "0")}:${String(Math.floor(c.start % 60)).padStart(2, "0")}] ${c.text}`)
        .join("\n")
      setMeetingTranscript(formatted || "Nenhuma fala detectada no arquivo.")
      emitKoreToast("Áudio transcrito!")
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy("")
    }
  }

  // --- Narration WAV generation ---
  const generateNarration = async () => {
    const text = narrText().trim()
    if (!text) return setErrorMsg("Digite ou cole o texto da narração.")
    setErrorMsg("")
    setBusy("Gerando narração em áudio…")
    try {
      await ensureVoicePrepared()
      const splitParts = sentences(text)
      const parts = splitParts.length ? splitParts : [text]
      const chunks: Float32Array[] = []
      let sr = 24000
      for (const part of parts) {
        const res = await synthesizeLine(part, narrVoice())
        sr = res.sampleRate
        chunks.push(res.samples)
      }
      const merged = concatPcmWithSilence(chunks, sr, 0.28)
      const wav = encodeWav16(merged, sr)
      setNarrWavBytes(wav)
      if (narrAudioUrl()) URL.revokeObjectURL(narrAudioUrl())
      setNarrAudioUrl(URL.createObjectURL(new Blob([wav.buffer as ArrayBuffer], { type: "audio/wav" })))
      emitKoreToast("Narração pronta para ouvir e salvar!")
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy("")
    }
  }

  // --- Document-to-Podcast (2 voices: Dora + Alex) ---
  const generatePodcastScript = async () => {
    const src = podSourceText().trim()
    if (!src) return setErrorMsg("Carregue um documento ou cole o texto primeiro.")
    setErrorMsg("")
    setBusy("Transformando documento em roteiro de podcast…")
    try {
      const script = await askModel(
        `Converta o documento abaixo em um roteiro curto, envolvente e natural de podcast em português entre dois apresentadores: Dora e Alex.
Use EXATAMENTE o formato de uma fala por linha começando com "Dora:" ou "Alex:" (sem Markdown, 8 a 14 falas).

Documento:
${src.slice(0, 12000)}`,
        "Roteiro de Podcast",
      )
      setPodScript(script)
      emitKoreToast("Roteiro de podcast criado!")
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy("")
    }
  }

  const producePodcastAudio = async () => {
    const lines = podScript()
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
    if (!lines.length) return setErrorMsg("Gere ou escreva o roteiro primeiro.")
    setErrorMsg("")
    setBusy("Sintetizando vozes de Dora e Alex…")
    try {
      await ensureVoicePrepared()
      const chunks: Float32Array[] = []
      let sr = 24000
      for (const line of lines) {
        const m = line.match(/^(dora|alex|santa)\s*:\s*(.+)$/i)
        const voice = m ? m[1]!.toLowerCase() : "dora"
        const spoken = (m ? m[2]! : line).replace(/[*_`#]/g, "").trim()
        if (!spoken) continue
        const res = await synthesizeLine(spoken, voice)
        sr = res.sampleRate
        chunks.push(res.samples)
      }
      const merged = concatPcmWithSilence(chunks, sr, 0.35)
      const wav = encodeWav16(merged, sr)
      setPodWavBytes(wav)
      if (podAudioUrl()) URL.revokeObjectURL(podAudioUrl())
      setPodAudioUrl(URL.createObjectURL(new Blob([wav.buffer as ArrayBuffer], { type: "audio/wav" })))
      emitKoreToast("Podcast em áudio pronto!")
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy("")
    }
  }

  // --- Website Generator ---
  const generateWebsite = async () => {
    const desc = siteDesc().trim()
    if (!desc) return setErrorMsg("Descreva o site que você quer criar.")
    setErrorMsg("")
    setBusy("Gerando site completo…")
    try {
      const raw = await askModel(
        `Crie um site completo em um único arquivo HTML5 responsivo e bonito (${siteStyle()}) em português brasileiro para:
"${desc}"
Inclua CSS moderno dentro de <style> e interatividade real dentro de <script>. Retorne APENAS o código HTML completo começando com <!doctype html>.`,
        `Site · ${desc.slice(0, 36)}`,
      )
      const fenced = raw.match(/```html\s*([\s\S]*?)```/i)
      const html = fenced ? fenced[1]!.trim() : raw.slice(Math.max(0, raw.toLowerCase().indexOf("<!doctype")))
      setSiteHtml(html.trim())
      emitKoreToast("Site gerado! Veja o preview ao vivo.")
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy("")
    }
  }

  const saveAndToast = async (promise: Promise<any>, label: string) => {
    setErrorMsg("")
    setBusy(`Exportando ${label}…`)
    try {
      const res = await promise
      if (res?.canceled) return
      if (!res?.ok) throw Error(res?.error || `Falha ao exportar ${label}.`)
      setLastSavedPath(String(res.path || ""))
      emitKoreToast(`${label} salvo com sucesso!`)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy("")
    }
  }

  const startResize = (e: MouseEvent) => {
    e.preventDefault()
    setDragging(true)
    const onMove = (ev: MouseEvent) => {
      const maxW = Math.max(480, Math.floor(window.innerWidth * 0.65))
      setDockWidth(Math.min(maxW, Math.max(360, window.innerWidth - ev.clientX)))
    }
    const onUp = () => {
      setDragging(false)
      window.removeEventListener("mousemove", onMove)
      window.removeEventListener("mouseup", onUp)
    }
    window.addEventListener("mousemove", onMove)
    window.addEventListener("mouseup", onUp)
  }

  onMount(() => {
    const onLaunch = (e: Event) => {
      const detail = (e as CustomEvent<{ tool?: StudioTool }>).detail
      if (open() && !detail?.tool) {
        setOpen(false)
        return
      }
      window.dispatchEvent(new CustomEvent("kore:dock-exclusive", { detail: { owner: "studio" } }))
      setView(detail?.tool ?? "menu")
      setOpen(true)
    }
    const onExclusive = (e: Event) => {
      if ((e as CustomEvent<{ owner?: string }>).detail?.owner !== "studio") setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "s") {
        e.preventDefault()
        if (open()) setOpen(false)
        else {
          window.dispatchEvent(new CustomEvent("kore:dock-exclusive", { detail: { owner: "studio" } }))
          setOpen(true)
        }
      }
    }
    window.addEventListener("kore:dock-exclusive", onExclusive)
    window.addEventListener("kore:create-studio", onLaunch)
    window.addEventListener("keydown", onKey)
    onCleanup(() => {
      window.removeEventListener("kore:dock-exclusive", onExclusive)
      window.removeEventListener("kore:create-studio", onLaunch)
      window.removeEventListener("keydown", onKey)
      delete document.documentElement.dataset.kcsOpen
      document.documentElement.style.removeProperty("--kcs-dock-width")
    })
  })

  const currentSlide = () => deckSlides()[slideIdx()] ?? deckSlides()[0]!

  return (
    <Show when={open()}>
      <Portal>
        <aside class="kcs-dock" aria-label="Kore Studio">
          <div class={`kcs-resizer ${dragging() ? "dragging" : ""}`} onMouseDown={startResize} />
          <header class="kcs-head">
            <Show when={view() !== "menu"}>
              <button type="button" class="kcs-ico-btn" onClick={() => setView("menu")} title="Voltar ao menu">
                ←
              </button>
            </Show>
            <strong>
              {view() === "menu" ? "Kore Studio · Criação" : STUDIO_TOOLS.find((t) => t.id === view())?.label}
            </strong>
            <Show when={lastSavedPath()}>
              <button
                type="button"
                class="kcs-btn"
                onClick={() => void createIpc({ action: "open.folder", path: lastSavedPath() })}
              >
                Abrir pasta
              </button>
            </Show>
            <button type="button" class="kcs-ico-btn" onClick={() => setOpen(false)} title="Fechar">
              ✕
            </button>
          </header>

          <Show when={view() !== "menu"}>
            <nav class="kcs-strip" role="tablist">
              <For each={STUDIO_TOOLS}>
                {(item) => (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={view() === item.id}
                    class={`kcs-chip ${view() === item.id ? "active" : ""}`}
                    onClick={() => setView(item.id)}
                  >
                    {item.short}
                  </button>
                )}
              </For>
            </nav>
          </Show>

          <div class="kcs-body">
            <Show when={busy()}>
              <div class="kcs-pill warn">{busy()}</div>
            </Show>
            <Show when={errorMsg()}>
              <div class="kcs-pill err">{errorMsg()}</div>
            </Show>

            <Switch>
              {/* MENU */}
              <Match when={view() === "menu"}>
                <StudioLab call={createIpc} slides={()=>deckSlides().map(s=>["# "+s.title,s.subtitle||"",...s.bullets.map(b=>"- "+b)].join("\n\n")).join("\n\n---\n\n")}/>
                <div class="kcs-menu">
                  <div class="kcs-menu-label">Criação de conteúdo ao lado do chat</div>
                  <For each={STUDIO_TOOLS}>
                    {(item) => (
                      <button type="button" class="kcs-menu-item" onClick={() => setView(item.id)}>
                        <span class="kcs-menu-ico">
                          <StudioToolIcon id={item.id} />
                        </span>
                        <span class="kcs-menu-text">
                          <strong>{item.label}</strong>
                          <span>{item.desc}</span>
                        </span>
                      </button>
                    )}
                  </For>
                </div>
              </Match>

              {/* 1. EDITOR DE IMAGENS COM IA */}
              <Match when={view() === "image"}>
                <div class="kcs-hint">
                  <strong>Como usar:</strong> carregue uma imagem, ajuste filtros ou texto ao vivo, salve em PNG ou peça edições com IA direto no chat.
                </div>
                <div class="kcs-row">
                  <label class="kcs-btn">
                    Carregar imagem
                    <input
                      type="file"
                      accept="image/*"
                      style={{ display: "none" }}
                      onChange={(e) => {
                        const file = e.currentTarget.files?.[0]
                        if (!file) return
                        const img = new Image()
                        img.onload = () => {
                          loadedImg = img
                          renderImageCanvas()
                        }
                        img.src = URL.createObjectURL(file)
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    class="kcs-btn"
                    onClick={() => {
                      setImgBrightness(100)
                      setImgContrast(100)
                      setImgSaturate(100)
                      setImgBlur(0)
                    }}
                  >
                    Resetar
                  </button>
                  <button
                    type="button"
                    class="kcs-btn"
                    onClick={() => {
                      setImgBrightness(104)
                      setImgContrast(122)
                      setImgSaturate(82)
                    }}
                  >
                    Cinema
                  </button>
                  <button
                    type="button"
                    class="kcs-btn"
                    onClick={() => {
                      setImgBrightness(102)
                      setImgContrast(128)
                      setImgSaturate(0)
                    }}
                  >
                    P&amp;B
                  </button>
                </div>
                <div class="kcs-canvas-box">
                  <canvas ref={imgCanvasRef} />
                </div>
                <div class="kcs-card">
                  <div class="kcs-grid-2">
                    <label class="kcs-sub">
                      Brilho ({imgBrightness()}%)
                      <input class="kcs-range" type="range" min="40" max="180" value={imgBrightness()} onInput={(e) => setImgBrightness(Number(e.currentTarget.value))} />
                    </label>
                    <label class="kcs-sub">
                      Contraste ({imgContrast()}%)
                      <input class="kcs-range" type="range" min="40" max="180" value={imgContrast()} onInput={(e) => setImgContrast(Number(e.currentTarget.value))} />
                    </label>
                    <label class="kcs-sub">
                      Saturação ({imgSaturate()}%)
                      <input class="kcs-range" type="range" min="0" max="200" value={imgSaturate()} onInput={(e) => setImgSaturate(Number(e.currentTarget.value))} />
                    </label>
                    <label class="kcs-sub">
                      Desfoque ({imgBlur()}px)
                      <input class="kcs-range" type="range" min="0" max="12" value={imgBlur()} onInput={(e) => setImgBlur(Number(e.currentTarget.value))} />
                    </label>
                  </div>
                  <div class="kcs-row">
                    <input
                      class="kcs-input"
                      style={{ flex: "1" }}
                      value={imgText()}
                      onInput={(e) => setImgText(e.currentTarget.value)}
                      placeholder="Texto sobreposto na imagem (opcional)"
                    />
                    <input type="color" value={imgTextColor()} onInput={(e) => setImgTextColor(e.currentTarget.value)} />
                  </div>
                  <input
                    class="kcs-input"
                    value={imgAiPrompt()}
                    onInput={(e) => setImgAiPrompt(e.currentTarget.value)}
                    placeholder="Instrução para a IA editar ou recriar esta imagem..."
                  />
                  <div class="kcs-row">
                    <button
                      type="button"
                      class="kcs-btn primary"
                      onClick={() => {
                        const dataUrl = imgCanvasRef?.toDataURL("image/png")
                        if (!dataUrl) return
                        void saveAndToast(
                          createIpc({ action: "export.file", name: "imagem-kore.png", ext: ".png", filterName: "Imagem PNG", base64: dataUrl }),
                          "PNG",
                        )
                      }}
                    >
                      Salvar PNG
                    </button>
                    <button
                      type="button"
                      class="kcs-btn"
                      onClick={() => {
                        const dataUrl = imgCanvasRef?.toDataURL("image/png")
                        if (!dataUrl) return
                        void sendToChat(
                          `[Kore Studio · Editor de imagens]\n${imgAiPrompt().trim() || "Analise esta imagem e sugira/gere melhorias visuais."}`,
                          [{ uri: dataUrl, name: "studio-image.png" }],
                          "Editor de Imagens",
                        )
                      }}
                    >
                      Editar com IA no chat
                    </button>
                  </div>
                </div>
              </Match>

              {/* 2. GERAÇÃO DE APRESENTAÇÕES */}
              <Match when={view() === "slides"}>
                <div class="kcs-hint">
                  <strong>Como usar:</strong> digite o tema, gere os slides com IA, edite qualquer texto no preview e exporte em PowerPoint real (<code>.pptx</code>) ou PDF.
                </div>
                <div class="kcs-card">
                  <input
                    class="kcs-input"
                    value={deckTopic()}
                    onInput={(e) => setDeckTopic(e.currentTarget.value)}
                    placeholder="Tema da apresentação (ex: Plano comercial 2026)"
                  />
                  <div class="kcs-row">
                    <select class="kcs-select" style={{ flex: "1" }} value={deckTheme()} onChange={(e) => setDeckTheme(e.currentTarget.value as any)}>
                      <option value="dark">Tema Escuro Executivo</option>
                      <option value="light">Tema Claro Minimalista</option>
                      <option value="neon">Tema Tech Neon</option>
                      <option value="editorial">Tema Editorial</option>
                    </select>
                    <input
                      class="kcs-input"
                      style={{ width: "80px" }}
                      type="number"
                      min="3"
                      max="12"
                      value={deckCount()}
                      onInput={(e) => setDeckCount(Math.max(3, Math.min(12, Number(e.currentTarget.value) || 5)))}
                    />
                    <button type="button" class="kcs-btn primary" disabled={Boolean(busy())} onClick={() => void generateSlidesWithAi()}>
                      Gerar com IA
                    </button>
                  </div>
                </div>

                <div
                  class="kcs-slide-stage"
                  style={{
                    background: DECK_PREVIEW_COLORS[deckTheme()].bg,
                    color: DECK_PREVIEW_COLORS[deckTheme()].fg,
                  }}
                >
                  <div class="bar" style={{ background: DECK_PREVIEW_COLORS[deckTheme()].accent }} />
                  <h4>{currentSlide().title}</h4>
                  <Show when={currentSlide().subtitle}>
                    <p class="sub">{currentSlide().subtitle}</p>
                  </Show>
                  <ul>
                    <For each={currentSlide().bullets}>{(b) => <li>{b}</li>}</For>
                  </ul>
                  <footer>
                    {slideIdx() + 1} / {deckSlides().length}
                  </footer>
                </div>

                <div class="kcs-card">
                  <div class="kcs-row" style={{ "justify-content": "space-between" }}>
                    <div class="kcs-row">
                      <button type="button" class="kcs-btn" disabled={slideIdx() <= 0} onClick={() => setSlideIdx((i) => Math.max(0, i - 1))}>
                        ←
                      </button>
                      <span class="kcs-sub">
                        Slide {slideIdx() + 1} de {deckSlides().length}
                      </span>
                      <button
                        type="button"
                        class="kcs-btn"
                        disabled={slideIdx() >= deckSlides().length - 1}
                        onClick={() => setSlideIdx((i) => Math.min(deckSlides().length - 1, i + 1))}
                      >
                        →
                      </button>
                    </div>
                    <button
                      type="button"
                      class="kcs-btn"
                      onClick={() => {
                        setDeckSlides((prev) => [...prev, { title: "Novo Slide", subtitle: "", bullets: ["Ponto 1"] }])
                        setSlideIdx(deckSlides().length - 1)
                      }}
                    >
                      + Slide
                    </button>
                  </div>
                  <input
                    class="kcs-input"
                    value={currentSlide().title}
                    onInput={(e) => {
                      const val = e.currentTarget.value
                      setDeckSlides((prev) => prev.map((s, i) => (i === slideIdx() ? { ...s, title: val } : s)))
                    }}
                    placeholder="Título do slide"
                  />
                  <textarea
                    class="kcs-textarea"
                    value={currentSlide().bullets.join("\n")}
                    onInput={(e) => {
                      const bullets = e.currentTarget.value.split("\n")
                      setDeckSlides((prev) => prev.map((s, i) => (i === slideIdx() ? { ...s, bullets } : s)))
                    }}
                    placeholder="Um tópico por linha"
                  />
                  <div class="kcs-row">
                    <button
                      type="button"
                      class="kcs-btn primary"
                      onClick={() =>
                        void saveAndToast(
                          createIpc({
                            action: "export.pptx",
                            deck: { title: deckTopic() || currentSlide().title, theme: deckTheme(), slides: deckSlides() },
                          }),
                          "PowerPoint (.pptx)",
                        )
                      }
                    >
                      Exportar PowerPoint (.pptx)
                    </button>
                    <button
                      type="button"
                      class="kcs-btn"
                      onClick={() =>
                        void saveAndToast(
                          createIpc({
                            action: "export.pdf",
                            title: deckTopic() || currentSlide().title,
                            deck: { title: deckTopic() || currentSlide().title, theme: deckTheme(), slides: deckSlides() },
                          }),
                          "PDF dos slides",
                        )
                      }
                    >
                      Exportar PDF
                    </button>
                  </div>
                  <details class="kcs-hint">
                    <summary>Gerar vídeo dos slides · Full HD</summary>
                    <p>MP4 sem áudio, com abertura e fechamento suaves. Requer FFmpeg instalado.</p>
                    <div class="kcs-row">
                      <select aria-label="Duração por slide" value={seconds()} onChange={e=>setSeconds(Number(e.currentTarget.value))}>
                        <For each={[3,6,10,15]}>{n=><option value={n}>{n} s por slide</option>}</For>
                      </select>
                      <button type="button" class="kcs-btn primary" disabled={!!busy()} onClick={()=>{
                        const deck={title:deckTopic()||currentSlide().title,theme:deckTheme(),slides:deckSlides()}
                        const duration=seconds()
                        void saveAndToast(renderFilm(deck).then(frames=>createIpc({action:"video.deck",frames,title:deck.title,seconds:duration})),"MP4")
                      }}>Exportar MP4 · {seconds()*deckSlides().length} s</button>
                    </div>
                  </details>
                </div>
              </Match>

              {/* 3. EDITOR DE VÍDEOS COM CORTES AUTOMÁTICOS E LEGENDAS */}
              <Match when={view() === "video"}>
                <button type="button" class="kcs-btn" onClick={()=>setView("slides")}>Criar vídeo a partir de slides</button>
                <div class="kcs-hint">
                  <strong>Como usar:</strong> carregue um vídeo, clique em <strong>Cortar silêncios</strong> e <strong>Gerar legendas</strong>. O player pula os silêncios ao vivo e exporta o vídeo cortado + arquivo <code>.srt</code>.
                </div>
                <div class="kcs-row">
                  <label class="kcs-btn primary">
                    Carregar vídeo
                    <input
                      type="file"
                      accept="video/*"
                      style={{ display: "none" }}
                      onChange={(e) => {
                        const f = e.currentTarget.files?.[0]
                        if (f) void onVideoUpload(f)
                      }}
                    />
                  </label>
                  <button type="button" class="kcs-btn" disabled={!videoBuffer() || Boolean(busy())} onClick={() => void runVideoAutoCut()}>
                    Cortar silêncios
                  </button>
                  <button type="button" class="kcs-btn" disabled={!videoBuffer() || Boolean(busy())} onClick={() => void runVideoSubtitles()}>
                    Gerar legendas
                  </button>
                </div>

                <Show when={videoUrl()}>
                  <div class="kcs-video-wrap">
                    <video
                      ref={videoRef}
                      src={videoUrl()}
                      controls
                      onTimeUpdate={(e) => {
                        const t = e.currentTarget.currentTime
                        const cue = videoCues().find((c) => t >= c.start && t <= c.end)
                        setActiveSubtitle(cue?.text || "")
                        if (previewCutsOn() && videoSegments().length > 0) {
                          const inside = videoSegments().some((s) => t >= s.start - 0.05 && t <= s.end + 0.05)
                          if (!inside) {
                            const nextSeg = videoSegments().find((s) => s.start > t)
                            if (nextSeg) e.currentTarget.currentTime = nextSeg.start
                          }
                        }
                      }}
                    />
                    <Show when={activeSubtitle()}>
                      <div class="kcs-subtitle-overlay">
                        <span>{activeSubtitle()}</span>
                      </div>
                    </Show>
                  </div>
                </Show>

                <div class="kcs-card">
                  <label class="kcs-sub">
                    Sensibilidade de silêncio ({Math.round(silenceThreshold() * 1000)})
                    <input
                      class="kcs-range"
                      type="range"
                      min="5"
                      max="80"
                      value={Math.round(silenceThreshold() * 1000)}
                      onInput={(e) => setSilenceThreshold(Number(e.currentTarget.value) / 1000)}
                    />
                  </label>
                  <label class="kcs-row kcs-sub">
                    <input type="checkbox" checked={previewCutsOn()} onChange={(e) => setPreviewCutsOn(e.currentTarget.checked)} />
                    Pular silêncios automaticamente ao dar Play
                  </label>
                  <Show when={videoSegments().length > 0}>
                    <span class="kcs-pill ok">{videoSegments().length} trechos ativos prontos</span>
                  </Show>
                  <Show when={videoCues().length > 0}>
                    <pre class="kcs-pre">{formatSrt(videoCues())}</pre>
                  </Show>
                  <div class="kcs-row">
                    <button type="button" class="kcs-btn primary" disabled={!videoSegments().length || Boolean(busy())} onClick={() => void exportCutVideo()}>
                      Exportar vídeo cortado
                    </button>
                    <button
                      type="button"
                      class="kcs-btn"
                      disabled={!videoCues().length}
                      onClick={() =>
                        void saveAndToast(
                          createIpc({
                            action: "export.file",
                            name: (videoName().replace(/\.[^.]+$/, "") || "legendas") + ".srt",
                            ext: ".srt",
                            filterName: "Legendas SRT",
                            text: formatSrt(videoCues()),
                          }),
                          "Legendas (.srt)",
                        )
                      }
                    >
                      Salvar .SRT
                    </button>
                    <button
                      type="button"
                      class="kcs-btn"
                      disabled={!videoCues().length}
                      onClick={() =>
                        void saveAndToast(
                          createIpc({
                            action: "export.file",
                            name: (videoName().replace(/\.[^.]+$/, "") || "legendas") + ".vtt",
                            ext: ".vtt",
                            filterName: "Legendas VTT",
                            text: formatVtt(videoCues()),
                          }),
                          "Legendas (.vtt)",
                        )
                      }
                    >
                      Salvar .VTT
                    </button>
                  </div>
                </div>
              </Match>

              {/* 4. CRIAÇÃO DE THUMBNAILS */}
              <Match when={view() === "thumb"}>
                <div class="kcs-hint">
                  <strong>Como usar:</strong> monte uma thumbnail 1280×720 em segundos, suba uma foto de fundo se quiser e baixe em PNG pronto pro YouTube.
                </div>
                <div class="kcs-canvas-box">
                  <canvas ref={thumbCanvasRef} />
                </div>
                <div class="kcs-card">
                  <input class="kcs-input" value={thumbTitle()} onInput={(e) => setThumbTitle(e.currentTarget.value)} placeholder="Título gigante da thumbnail" />
                  <div class="kcs-row">
                    <input class="kcs-input" style={{ flex: "1" }} value={thumbBadge()} onInput={(e) => setThumbBadge(e.currentTarget.value)} placeholder="Selo (ex: NOVO)" />
                    <select class="kcs-select" style={{ flex: "1" }} value={thumbTemplate()} onChange={(e) => setThumbTemplate(e.currentTarget.value as any)}>
                      <option value="impact">Impacto</option>
                      <option value="neon">Tech Neon</option>
                      <option value="split">Barra lateral</option>
                      <option value="minimal">Minimal</option>
                    </select>
                    <input type="color" value={thumbAccent()} onInput={(e) => setThumbAccent(e.currentTarget.value)} />
                  </div>
                  <div class="kcs-row">
                    <label class="kcs-btn">
                      Foto de fundo
                      <input
                        type="file"
                        accept="image/*"
                        style={{ display: "none" }}
                        onChange={(e) => {
                          const f = e.currentTarget.files?.[0]
                          if (!f) return
                          const img = new Image()
                          img.onload = () => {
                            thumbBgImg = img
                            renderThumbCanvas()
                          }
                          img.src = URL.createObjectURL(f)
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      class="kcs-btn"
                      disabled={Boolean(busy())}
                      onClick={async () => {
                        setBusy("Gerando ideias de título…")
                        try {
                          const out = await askModel(
                            `Sugira 4 títulos curtos e chamativos (máximo 5 palavras, em MAIÚSCULAS) para thumbnail sobre "${thumbTitle()}". Um por linha, sem numeração.`,
                            "Ideias de Thumbnail",
                          )
                          setThumbIdeas(out.split(/\r?\n/).map((l) => l.replace(/^[-*\d.)\s]+/, "").trim()).filter(Boolean).slice(0, 4))
                        } finally {
                          setBusy("")
                        }
                      }}
                    >
                      Ideias com IA
                    </button>
                    <button
                      type="button"
                      class="kcs-btn primary"
                      onClick={() => {
                        const dataUrl = thumbCanvasRef?.toDataURL("image/png")
                        if (!dataUrl) return
                        void saveAndToast(
                          createIpc({ action: "export.file", name: "thumbnail-1280x720.png", ext: ".png", filterName: "PNG", base64: dataUrl }),
                          "Thumbnail PNG",
                        )
                      }}
                    >
                      Baixar PNG
                    </button>
                  </div>
                  <Show when={thumbIdeas().length > 0}>
                    <div class="kcs-row">
                      <For each={thumbIdeas()}>
                        {(idea) => (
                          <button type="button" class="kcs-btn" onClick={() => setThumbTitle(idea)}>
                            {idea}
                          </button>
                        )}
                      </For>
                    </div>
                  </Show>
                </div>
              </Match>

              {/* 5. TRANSCRIÇÃO DE REUNIÕES */}
              <Match when={view() === "meeting"}>
                <div class="kcs-hint">
                  <strong>Como usar:</strong> grave a reunião ao vivo ou importe um áudio — o Kore transcreve com horários e gera a ata pronta em Word ou PDF.
                </div>
                <div class="kcs-row">
                  <button
                    type="button"
                    class={`kcs-btn ${meetingRecording() ? "danger" : "primary"}`}
                    onClick={() => void toggleMeetingRecord()}
                  >
                    {meetingRecording() ? "Parar e transcrever" : "Gravar reunião"}
                  </button>
                  <label class="kcs-btn">
                    Importar áudio
                    <input
                      type="file"
                      accept="audio/*,video/*"
                      style={{ display: "none" }}
                      onChange={(e) => {
                        const f = e.currentTarget.files?.[0]
                        if (f) void transcribeMeetingFile(f)
                      }}
                    />
                  </label>
                </div>
                <div class="kcs-card">
                  <h3>Transcrição</h3>
                  <textarea
                    class="kcs-textarea"
                    style={{ "min-height": "110px" }}
                    value={meetingTranscript()}
                    onInput={(e) => setMeetingTranscript(e.currentTarget.value)}
                    placeholder="A transcrição com horários aparece aqui..."
                  />
                  <div class="kcs-row">
                    <button
                      type="button"
                      class="kcs-btn primary"
                      disabled={!meetingTranscript().trim() || Boolean(busy())}
                      onClick={async () => {
                        setBusy("Gerando ata e tarefas…")
                        try {
                          const ata = await askModel(
                            `Crie uma ata objetiva em português com # Resumo, ## Decisões e ## Tarefas a partir desta transcrição:\n\n${meetingTranscript()}`,
                            "Ata de Reunião",
                          )
                          setMeetingSummary(ata)
                        } finally {
                          setBusy("")
                        }
                      }}
                    >
                      Gerar ata com IA
                    </button>
                    <button
                      type="button"
                      class="kcs-btn"
                      disabled={!meetingSummary() && !meetingTranscript()}
                      onClick={() =>
                        void saveAndToast(
                          createIpc({ action: "export.docx", title: "Ata de Reunião", content: meetingSummary() || meetingTranscript() }),
                          "Word (.docx)",
                        )
                      }
                    >
                      Salvar Word
                    </button>
                    <button
                      type="button"
                      class="kcs-btn"
                      disabled={!meetingSummary() && !meetingTranscript()}
                      onClick={() =>
                        void saveAndToast(
                          createIpc({ action: "export.pdf", title: "Ata de Reunião", content: meetingSummary() || meetingTranscript() }),
                          "PDF",
                        )
                      }
                    >
                      Salvar PDF
                    </button>
                  </div>
                  <Show when={meetingSummary()}>
                    <pre class="kcs-pre">{meetingSummary()}</pre>
                  </Show>
                </div>
              </Match>

              {/* 6. GERAÇÃO DE NARRAÇÕES */}
              <Match when={view() === "narration"}>
                <div class="kcs-hint">
                  <strong>Como usar:</strong> escreva o roteiro, escolha a voz e clique em <strong>Gerar áudio</strong> para ouvir e baixar em WAV.
                </div>
                <div class="kcs-card">
                  <textarea
                    class="kcs-textarea"
                    style={{ "min-height": "110px" }}
                    value={narrText()}
                    onInput={(e) => setNarrText(e.currentTarget.value)}
                    placeholder="Digite o texto que deseja narrar em voz natural..."
                  />
                  <div class="kcs-row">
                    <select class="kcs-select" style={{ flex: "1" }} value={narrVoice()} onChange={(e) => setNarrVoice(e.currentTarget.value as any)}>
                      <option value="dora">Dora (PT-BR)</option>
                      <option value="alex">Alex (PT-BR)</option>
                      <option value="santa">Santa (PT-BR)</option>
                    </select>
                    <button type="button" class="kcs-btn primary" disabled={Boolean(busy())} onClick={() => void generateNarration()}>
                      Gerar áudio
                    </button>
                  </div>
                  <Show when={narrAudioUrl()}>
                    <audio controls src={narrAudioUrl()} style={{ width: "100%" }} />
                    <button
                      type="button"
                      class="kcs-btn ok"
                      onClick={() => {
                        const wav = narrWavBytes()
                        if (!wav) return
                        void saveAndToast(
                          createIpc({ action: "export.file", name: "narracao-kore.wav", ext: ".wav", filterName: "Áudio WAV", base64: uint8ToBase64(wav) }),
                          "Áudio WAV",
                        )
                      }}
                    >
                      Salvar narração (.wav)
                    </button>
                  </Show>
                </div>
              </Match>

              {/* 7. CONVERSÃO DE DOCUMENTOS EM PODCASTS */}
              <Match when={view() === "podcast"}>
                <div class="kcs-hint">
                  <strong>Como usar:</strong> carregue um documento (Word, Markdown ou TXT), gere o roteiro entre Dora e Alex e produza o áudio completo do podcast.
                </div>
                <div class="kcs-card">
                  <div class="kcs-row">
                    <button
                      type="button"
                      class="kcs-btn"
                      onClick={async () => {
                        const doc = await createIpc({ action: "doc.pick" })
                        if (doc?.ok) {
                          setPodSourceName(doc.name)
                          setPodSourceText(doc.text)
                          emitKoreToast(`Documento carregado: ${doc.name}`)
                        }
                      }}
                    >
                      Carregar documento (.docx, .md, .txt)
                    </button>
                    <Show when={podSourceName()}>
                      <span class="kcs-pill">{podSourceName()}</span>
                    </Show>
                  </div>
                  <textarea
                    class="kcs-textarea"
                    value={podSourceText()}
                    onInput={(e) => setPodSourceText(e.currentTarget.value)}
                    placeholder="Ou cole aqui o conteúdo do documento..."
                  />
                  <button type="button" class="kcs-btn primary" disabled={Boolean(busy())} onClick={() => void generatePodcastScript()}>
                    1. Gerar roteiro (2 vozes)
                  </button>
                </div>

                <Show when={podScript()}>
                  <div class="kcs-card">
                    <h3>Roteiro do podcast (editável)</h3>
                    <textarea
                      class="kcs-textarea"
                      style={{ "min-height": "110px" }}
                      value={podScript()}
                      onInput={(e) => setPodScript(e.currentTarget.value)}
                    />
                    <button type="button" class="kcs-btn ok" disabled={Boolean(busy())} onClick={() => void producePodcastAudio()}>
                      2. Produzir áudio do podcast
                    </button>
                    <Show when={podAudioUrl()}>
                      <audio controls src={podAudioUrl()} style={{ width: "100%" }} />
                      <button
                        type="button"
                        class="kcs-btn primary"
                        onClick={() => {
                          const wav = podWavBytes()
                          if (!wav) return
                          void saveAndToast(
                            createIpc({ action: "export.file", name: "podcast-kore.wav", ext: ".wav", filterName: "Podcast WAV", base64: uint8ToBase64(wav) }),
                            "Podcast (.wav)",
                          )
                        }}
                      >
                        Salvar podcast (.wav)
                      </button>
                    </Show>
                  </div>
                </Show>
              </Match>

              {/* 8. CRIAÇÃO DE SITES POR DESCRIÇÃO */}
              <Match when={view() === "website"}>
                <div class="kcs-hint">
                  <strong>Como usar:</strong> descreva o site que você quer, gere com IA, teste ao vivo abaixo e salve o arquivo <code>index.html</code> pronto.
                </div>
                <div class="kcs-card">
                  <textarea
                    class="kcs-textarea"
                    value={siteDesc()}
                    onInput={(e) => setSiteDesc(e.currentTarget.value)}
                    placeholder="Ex: Landing page moderna para cafeteria artesanal com cardápio, preços e botão de WhatsApp"
                  />
                  <div class="kcs-row">
                    <select class="kcs-select" style={{ flex: "1" }} value={siteStyle()} onChange={(e) => setSiteStyle(e.currentTarget.value)}>
                      <option value="moderno escuro">Moderno escuro</option>
                      <option value="limpo e minimalista claro">Claro minimalista</option>
                      <option value="SaaS de tecnologia">SaaS Tech</option>
                      <option value="editorial elegante">Editorial</option>
                    </select>
                    <button type="button" class="kcs-btn primary" disabled={Boolean(busy())} onClick={() => void generateWebsite()}>
                      Criar site
                    </button>
                  </div>
                </div>
                <Show when={siteHtml()}>
                  <iframe class="kcs-site-frame" sandbox="allow-scripts" srcdoc={siteHtml()} title="Preview do site" />
                  <div class="kcs-row">
                    <button
                      type="button"
                      class="kcs-btn primary"
                      onClick={() =>
                        void saveAndToast(
                          createIpc({ action: "export.file", name: "index.html", ext: ".html", filterName: "Página HTML", text: siteHtml() }),
                          "Site HTML",
                        )
                      }
                    >
                      Salvar index.html
                    </button>
                    <button
                      type="button"
                      class="kcs-btn"
                      onClick={() =>
                        void sendToChat(
                          `[Kore Studio · Ajuste de site]\nMelhore este HTML gerado com base na nossa conversa:\n\n\`\`\`html\n${siteHtml().slice(0, 12000)}\n\`\`\``,
                          [],
                          "Criação de Sites",
                        )
                      }
                    >
                      Refinar no chat
                    </button>
                  </div>
                </Show>
              </Match>

              {/* 9. EXPORTAÇÃO PARA PDF, WORD, POWERPOINT E EXCEL */}
              <Match when={view() === "export"}>
                <div class="kcs-hint">
                  <strong>Como usar:</strong> cole seu texto/Markdown ou tabela CSV/JSON e exporte em arquivos reais prontos para abrir no Word, Excel, PowerPoint ou leitor de PDF.
                </div>
                <div class="kcs-card">
                  <h3>Documento (PDF, Word ou Slides)</h3>
                  <input class="kcs-input" value={expTitle()} onInput={(e) => setExpTitle(e.currentTarget.value)} placeholder="Título do arquivo" />
                  <textarea
                    class="kcs-textarea"
                    style={{ "min-height": "110px" }}
                    value={expContent()}
                    onInput={(e) => setExpContent(e.currentTarget.value)}
                    placeholder="Cole texto ou Markdown (# Título, ## Seção, - item)..."
                  />
                  <div class="kcs-row">
                    <button
                      type="button"
                      class="kcs-btn primary"
                      onClick={() => void saveAndToast(createIpc({ action: "export.pdf", title: expTitle(), content: expContent() }), "PDF (.pdf)")}
                    >
                      Exportar PDF
                    </button>
                    <button
                      type="button"
                      class="kcs-btn"
                      onClick={() => void saveAndToast(createIpc({ action: "export.docx", title: expTitle(), content: expContent() }), "Word (.docx)")}
                    >
                      Exportar Word (.docx)
                    </button>
                    <button
                      type="button"
                      class="kcs-btn"
                      onClick={() => {
                        const blocks = expContent().split(/\n(?=# )/).filter((b) => b.trim())
                        const slides: PresentationSlide[] = (blocks.length ? blocks : [expContent()]).map((b) => {
                          const lines = b.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
                          return {
                            title: (lines[0] || expTitle()).replace(/^#+\s*/, ""),
                            bullets: lines.slice(1).map((l) => l.replace(/^[-*•]\s*/, "")),
                          }
                        })
                        void saveAndToast(
                          createIpc({ action: "export.pptx", deck: { title: expTitle(), theme: deckTheme(), slides } }),
                          "PowerPoint (.pptx)",
                        )
                      }}
                    >
                      Exportar PowerPoint (.pptx)
                    </button>
                  </div>
                </div>

                <div class="kcs-card">
                  <h3>Planilha (Excel .xlsx)</h3>
                  <textarea
                    class="kcs-textarea"
                    value={expTable()}
                    onInput={(e) => setExpTable(e.currentTarget.value)}
                    placeholder="Cole CSV, tabela Markdown (| col | col |) ou JSON array..."
                  />
                  <button
                    type="button"
                    class="kcs-btn ok"
                    onClick={() => void saveAndToast(createIpc({ action: "export.xlsx", title: expTitle(), content: expTable() }), "Excel (.xlsx)")}
                  >
                    Exportar Excel (.xlsx)
                  </button>
                </div>
              </Match>
            </Switch>
          </div>
        </aside>
      </Portal>
    </Show>
  )
}
