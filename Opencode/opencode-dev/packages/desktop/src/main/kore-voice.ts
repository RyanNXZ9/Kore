import { getSiteSession, SITE_ORIGIN } from "./site-profile-bridge"
import { app, type WebContents } from "electron"
import { spawn } from "node:child_process"
import { join } from "node:path"
import { existsSync } from "node:fs"
import { prepareVoice } from "./kore-voice-assets"
import { stopHex } from "./kore-hex"
import { transcription } from "./kore-transcription"
import worker from "./kore-voice-worker.cjs?raw"

function engine(folder: string, role: string, signal: AbortSignal, hd = false) {
  const node = join(process.resourcesPath, "workflows", "node.exe")
  if (app.isPackaged && !existsSync(node)) throw Error("O runtime Node do Kore está ausente.")
  const child = spawn(existsSync(node) ? node : "node.exe", ["-e", worker, role, hd ? "hd" : "compact"], {
    cwd: folder,
    windowsHide: true,
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    // Electron and the bundled Node use different V8 serialization versions.
    serialization: "json",
    signal,
    env: { ...process.env, NODE_OPTIONS: "", NODE_PATH: "" },
  })
  let next = 0
  const pending = new Map<number, (error?: string, result?: unknown) => void>()
  const name = role === "speech" ? "Kokoro" : "Whisper"
  function ended(detail: string) {
    for (const done of pending.values()) done(name + " foi encerrado (" + detail + ").")
  }
  child.on("exit", (code, reason) => ended(String(reason ?? code)))
  child.on("error", (e) => ended(e.message))
  child.on("message", (msg: { id: number; error?: string; result?: unknown }) =>
    pending.get(msg.id)?.(msg.error, msg.result),
  )
  return (input: Record<string, unknown>) =>
    new Promise<unknown>((resolve, reject) => {
      if (!child.connected || signal.aborted || pending.size > 24) return reject(Error("Motor de voz indisponível."))
      const id = ++next
      const timer = setTimeout(() => pending.get(id)?.("Tempo esgotado no motor de voz."), 90000)
      pending.set(id, (error, result) => {
        clearTimeout(timer)
        pending.delete(id)
        if (error) reject(Error(error))
        else {
          if (result && typeof result === "object") {
            const audio = result as Record<string, unknown>
            for (const field of ["samples", "segment"]) {
              const encoded = audio[field]
              if (typeof encoded !== "string") continue
              const bytes = Buffer.from(encoded, "base64")
              if (bytes.length % 4) return reject(Error("Áudio inválido do " + name))
              audio[field] = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4)
            }
          }
          resolve(result)
        }
      })
      const samples = input.samples
      const pcm =
        samples instanceof Float32Array
          ? Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength).toString("base64")
          : undefined
      child.send({ ...input, samples: pcm, id }, (err) => {
        if (err) pending.get(id)?.(err.message)
      })
    })
}

async function googleVoice(signal: AbortSignal, text?: string) {
  const response = await getSiteSession().fetch(SITE_ORIGIN + "/api/voice", {
    method: "POST",
    redirect: "error",
    credentials: "include",
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(46000)]),
    headers: { "Content-Type": "application/json", "X-Kore-Voice": "1" },
    body: JSON.stringify(text ? { action: "speak", text } : { action: "status" }),
  })
  if (response.status === 404) return { error: "Voz Google ainda não publicada no servidor." }
  const data = (await response.json()) as { pcm?: string; remaining?: number; error?: string }
  if (response.status === 429) return { remaining: 0, error: data.error || "Limite diário atingido." }
  if (!response.ok || typeof data.remaining !== "number") return { error: data.error || "Google indisponível." }
  if (!text) return { remaining: data.remaining }
  const buffer = Buffer.from(data.pcm || "", "base64")
  if (!buffer.length || buffer.length % 2 || buffer.length > 2880000) throw Error("Áudio inválido.")
  const samples = new Float32Array(buffer.length / 2)
  for (let i = 0; i < samples.length; i++) samples[i] = buffer.readInt16LE(i * 2) / 32768
  return { samples, sampleRate: 24000, remaining: data.remaining }
}

let session:
  | {
      signal: AbortSignal
      owner: WebContents
      close: () => void
      progress: string
      transcribe?: ReturnType<typeof transcription>
      hear?: ReturnType<typeof engine>
      speak?: ReturnType<typeof engine>
    }
  | undefined
let installing: Promise<string> | undefined
app.on("before-quit", () => {
  stopHex()
  session?.close()
})

export async function voiceStudio(sender: WebContents, input: Record<string, unknown>) {
  const { command, samples, text } = input
  if (session && sender !== session.owner) throw Error("A voz está em uso em outra janela.")
  if (command === "stop") return session?.close()
  if (command === "progress") return session?.progress
  if (command === "check") {
    if (process.platform !== "win32" || process.arch !== "x64") throw Error("Voz local disponível no Windows x64.")
    session?.close()
    const controller = new AbortController()
    const close = () => {
      controller.abort()
      sender.removeListener("destroyed", close)
      sender.removeListener("render-process-gone", close)
      if (session?.close === close) session = undefined
    }
    sender.once("destroyed", close)
    sender.once("render-process-gone", close)
    session = { signal: controller.signal, owner: sender, close, progress: "Preparando voz local…" }
    try {
      if (installing) await installing.catch(() => {})
      controller.signal.throwIfAborted()
      const dir = await (installing = prepareVoice(
        join(app.getPath("userData"), "voice"),
        controller.signal,
        (s) => {
          if (session?.close === close) session.progress = s
        },
        input.hd === true,
        input.dictate === true,
      ))
      controller.signal.throwIfAborted()
      session.progress = "Carregando Kokoro e Whisper…"
      const hear = engine(dir, "listen", controller.signal)
      session.hear = hear
      session.transcribe = transcription(join(app.getPath("userData"), "voice"), controller.signal, (samples) =>
        hear({ command: "transcribe", samples }),
      )
      if (input.dictate === true) {
        await session.hear({ command })
        return true
      }
      session.speak = engine(
        dir,
        "speech",
        controller.signal,
        input.hd === true || !existsSync(join(dir, "kokoro-int8-multi-lang-v1_0", "model.int8.onnx")),
      )
      await Promise.all([session.hear({ command }), session.speak({ command })])
      return true
    } catch (e) {
      close()
      throw e
    }
  }
  if (!session?.hear) throw Error("Inicie a conversa por voz.")
  if (command === "google-status" || command === "google-speak") {
    if (command === "google-speak" && (typeof text !== "string" || !text.trim() || text.length > 210))
      throw Error("Trecho inválido.")
    return googleVoice(session.signal, command === "google-status" ? undefined : String(text)).catch(() => ({
      error: "Falha na conexão com o Google.",
    }))
  }
  if (command === "reset") return session.hear({ command })
  if (command === "speak" && session.speak && typeof text === "string" && text.length <= 640)
    return session.speak({ command, text, voice: String(input.voice) })
  if (
    (command === "transcribe" || command === "detect") &&
    samples instanceof Float32Array &&
    samples.length > 0 &&
    samples.length <= 16_000 * 45
  ) {
    const current = session
    if (command === "transcribe" && current.transcribe) {
      await session.hear({ command: "reset" })
      return current.transcribe(samples, String(input.provider || ""), input.localOnly !== false)
    }
    return session.hear({ command, samples })
  }
  throw Error("Entrada de áudio inválida.")
}
