import { readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { localHex, pcm16, wav } from "./kore-hex"

const endpoints: Record<string, string> = {
  nvidia: "https://integrate.api.nvidia.com/v1",
  openai: "https://api.openai.com/v1",
  groq: "https://api.groq.com/openai/v1",
}

export async function credential(selected: string) {
  const config =
    process.env.OPENCODE_CONFIG_DIR || join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "opencode")
  const raw = await readFile(join(config, "opencode.json"), "utf8").catch(() => "{}")
  const providers: Record<string, { settings?: { baseURL?: string } }> = JSON.parse(raw).providers || {}
  const root = join(process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "opencode")
  const file = resolve(root, process.env.OPENCODE_DB || "opencode.db")
  let db: DatabaseSync | undefined
  try {
    try {
      db = new DatabaseSync(file, { readOnly: true })
    } catch {}
    for (const provider of ["nvidia", "openai", "groq"]) {
      const ids = new Set([selected, provider, ...Object.keys(providers)])
      for (const id of ids) {
        if (!id || (provider !== "nvidia" && id !== selected)) continue
        const url = providers[id]?.settings?.baseURL?.replace(/\/$/, "")
        if (url ? url !== endpoints[provider] : id !== provider) continue
        const row = db
          ?.prepare(
            "SELECT value FROM credential WHERE integration_id=? AND active=1 AND json_extract(value,'$.type')='key' LIMIT 1",
          )
          .get(id)
        const key = row && JSON.parse(String(row.value)).key
        if (typeof key === "string" && key.trim()) return { provider, key: key.trim() }
      }
      const key = process.env[provider.toUpperCase() + "_API_KEY"]?.trim()
      if (key && (provider === "nvidia" || selected === provider)) return { provider, key }
    }
  } finally {
    db?.close()
  }
}

// Unary subset of NVIDIA Riva riva_asr.proto. Audio is signed 16-bit mono PCM.
const proto = `syntax="proto3";
message Config { int32 encoding=1; int32 sampleRateHertz=2; string languageCode=3; bool punctuation=11; }
message Request { Config config=1; bytes audio=2; }
message Alternative { string transcript=1; }
message Result { repeated Alternative alternatives=1; }
message Response { repeated Result results=1; }`
async function parakeet(key: string, audio: Buffer, signal: AbortSignal) {
  const grpc = await import("@grpc/grpc-js")
  const { default: pb } = await import("protobufjs")
  const root = pb.parse(proto).root
  const req = root.lookupType("Request"),
    res = root.lookupType("Response")
  const meta = new grpc.Metadata()
  meta.set("function-id", "71203149-d3b7-4460-8231-1be2543a1fca")
  meta.set("authorization", "Bearer " + key)
  signal.throwIfAborted()
  const client = new grpc.Client("grpc.nvcf.nvidia.com:443", grpc.credentials.createSsl())
  try {
    return await new Promise<string>((done, fail) => {
      const call = client.makeUnaryRequest(
        "/nvidia.riva.asr.RivaSpeechRecognition/Recognize",
        (input) => Buffer.from(req.encode(input).finish()),
        (data) => res.toObject(res.decode(data)),
        { audio, config: { encoding: 1, sampleRateHertz: 16000, languageCode: "pt-BR", punctuation: true } },
        meta,
        { deadline: Date.now() + 12000 },
        (err, answer) => {
          signal.removeEventListener("abort", cancel)
          if (err) return fail(err)
          const results = answer?.results as { alternatives?: { transcript: string }[] }[] | undefined
          done(
            results
              ?.map((x) => x.alternatives?.[0]?.transcript)
              .join(" ")
              .trim() || "",
          )
        },
      )
      const cancel = () => call.cancel()
      signal.addEventListener("abort", cancel, { once: true })
    })
  } finally {
    client.close()
  }
}

async function remote({ provider, key }: { provider: string; key: string }, audio: Buffer, signal: AbortSignal) {
  if (provider === "nvidia") return parakeet(key, audio, signal)
  const form = new FormData()
  form.set("model", provider === "groq" ? "whisper-large-v3-turbo" : "whisper-1")
  form.set("language", "pt")
  form.set("file", new Blob([new Uint8Array(wav(audio))], { type: "audio/wav" }), "speech.wav")
  const res = await fetch(endpoints[provider] + "/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: "Bearer " + key },
    redirect: "error",
    body: form,
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
  })
  if (!res.ok) throw Error("Transcrição indisponível")
  const data = (await res.json()) as { text?: string }
  return data.text?.trim() || ""
}

export function transcription(root: string, signal: AbortSignal, whisper: (samples: Float32Array) => Promise<unknown>) {
  let hex: ReturnType<typeof localHex> | undefined
  let retry = 0
  return async (samples: Float32Array, selected: string, offline: boolean) => {
    signal.throwIfAborted()
    const audio = pcm16(samples)
    if (!offline && Date.now() >= retry) {
      const account = await credential(selected).catch(() => undefined)
      signal.throwIfAborted()
      if (account) {
        try {
          const text = await remote(account, audio, signal)
          signal.throwIfAborted()
          if (text) return text
        } catch {
          retry = Date.now() + 60000
        }
      }
    }
    signal.throwIfAborted()
    hex ??= localHex(root)
    const text = await hex(audio, signal).catch(() => "")
    signal.throwIfAborted()
    return text || (await whisper(samples))
  }
}
