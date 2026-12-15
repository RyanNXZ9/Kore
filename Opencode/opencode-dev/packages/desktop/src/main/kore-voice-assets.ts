import { createHash } from "node:crypto"
import { execFile } from "node:child_process"
import { createReadStream, createWriteStream, existsSync } from "node:fs"
import { mkdir, rename, rm, statfs } from "node:fs/promises"
import { join } from "node:path"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import { promisify } from "node:util"

const run = promisify(execFile)
const github = "https://github.com/k2-fsa/sherpa-onnx/releases/download/"
const npm = "https://registry.npmjs.org/"
const assets = [
  ["7z.tgz", npm + "7zip-bin/-/7zip-bin-5.2.0.tgz", "04f9738ee00be8be53f5d06254a9e6e4b5117b17f8b74058477d870e62764a7d"],
  [
    "node.tgz",
    npm + "sherpa-onnx-node/-/sherpa-onnx-node-1.12.20.tgz",
    "bee69c61f48823c4e2b88400e0d68c46d11627acbfb562ee6babeb26804fa206",
  ],
  [
    "win-x64.tgz",
    npm + "sherpa-onnx-win-x64/-/sherpa-onnx-win-x64-1.12.20.tgz",
    "7734f05444ba26c8453130bca5d86598f2504798faa8f84b5634ba902a185bc8",
  ],
  [
    "silero_vad.onnx",
    github + "asr-models/silero_vad.onnx",
    "9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6",
  ],
  [
    "whisper.tar.bz2",
    github + "asr-models/sherpa-onnx-whisper-tiny.tar.bz2",
    "c46116994e539aa165266d96b325252728429c12535eb9d8b6a2b10f129e66b1",
  ],
  [
    "kokoro.tar.bz2",
    github + "tts-models/kokoro-int8-multi-lang-v1_0.tar.bz2",
    "72c347230107ef8a31098ec4d468a605244beef5f1ed00db97efa13518800653",
  ],
] as const
const full = [
  "kokoro-hd.tar.bz2",
  github + "tts-models/kokoro-multi-lang-v1_0.tar.bz2",
  "60703707bc05ccd48d60e1eb723f38b07d6e474795a0b6a588d7220400e0f7a4",
] as const

export async function valid(path: string, hash: string) {
  if (!existsSync(path)) return false
  const sum = createHash("sha256")
  for await (const buf of createReadStream(path)) sum.update(buf)
  return sum.digest("hex") === hash
}
export async function prepareVoice(
  root: string,
  signal: AbortSignal,
  status: (s: string) => void,
  hd = false,
  dictate = false,
) {
  const target = join(root, "kokoro-1.12.20")
  const existing = existsSync(target)
  const modelDir = hd ? "kokoro-multi-lang-v1_0" : "kokoro-int8-multi-lang-v1_0"
  if (existing && (dictate || existsSync(join(target, modelDir, hd ? "model.onnx" : "model.int8.onnx")))) return target
  const shared = assets.filter(([file]) => file !== "kokoro.tar.bz2")
  const downloads = existing ? [assets[0], hd ? full : assets[5]] : dictate ? shared : hd ? [...assets, full] : assets
  const staging = join(root, "preparing")
  await mkdir(root, { recursive: true })
  await rm(staging, { recursive: true, force: true })
  const disk = await statfs(root)
  if (disk.bavail * disk.bsize < (hd ? 1700000000 : 950000000))
    throw Error(hd ? "Libere 1,7 GB para preparar a voz em alta qualidade." : "Libere 1 GB para preparar a voz local.")
  await mkdir(staging)
  const tar = join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe")
  const opts = { windowsHide: true, cwd: staging, signal }
  for (const [file, url, hash] of downloads) {
    signal.throwIfAborted()
    const path = join(root, file)
    const name = file.split(".")[0]
    if (!(await valid(path, hash))) {
      status("Baixando " + name + "…")
      const res = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(600000)]) })
      if (!res.ok || !res.body) throw Error("Falha ao baixar " + name + " • HTTP " + res.status)
      const size = Number(res.headers.get("content-length"))
      let n = 0
      const src = Readable.fromWeb(res.body as any)
      src.on("data", (chunk) => {
        n += chunk.length
        status("Baixando " + name + " · " + (size ? Math.floor((n * 100) / size) + "%" : Math.round(n / 1e6) + " MB"))
      })
      await pipeline(src, createWriteStream(path), { signal })
      if (!(await valid(path, hash))) throw Error("Falha de integridade no pacote " + name + ". Tente novamente.")
    }
    status("Preparando " + name + "…")
    if (file === "7z.tgz") await run(tar, ["-xf", path, "package/win/x64/7za.exe"], opts)
    else if (file.endsWith(".tgz")) {
      const dest = join(staging, "node_modules", "sherpa-onnx-" + name)
      await mkdir(dest, { recursive: true })
      await run(tar, ["-xf", path, "--strip-components", "1", "-C", dest], opts)
    } else if (file.endsWith(".bz2")) {
      const archive = name + ".tar"
      await run(join(staging, "package/win/x64/7za.exe"), ["x", path, "-y"], opts)
      await run(tar, ["-xf", archive], opts)
      await rm(join(staging, archive))
    } else await rename(path, join(staging, file))
  }
  for (const extra of [
    "package",
    "sherpa-onnx-whisper-tiny/test_wavs",
    "sherpa-onnx-whisper-tiny/tiny-encoder.onnx",
    "sherpa-onnx-whisper-tiny/tiny-decoder.onnx",
  ])
    await rm(join(staging, extra), { force: true, recursive: true })
  signal.throwIfAborted()
  if (existing) {
    await rename(join(staging, modelDir), join(target, modelDir))
    await rm(staging, { recursive: true, force: true })
  } else await rename(staging, target)
  await Promise.all(downloads.map(([file]) => rm(join(root, file), { force: true }).catch(() => {})))
  return target
}
