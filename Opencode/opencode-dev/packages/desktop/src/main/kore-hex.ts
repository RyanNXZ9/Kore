import { execFile } from "node:child_process"
import { randomUUID } from "node:crypto"
import { createWriteStream } from "node:fs"
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import { promisify } from "node:util"
import { valid } from "./kore-voice-assets"

const run = promisify(execFile)
const version = "3.8.1"
const hash = "dcfac5e5398d33fd76aa79f3a5a11a1bd777ff235cd90aa2d28587403234b3a0"
const args = ["parakeet_v3", "--language", "pt"]
const url = "https://github.com/anomalyco/hex/releases/download/v" + version + "/hex-" + version + "-windows-x64.exe"

export function pcm16(samples: Float32Array) {
  const data = Buffer.alloc(samples.length * 2)
  for (let i = 0; i < samples.length; i++)
    data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32768))), i * 2)
  return data
}

export function wav(data: Buffer) {
  const header = Buffer.from(
    "524946460000000057415645666d74201000000001000100803e0000007d0000020010006461746100000000",
    "hex",
  )
  header.writeUInt32LE(data.length + 36, 4)
  header.writeUInt32LE(data.length, 40)
  return Buffer.concat([header, data])
}

// Keep downloads independent of short, one-shot dictation sessions.
let preparing: Promise<string> | undefined
const shutdown = new AbortController()
export function stopHex() {
  shutdown.abort()
}
async function install(folder: string) {
  const exe = join(folder, "hex.exe")
  const signal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(900000)])
  await mkdir(folder, { recursive: true })
  if (!(await valid(exe, hash))) {
    const part = exe + ".part"
    try {
      const res = await fetch(url, { signal })
      if (!res.ok || !res.body) throw Error("Hex indisponível")
      await pipeline(Readable.fromWeb(res.body as any), createWriteStream(part), { signal })
      if (!(await valid(part, hash))) throw Error("Falha na verificação do Hex")
      await rename(part, exe)
    } finally {
      await rm(part, { force: true })
    }
  }
  const opts = options(folder, signal)
  const marker = join(folder, "parakeet.ready")
  if ((await readFile(marker, "utf8").catch(() => "")) !== version) {
    // Do not change the model selected by a running standalone Hex.
    const running = await run(exe, ["status", "--json"], opts).then(
      () => true,
      (e) => e.code !== 3,
    )
    if (!running) {
      await run(exe, ["model", "install", ...args, "--json"], opts)
      await writeFile(marker, version)
    }
  }
  return exe
}

function options(folder: string, signal: AbortSignal) {
  const { SystemRoot, TEMP, TMP, PATH, USERPROFILE, SystemDrive } = process.env
  return {
    cwd: folder,
    signal,
    windowsHide: true,
    env: {
      SystemRoot,
      TEMP,
      TMP,
      PATH,
      USERPROFILE,
      SystemDrive,
      APPDATA: folder,
      LOCALAPPDATA: folder,
      HEX_APPLICATION_SUPPORT_DIR: folder,
    },
  }
}

let ready = ""
let retry = 0
export function localHex(root: string) {
  const folder = join(root, "hex-" + version)
  return async (data: Buffer, signal: AbortSignal) => {
    if (!ready) {
      if (!preparing && Date.now() >= retry) {
        preparing = install(folder)
          .then((exe) => {
            ready = exe
            return exe
          })
          .catch(() => {
            preparing = undefined
            retry = Date.now() + 60000
            return ""
          })
      }
      return ""
    }
    const file = join(folder, randomUUID() + ".wav")
    try {
      await writeFile(file, wav(data), { flag: "wx", signal })
      const result = await run(ready, ["transcribe", file, "--model", ...args], {
        ...options(folder, signal),
        timeout: 45000,
      })
      return result.stdout.trim()
    } catch (e) {
      if (!signal.aborted && String((e as { stderr?: string }).stderr).includes("model install")) {
        await rm(join(folder, "parakeet.ready"), { force: true })
        preparing = undefined
        ready = ""
      }
      return ""
    } finally {
      await rm(file, { force: true })
    }
  }
}
