import { createSignal, onCleanup, onMount, Show } from "solid-js"
import { Portal } from "solid-js/web"
import { Session } from "@opencode/schema/session"
import { SessionMessage } from "@opencode/schema/session-message"
import { useGlobal } from "@/runtime/server/runtime"

import { type Tab, useTabs } from "@/shell/tabs/tabs"
import { getKoreBridge } from "./api"
import { sentences } from "./voice-audio"
import "./voice-room.css"

export function VoiceRoom(p: { current: () => Tab | undefined }) {
  const global = useGlobal(),
    tabs = useTabs()
  const [visible, show] = createSignal(false),
    [phase, set] = createSignal(""),
    [question, ask] = createSignal(""),
    [answer, reply] = createSignal("")
  const [muted, mute] = createSignal(false),
    [error, fail] = createSignal(""),
    [settings, edit] = createSignal(false)
  const [google, enableGoogle] = createSignal(localStorage.getItem("kore-google-voice") !== "0")
  const [balance, setBalance] = createSignal<number>()
  const [notice, notify] = createSignal("")
  const [localOnly, setLocalOnly] = createSignal(localStorage.getItem("kore-local-stt") === "1")
  const [dictating, setDictating] = createSignal(false)
  const [liveScreen, setLiveScreen] = createSignal(false)
  const [liveFrame, setLiveFrame] = createSignal("")
  let liveTimer: ReturnType<typeof setInterval> | undefined
  let send: ((text: string) => void) | undefined
  const [prompt, setPrompt] = createSignal("")
  let decide: ((ok: boolean) => void) | undefined
  let accepted = false
  function allowLocal() {
    if (!google() || accepted) return true
    edit(false)
    set("Conversa pausada")
    stream?.getAudioTracks().forEach((t) => (t.enabled = false))
    setPrompt(
      balance() === 0
        ? "O tempo de hoje acabou. Quer continuar com a voz local?"
        : "A voz está indisponível. Quer usar a voz local?",
    )
    return new Promise<boolean>((resolve) => {
      decide = (ok) => {
        decide = undefined
        accepted = ok
        setPrompt("")
        stream?.getAudioTracks().forEach((t) => (t.enabled = ok && !muted()))
        resolve(ok)
      }
    })
  }
  const brasilia = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo", dateStyle: "short" })
  let checkedDay = ""
  let refresh = 0
  async function selectGoogle(enabled: boolean) {
    accepted = false
    checkedDay = brasilia.format(Date.now())
    const ticket = ++refresh
    enableGoogle(enabled)
    localStorage.setItem("kore-google-voice", enabled ? "1" : "0")
    setBalance(undefined)
    notify("")
    if (!enabled) return
    const data = await call("google-status").catch(() => ({ error: "Servidor indisponível." }))
    if (ticket !== refresh || !visible()) return
    if (data.error) notify(data.error)
    else setBalance(data.remaining)
  }
  const [hd, quality] = createSignal(localStorage.getItem("kore-voice-hd") === "1")
  let switchQuality: (next: boolean) => void = () => {}
  const [voice, choose] = createSignal(localStorage.getItem("kore-kokoro") || "dora")
  const [history, link] = createSignal(false)
  const call = (command: string, params = {}) => getKoreBridge()!.studio!({ action: "voice", command, ...params })
  let orb!: HTMLDivElement
  let stream: MediaStream | undefined,
    audio: AudioContext | undefined,
    captureAudio: AudioContext | undefined,
    player: AudioBufferSourceNode | undefined
  let generation = 0,
    playback = 0,
    interrupt: (() => void) | undefined,
    view: (() => void) | undefined
  function stop() {
    clearInterval(liveTimer)
    liveTimer = undefined
    setLiveFrame("")
    decide?.(false)
    ++refresh
    generation++
    stream?.getTracks().forEach((t) => t.stop())
    stream = undefined
    player?.stop()
    player = undefined
    void audio?.close()
    audio = undefined
    void captureAudio?.close()
    captureAudio = undefined
    interrupt?.()
    interrupt = undefined
    void call("stop").catch(() => {})
  }
  function close() {
    stop()
    send = undefined
    show(false)
  }
  function listen() {
    set("Ouvindo")
    stream?.getAudioTracks().forEach((t) => (t.enabled = !muted()))
  }
  function cut() {
    playback++
    player?.stop()
    player = undefined
    listen()
  }
  function toggle() {
    mute(!muted())
    if (stream) {
      stream.getAudioTracks().forEach((t) => (t.enabled = !muted()))
      void call("reset").catch(() => {})
    }
  }
  async function start() {
    if (!visible()) {
      ask("")
      reply("")
      view = undefined
      link(false)
      choose(localStorage.getItem("kore-kokoro") || "dora")
    }
    const turn = ++generation
    const current = () => generation === turn
    const tab = p.current()
    const chip = Array.from(
      document.querySelectorAll<HTMLElement>('[data-action="composer-model"][data-kore-model]'),
    ).find((el) => el.getClientRects().length && el.checkVisibility())
    const selected =
      chip?.dataset.koreModel && chip.dataset.koreProvider
        ? { id: chip.dataset.koreModel, providerID: chip.dataset.koreProvider }
        : undefined

    fail("")
    mute(false)
    edit(false)
    show(true)
    set("Conectando")
    const failed = (e: unknown) => {
      if (!current()) return
      stop()
      set(dictating() ? "Ditado pausado" : "Conversa pausada")
      fail(
        e instanceof DOMException && e.name === "NotAllowedError"
          ? "Libere o microfone para o Kore nas configurações de privacidade."
          : e instanceof Error
            ? e.message.replace(/^Error invoking remote method 'kore:studio': (?:Error: )?/, "")
            : String(e),
      )
    }
    try {
      if (tab?.type !== "session" && tab?.type !== "draft") throw Error("Abra uma conversa ou um projeto no Kore.")
      const server = tab.server
      const ctx = global.serverCtx(server)
      if (!ctx) throw Error("Aguarde a conexão com o Kore.")
      const api = ctx.sdk.api
      // Keep the playback device's native rate. Only Silero and Whisper require 16 kHz.
      const ac = (audio = new AudioContext({ latencyHint: "interactive" }))
      const input = (captureAudio = new AudioContext({ sampleRate: 16000 }))
      await Promise.all([ac.resume(), input.resume()])
      if (!current()) return
      const prepareVoice = async (next: boolean) => {
        set("Preparando…")
        await call("check", { hd: !dictating() && next, dictate: dictating() })
      }
      await prepareVoice(hd())
      if (!current()) return
      if (!dictating() && google()) {
        await selectGoogle(true)
        if (!current()) return
        if ((notice() || balance() === 0) && !(await allowLocal())) return
        if (current()) set("Conectando")
        if (!current()) return
      }
      const source =
        !dictating() && tab.type === "session" ? await api.session.get({ sessionID: tab.sessionId }) : undefined
      if (!current()) return
      const directory =
        source?.location?.directory ||
        (tab.type === "draft" ? tab.directory : "") ||
        (!dictating() ? await getKoreBridge()?.dotDirectory?.() : undefined)
      const model = selected || source?.model
      if (!dictating() && (!directory || !model)) throw Error("Selecione um projeto e um modelo no chat.")
      if (!current()) return

      set("Ativando microfone")
      const mic = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      })
      if (!current()) {
        mic.getTracks().forEach((t) => t.stop())
        return
      }
      stream = mic
      mic.getAudioTracks()[0].onended = () => failed(Error("O microfone foi desconectado."))
      let engineVersion = 0
      switchQuality = async (next) => {
        if (!current() || phase() !== "Ouvindo" || next === hd()) return
        engineVersion++
        mic.getAudioTracks().forEach((track) => (track.enabled = false))
        try {
          await prepareVoice(next)
          if (!current()) return
          quality(next)
          localStorage.setItem("kore-voice-hd", next ? "1" : "0")
          listen()
        } catch (e) {
          failed(e)
        }
      }
      const node = input.createScriptProcessor(1024, 1, 1)
      input.createMediaStreamSource(mic).connect(node)
      node.connect(input.destination)
      const sessionID = Session.ID.create()
      let created = false
      const run = async (samples: Float32Array) => {
        set("Transcrevendo")

        const text: string = await call("transcribe", { samples, provider: model?.providerID, localOnly: localOnly() })
        if (!current()) return
        if (!text.trim()) return listen()
        if (dictating()) {
          const deliver = send
          close()
          deliver?.(text.trim())
          return
        }
        if (!model || !directory) throw Error("Selecione um projeto e um modelo no chat.")
        ask(text)
        reply("")
        set("Pensando")
        if (!created) {
          await api.session.create({
            id: sessionID,
            title: "Voz · " + text.slice(0, 56),
            agent: "dots",
            model,
            location: { directory },
          })
          if (!current()) return
          created = true
          view = () => {
            close()
            tabs.select(tabs.addSessionTab({ server, sessionId: sessionID }))
          }
          link(true)
        }
        const id = SessionMessage.ID.create()
        interrupt = () => void api.session.interrupt({ sessionID }).catch(() => {})
        let files: Array<{ uri: string; name: string }> = []
        let persPrefix = ""
        const persRes = await getKoreBridge()
          ?.dotPersonal?.({ action: "personality.learn", message: text })
          .catch(() => null)
        if (persRes?.personalityPrompt) persPrefix = persRes.personalityPrompt + "\n"
        if (liveScreen()) {
          const shot = await getKoreBridge()
            ?.islandCapture?.()
            .catch(() => null)
          const uri = shot?.ok && shot.dataUrl ? shot.dataUrl : liveFrame()
          if (uri) {
            setLiveFrame(uri)
            files = [{ uri, name: "tela-ao-vivo.png" }]
          }
        }
        await api.session.prompt({
          sessionID,
          id,
          delivery: "steer",
          files,
          text:
            persPrefix +
            (files.length
              ? "[Modo Live · Tela compartilhada em tempo real + Voz. Analise a imagem atual da tela do usuário e responda em português brasileiro falado, curto, direto e natural, sem Markdown.] "
              : "[Voz · Fale em português brasileiro, com naturalidade. Use frases curtas, pontuação expressiva e escreva números e siglas como se pronunciam. Evite listas e Markdown.] ") +
            text,
        } as Parameters<typeof api.session.prompt>[0])
        for (let i = 0; i < 300 && current(); i++) {
          await new Promise((r) => setTimeout(r, 400))
          if (!current()) return
          const rows = (await api.message.list({ sessionID, order: "desc", limit: 32 })).data
          if (!current()) return
          const end = rows.findIndex((m) => m.id === id)
          if (end === -1 && rows.length < 32) continue
          const m = rows.slice(0, end === -1 ? rows.length : end).find((m) => m.type === "assistant")
          if (!m) continue
          if (m.error) throw Error(m.error.message)
          const response = m.content
            .flatMap((c) => (c.type === "text" ? [c.text] : []))
            .join(" ")
            .trim()
          reply(response)
          if (!response || !m.time.completed || m.content.at(-1)?.type === "tool") continue
          interrupt = undefined
          const token = ++playback
          const active = () => current() && token === playback
          const parts = sentences(response)
          const profile = voice()
          const prepare = (text: string) => call("speak", { text, voice: profile }).catch((error) => ({ error }))
          if (google() && checkedDay !== brasilia.format(Date.now())) await selectGoogle(true)
          if (!active()) return
          let cloud = google() && !notice() && balance() !== 0
          if (!cloud && !(await allowLocal())) return
          if (!active()) return
          let ready = !cloud && parts.length ? prepare(parts[0]) : undefined
          for (let i = 0; i < parts.length; i++) {
            set("Preparando voz")
            let result
            if (cloud) {
              const data = await call("google-speak", { text: parts[i] }).catch(() => ({
                error: "Servidor indisponível.",
              }))
              if (!active()) {
                if (current() && google()) void selectGoogle(true)
                return
              }
              if (data.error) {
                ++refresh
                if (data.remaining === 0) {
                  setBalance(0)
                  notify("")
                } else notify(data.error)
                cloud = false
              } else {
                ++refresh
                setBalance(data.remaining)
                result = data
                if (!data.remaining) cloud = false
              }
            }
            if (!result && !cloud && !(await allowLocal())) return
            if (!active()) return
            if (!result) set("Preparando voz")
            result ??= await (ready ?? prepare(parts[i]))
            if (!active()) return
            if (result.error) throw result.error
            if (!cloud && (!google() || accepted) && i + 1 < parts.length) ready = prepare(parts[i + 1])
            const buffer = ac.createBuffer(1, result.samples.length, result.sampleRate)
            buffer.copyToChannel(result.samples, 0)
            const sound = (player = ac.createBufferSource())
            sound.buffer = buffer
            const analyser = ac.createAnalyser()
            analyser.fftSize = 512
            const lowCut = ac.createBiquadFilter()
            lowCut.type = "highpass"
            lowCut.frequency.value = 65
            lowCut.Q.value = 0.707
            const clarity = ac.createBiquadFilter()
            clarity.type = "peaking"
            clarity.frequency.value = 3300
            clarity.Q.value = 0.85
            clarity.gain.value = 2.2
            const level = ac.createGain()
            let peak = 0
            for (const sample of result.samples) peak = Math.max(peak, Math.abs(sample))
            level.gain.value = Math.min(1.65, 0.72 / Math.max(peak, 0.01))
            sound.connect(lowCut).connect(clarity).connect(level).connect(analyser).connect(ac.destination)
            set("Falando")
            const levels = new Uint8Array(512)
            const animate = () => {
              if (player !== sound || !current()) return
              analyser.getByteTimeDomainData(levels)
              orb.style.setProperty("--volume", String(Math.max(...levels) / 128 - 1))
              requestAnimationFrame(animate)
            }
            animate()
            await new Promise<void>((resolve) => {
              sound.onended = () => resolve()
              sound.start()
            })
            if (!active()) return
            player = undefined
            orb.style.setProperty("--volume", "0")
            if (phase() !== "Falando") break
            if (!cloud && !(await allowLocal())) return
            if (!active()) return
          }
          if (current()) listen()
          return
        }
        if (current()) throw Error("Resposta demorada. Confira o chat para ver se há uma aprovação pendente.")
      }
      const capture = () => ["Ouvindo", "Falando", "Preparando voz"].includes(phase()) && !muted() && current()
      node.onaudioprocess = (e) => {
        if (!capture()) return
        const data = e.inputBuffer.getChannelData(0).slice()
        if (phase() === "Ouvindo") {
          let sum = 0
          for (const v of data) sum += v * v
          orb.style.setProperty("--volume", String(Math.min(1, Math.sqrt(sum / data.length) * 7)))
        }
        const version = engineVersion
        void call("detect", { samples: data })
          .then(({ talking, segment }) => {
            if (version !== engineVersion || !capture()) return
            if (talking && phase() !== "Ouvindo") cut()
            if (segment) return run(segment)
          })
          .catch((e) => {
            if (version === engineVersion) failed(e)
          })
      }
      listen()
    } catch (e) {
      failed(e)
    }
  }
  const syncLiveCapture = (enabled: boolean) => {
    setLiveScreen(enabled)
    clearInterval(liveTimer)
    liveTimer = undefined
    if (!enabled) {
      setLiveFrame("")
      return
    }
    const grab = async () => {
      if (!visible() || !liveScreen()) return
      const shot = await getKoreBridge()
        ?.islandCapture?.()
        .catch(() => null)
      if (shot?.ok && shot.dataUrl) setLiveFrame(shot.dataUrl)
    }
    void grab()
    liveTimer = setInterval(() => void grab(), 4500)
  }
  const launch = (event: Event) => {
    if (visible()) return
    const detail = event instanceof CustomEvent ? event.detail : undefined
    send = typeof detail === "function" ? detail : undefined
    const wantLive = Boolean(detail && typeof detail === "object" && detail.live)
    setDictating(!!send)
    void start().then(() => {
      if (wantLive) syncLiveCapture(true)
    })
  }
  onMount(() => window.addEventListener("kore:voice-open", launch))
  onCleanup(() => {
    window.removeEventListener("kore:voice-open", launch)
    if (visible()) stop()
  })
  return (
    <Show when={visible()}>
      <Portal>
        <dialog
          class="kv-room"
          ref={(el) =>
            queueMicrotask(() => {
              if (el.isConnected) el.showModal()
            })
          }
          onCancel={(e) => {
            e.preventDefault()
            close()
          }}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <header>
            <strong>{dictating() ? "Transcrever e enviar" : liveScreen() ? "Dot · Modo Live (Tela + Voz)" : "Kore · Voz"}</strong>
            <Show when={liveScreen()}>
              <span class="kv-live-pill">● Tela ao vivo</span>
            </Show>
            <Show when={!prompt()}>
              <button onClick={() => edit(!settings())}>{dictating() ? "Ditado" : "Voz"}</button>
            </Show>
          </header>
          <Show when={settings()}>
            <label title="No modo automático, o áudio pode ser enviado à NVIDIA ou ao provedor compatível selecionado no chat.">
              Transcrição
              <select value={localOnly() ? "local" : "auto"} onChange={(e) => {
                setLocalOnly(e.currentTarget.value === "local")
                localStorage.setItem("kore-local-stt", localOnly() ? "1" : "0")
              }}>
                <option value="auto">Automática</option>
                <option value="local">Só neste computador</option>
              </select>
            </label>
          </Show>
          <Show when={settings() && !dictating()}>
            <label title="Ao ativar, o texto das respostas é enviado ao Google para gerar a fala.">
              <input
                type="checkbox"
                checked={google()}
                disabled={phase() !== "Ouvindo"}
                onChange={(e) => void selectGoogle(e.currentTarget.checked)}
              />
              Preferir voz online
            </label>
            <label>
              Voz local
              <select
                value={voice()}
                onChange={(e) => {
                  choose(e.currentTarget.value)
                  localStorage.setItem("kore-kokoro", voice())
                }}
              >
                <option value="dora">Dora</option>
                <option value="alex">Alex</option>
                <option value="santa">Santa</option>
              </select>
            </label>
            <label>
              Qualidade
              <select
                disabled={phase() !== "Ouvindo" && !error()}
                value={hd() ? "hd" : "compact"}
                onChange={(e) => {
                  const next = e.currentTarget.value === "hd"
                  e.currentTarget.value = hd() ? "hd" : "compact"
                  if (error()) {
                    quality(next)
                    localStorage.setItem("kore-voice-hd", next ? "1" : "0")
                  } else switchQuality(next)
                }}
              >
                <option value="compact">Leve</option>
                <option value="hd">Alta · 356 MB no primeiro uso</option>
              </select>
            </label>
          </Show>
          <div class="kv-stage">
            <div class="kv-orb" ref={orb} data-paused={!!error() || (muted() && phase() === "Ouvindo")} />
          </div>
          <Show when={liveScreen() && liveFrame()}>
            <img class="kv-live-preview" src={liveFrame()} alt="Tela compartilhada no Modo Live" />
          </Show>
          <strong role="status">{muted() && phase() === "Ouvindo" ? "Microfone desligado" : phase()}</strong>
          <Show when={!prompt()} fallback={<p role="alert">{prompt()}</p>}>
            <div class="kv-lines">
              <Show
                when={error()}
                fallback={
                  <>
                    <small>{dictating() ? "Faça uma pausa para enviar no chat." : question()}</small>
                    <p>{answer()}</p>
                  </>
                }
              >
                <p>{error()}</p>
                <button onClick={() => void start()}>Tentar novamente</button>
              </Show>
            </div>
          </Show>
          <footer>
            <Show when={prompt()}>
              <button class="kv-accept" onClick={() => decide?.(true)}>
                Usar voz local
              </button>
            </Show>
            <Show when={!error() && !prompt() && !dictating()}>
              <button onClick={toggle} aria-pressed={muted()}>
                {muted() ? "Ativar microfone" : "Silenciar"}
              </button>
              <button onClick={() => syncLiveCapture(!liveScreen())} aria-pressed={liveScreen()}>
                {liveScreen() ? "Parar tela" : "Compartilhar tela"}
              </button>
            </Show>
            <Show when={phase() === "Falando" || phase() === "Preparando voz"}>
              <button onClick={cut}>Interromper</button>
            </Show>
            <Show when={history()}>
              <button onClick={() => view?.()}>Abrir chat</button>
            </Show>
            <button class="kv-end" onClick={close}>
              {dictating() ? "Cancelar" : "Encerrar"}
            </button>
          </footer>
        </dialog>
      </Portal>
    </Show>
  )
}
