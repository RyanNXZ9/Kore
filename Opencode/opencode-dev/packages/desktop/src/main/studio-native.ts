import { execFile } from "node:child_process"
import { createHash, randomUUID } from "node:crypto"
import { promisify } from "node:util"
import { mkdir, writeFile, rm, readFile } from "node:fs/promises"
import { join } from "node:path"
import { existsSync } from "node:fs"
const run = promisify(execFile)
export async function whisper(
  root: string,
  action: string,
  out: string,
  media?: string,
  model?: string,
  language = "auto",
) {
  const dir = join(root, "whisper")
  const binary = join(dir, "Release", "whisper-cli.exe")
  const weights = join(dir, "ggml-base.bin")
  if (action === "status") return { ready: existsSync(binary) && existsSync(weights) }
  await mkdir(dir, { recursive: true })
  if (action === "install") {
    if (!existsSync(binary)) {
      const r = await fetch("https://github.com/ggml-org/whisper.cpp/releases/download/v1.7.6/whisper-bin-x64.zip", {
        signal: AbortSignal.timeout(120000),
      })
      const bytes = Buffer.from(await r.arrayBuffer())
      if (
        !r.ok ||
        createHash("sha256").update(bytes).digest("hex") !==
          "0d2eca299c248f965bd0341bcb219db4b433c7f0c0ce2200d4df85765e8156a9"
      )
        throw Error("Falha ao validar whisper.cpp x64.")
      await writeFile(join(dir, "whisper.zip"), bytes)
      await run("tar.exe", ["-xf", "whisper.zip"], { cwd: dir, windowsHide: true })
      if (!existsSync(binary)) throw Error("whisper-cli.exe ausente no pacote.")
    }
    const data = model
      ? await readFile(model)
      : await fetch("https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin", {
          signal: AbortSignal.timeout(240000),
        }).then(async (r) => {
          if (!r.ok) throw Error("Modelo indisponível (HTTP " + r.status + "). Escolha o arquivo ggml-base.bin local.")
          return Buffer.from(await r.arrayBuffer())
        })
    if (
      createHash("sha256").update(data).digest("hex") !==
      "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe"
    )
      throw Error("Modelo inválido. Selecione ggml-base.bin multilíngue.")
    await writeFile(weights, data)
    return { ready: true }
  }
  if (!media) throw Error("Selecione uma mídia.")
  await mkdir(out, { recursive: true })
  const wav = join(out, "input.wav"),
    prefix = join(out, "Kore")
  try {
    await run(
      "ffmpeg",
      ["-loglevel", "error", "-nostdin", "-i", media, "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", wav],
      { windowsHide: true, timeout: 300000 },
    )
    await run(
      binary,
      [
        "-m",
        weights,
        "-f",
        wav,
        "-l",
        ["pt", "en", "es"].includes(language) ? language : "auto",
        "-osrt",
        "-otxt",
        "-of",
        prefix,
      ],
      { windowsHide: true, timeout: 3600000, maxBuffer: 8000000 },
    )
    if (!existsSync(prefix + ".srt")) throw Error("Nenhuma legenda gerada.")
    return { ready: true, path: prefix + ".srt" }
  } finally {
    await rm(wav, { force: true })
  }
}

export async function comfy(
  action: string,
  source: string,
  checkpoint: string,
  out: string,
  base = "http://127.0.0.1:8188",
) {
  async function get(route: string, body?: object) {
    const r = await fetch(base + route, {
      method: body ? "POST" : "GET",
      body: body ? JSON.stringify(body) : undefined,
      headers: { "Content-Type": "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    })
    if (!r.ok) throw Error("ComfyUI " + r.status + " " + (await r.text()).slice(0, 320))
    return r
  }
  const models: string[] = (await (await get("/object_info/CheckpointLoaderSimple")).json()).CheckpointLoaderSimple
    .input.required.ckpt_name[0]
  if (action === "status") return { ready: !!models.length, models }
  if (!models.includes(checkpoint)) throw Error("Selecione um checkpoint compatível com SD 1.5.")
  const node = (class_type: string, inputs: object) => ({ class_type, inputs })
  const prompt = {
    1: node("CheckpointLoaderSimple", { ckpt_name: checkpoint }),
    2: node("CLIPTextEncode", { text: source, clip: ["1", 1] }),
    3: node("CLIPTextEncode", { text: "blur, artifacts, watermark", clip: ["1", 1] }),
    4: node("EmptyLatentImage", { width: 512, height: 512, batch_size: 1 }),
    5: node("KSampler", {
      model: ["1", 0],
      positive: ["2", 0],
      negative: ["3", 0],
      latent_image: ["4", 0],
      seed: Math.floor(Math.random() * 2147483647),
      steps: 24,
      cfg: 7,
      sampler_name: "euler",
      scheduler: "normal",
      denoise: 1,
    }),
    6: node("VAEDecode", { samples: ["5", 0], vae: ["1", 2] }),
    7: node("SaveImage", { images: ["6", 0], filename_prefix: "Kore" }),
  }
  const { prompt_id: id } = await (await get("/prompt", { prompt, client_id: randomUUID() })).json()
  if (!id) throw Error("Fila indisponível.")
  for (let i = 0; i < 600; i++) {
    await new Promise((r) => setTimeout(r, 1200))
    const row = (await (await get("/history/" + encodeURIComponent(id))).json())[id]
    if (!row) continue
    const img = row.outputs?.["7"]?.images?.[0]
    if (!img) throw Error("Renderização falhou. Confira o checkpoint e a memória no ComfyUI.")
    const bytes = Buffer.from(await (await get("/view?" + new URLSearchParams(img))).arrayBuffer())
    if (bytes.toString("hex", 0, 8) !== "89504e470d0a1a0a") throw Error("PNG inválido.")
    await mkdir(out, { recursive: true })
    await writeFile(join(out, "Kore.png"), bytes)
    await writeFile(join(out, "workflow.json"), JSON.stringify(prompt, null, 2))
    return { ready: true, path: join(out, "Kore.png") }
  }
  throw Error("Tempo esgotado. Confira a fila do ComfyUI.")
}
