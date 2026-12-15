import { modelTree } from "./kore-hf-tree"
import { spawn, spawnSync, type ChildProcess } from "node:child_process"
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { cpus, freemem, homedir, totalmem } from "node:os"
import { basename, dirname, join } from "node:path"
import { Readable } from "node:stream"
import { app, ipcMain } from "electron"
import { saveProvider } from "./kore-ai"
import { setIslandTaskHint } from "./kore-island"

export interface HardwareProfile {
  ramTotalGB: number
  ramFreeGB: number
  vramTotalGB: number
  gpuName: string
  cpuName: string
  cpuThreads: number
  diskFreeGB: number
}

export interface FitAssessment {
  tier: "smooth" | "good" | "slow" | "wont_fit"
  label: string
  detail: string
  enoughDisk: boolean
}

export interface LocalModelQuant {
  id: string
  files: Array<{ path: string; size: number }>
  totalBytes: number
  totalGB: number
  fit?: FitAssessment
}

export interface InstalledLocalModel {
  id: string
  repo: string
  quant: string
  modelAlias: string
  entryFile: string
  folder: string
  totalBytes: number
  installedAt: string
  providerId?: string
}

export interface LocalModelProgress {
  active: boolean
  modelId: string
  phase: "idle" | "runtime" | "downloading" | "starting" | "done" | "error" | "cancelled"
  detail: string
  percent: number
  downloadedBytes: number
  totalBytes: number
  speedMBs: number
  error?: string
}

export const LOCAL_AI_PORT = 11435
export const LOCAL_AI_BASE_URL = `http://127.0.0.1:${LOCAL_AI_PORT}/v1`

export type LocalModelCategory = "code" | "fast" | "uncensored" | "reasoning"

export const LOCAL_MODEL_CATALOG = [
  {
    id: "qwen3-coder-30b-a3b",
    name: "Qwen3 Coder 30B-A3B",
    repo: "unsloth/Qwen3-Coder-30B-A3B-Instruct-GGUF",
    badge: "30B MoE · Código",
    description: "Top para programar — MoE 30B com só 3B ativos por token, muito rápido.",
    recommendedQuant: "Q4_K_M",
    categories: ["code", "fast"] as const,
  },
  {
    id: "kimi-k27-code",
    name: "Kimi K2.7 Code",
    repo: "unsloth/Kimi-K2.7-Code-GGUF",
    badge: "Código · Pro",
    description: "Modelo focado em engenharia de software e geração de código (Unsloth).",
    recommendedQuant: "UD-IQ2_XXS",
    categories: ["code", "reasoning"] as const,
  },
  {
    id: "qwen38-9b-distill",
    name: "Qwen 3.8 9B Distill",
    repo: "empero-ai/Qwen3.8-9B-Distill-GGUF",
    badge: "9B · Código",
    description: "9B destilado muito forte em código e raciocínio rápido.",
    recommendedQuant: "Q4_K_M",
    categories: ["code", "fast", "reasoning"] as const,
  },
  {
    id: "qwen35-9b-deepseek-v4",
    name: "Qwen 3.5 9B × DeepSeek V4",
    repo: "Jackrong/Qwen3.5-9B-DeepSeek-V4-Flash-GGUF",
    badge: "9B · Flash",
    description: "Destilado do DeepSeek V4 Flash em 9B — ótimo em lógica e código no PC.",
    recommendedQuant: "Q4_K_M",
    categories: ["code", "fast", "reasoning"] as const,
  },
  {
    id: "ornith-1.5-9b-base",
    name: "Ornith 1.5 9B",
    repo: "ornith-ai/Ornith-1.5-9B-GGUF",
    badge: "9B · Rápido",
    description: "Versão oficial Ornith 1.5 9B, ágil para uso diário.",
    recommendedQuant: "Q4_K_M",
    categories: ["fast"] as const,
  },
  {
    id: "ornith-1.5-9b",
    name: "Ornith 1.5 9B Uncensored",
    repo: "mradermacher/Ornith-1.5-9B-uncensored-GGUF",
    badge: "9B · Sem censura",
    description: "Modelo 9B sem censura, ótimo equilíbrio entre velocidade e qualidade.",
    recommendedQuant: "Q4_K_M",
    categories: ["uncensored", "fast"] as const,
  },
  {
    id: "qwen4-35b-a3b",
    name: "Qwen4 35B-A3B Uncensored",
    repo: "bartowski/OpenUncensored_Qwen4-35B-A3B-Uncensored-GGUF",
    badge: "35B MoE",
    description: "MoE 35B sem censura com apenas 3B ativos — rápido mesmo em RAM.",
    recommendedQuant: "Q4_K_M",
    categories: ["uncensored", "reasoning"] as const,
  },
  {
    id: "artemis-31b",
    name: "TheDrummer Artemis 31B v1.2",
    repo: "bartowski/TheDrummer_Artemis-31B-v1.2-GGUF",
    badge: "31B",
    description: "Modelo 31B criativo, sem censura e detalhado (bartowski GGUF).",
    recommendedQuant: "Q4_K_M",
    categories: ["uncensored", "reasoning"] as const,
  },
  {
    id: "qwen36-40b-opus-deckard",
    name: "Qwen3.6 40B Opus Deckard",
    repo: "DavidAU/Qwen3.6-40B-Claude-4.6-Opus-Deckard-Heretic-Uncensored-Thinking-NEO-CODE-Di-IMatrix-MAX-GGUF",
    badge: "40B Thinking",
    description: "Modelo 40B focado em raciocínio, código e respostas sem censura (DavidAU).",
    recommendedQuant: "Q4_K_M",
    categories: ["code", "uncensored", "reasoning"] as const,
  },
  {
    id: "deepseek-v4-flash",
    name: "DeepSeek-V4-Flash-0731",
    repo: "unsloth/DeepSeek-V4-Flash-0731-GGUF",
    badge: "Flagship",
    description: "DeepSeek V4 Flash oficial da Unsloth (grande, exige bastante RAM/VRAM).",
    recommendedQuant: "UD-IQ1_S",
    categories: ["code", "reasoning"] as const,
  },
  {
    id: "qwen25-7b",
    name: "Qwen 2.5 7B Instruct",
    repo: "unsloth/Qwen2.5-7B-Instruct-GGUF",
    badge: "7B · Leve",
    description: "Rápido, ótimo em código e português (~4.7 GB).",
    recommendedQuant: "Q4_K_M",
    categories: ["code", "fast"] as const,
  },
  {
    id: "llama32-3b",
    name: "Llama 3.2 3B Instruct",
    repo: "unsloth/Llama-3.2-3B-Instruct-GGUF",
    badge: "3B · Ultraleve",
    description: "Roda tranquilo em praticamente qualquer PC (~2.0 GB).",
    recommendedQuant: "Q4_K_M",
    categories: ["fast"] as const,
  },
] as const

let cachedHardware: { at: number; value: HardwareProfile } | null = null

export function detectHardware(): HardwareProfile {
  if (cachedHardware && Date.now() - cachedHardware.at < 60_000) return cachedHardware.value
  const ramTotalGB = Math.round((totalmem() / 1024 ** 3) * 10) / 10
  const ramFreeGB = Math.round((freemem() / 1024 ** 3) * 10) / 10
  const cpuList = cpus()
  const cpuName = cpuList[0]?.model?.trim() || "CPU"
  const cpuThreads = cpuList.length || 4
  let gpuName = "Integrada / CPU"
  let vramTotalGB = 0
  let diskFreeGB = 0

  if (process.platform === "win32") {
    try {
      const smi = spawnSync("nvidia-smi", ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"], {
        encoding: "utf8",
        windowsHide: true,
        timeout: 3000,
      })
      if (smi.status === 0 && smi.stdout?.trim()) {
        const lines = smi.stdout.trim().split(/\r?\n/)
        const parts = lines[0]!.split(",").map((s) => s.trim())
        if (parts[0]) gpuName = parts[0]
        const mb = Number(parts[1])
        if (Number.isFinite(mb) && mb > 0) vramTotalGB = Math.round((mb / 1024) * 10) / 10
      }
    } catch {}

    if (vramTotalGB === 0) {
      try {
        const ps = `$g = Get-CimInstance Win32_VideoController | Sort-Object AdapterRAM -Descending | Select-Object -First 1; if ($g) { "$($g.Name)|$($g.AdapterRAM)" }`
        const out = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], {
          encoding: "utf8",
          windowsHide: true,
          timeout: 4000,
        })
        const line = out.stdout?.trim()
        if (line && line.includes("|")) {
          const [name, bytesStr] = line.split("|")
          if (name?.trim()) gpuName = name.trim()
          const bytes = Number(bytesStr)
          if (Number.isFinite(bytes) && bytes > 0) vramTotalGB = Math.round((bytes / 1024 ** 3) * 10) / 10
        }
      } catch {}
    }

    try {
      const drive = localAiRoot().slice(0, 1) || "C"
      const psDisk = `(Get-PSDrive -Name '${drive}').Free`
      const out = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", psDisk], {
        encoding: "utf8",
        windowsHide: true,
        timeout: 3000,
      })
      const freeBytes = Number(out.stdout?.trim())
      if (Number.isFinite(freeBytes) && freeBytes > 0) diskFreeGB = Math.round((freeBytes / 1024 ** 3) * 10) / 10
    } catch {}
  }

  const value: HardwareProfile = { ramTotalGB, ramFreeGB, vramTotalGB, gpuName, cpuName, cpuThreads, diskFreeGB }
  cachedHardware = { at: Date.now(), value }
  return value
}

export function assessModelFit(totalGB: number, hw: HardwareProfile): FitAssessment {
  const neededMem = totalGB * 1.18
  const enoughDisk = hw.diskFreeGB === 0 || hw.diskFreeGB >= totalGB + 2

  if (hw.vramTotalGB > 0 && neededMem <= hw.vramTotalGB) {
    return {
      tier: "smooth",
      label: "Roda tranquilo (GPU)",
      detail: `Cabe inteiro na sua ${hw.gpuName} (${hw.vramTotalGB} GB VRAM) — respostas rápidas.`,
      enoughDisk,
    }
  }
  if (hw.vramTotalGB > 0 && neededMem <= hw.vramTotalGB + hw.ramTotalGB * 0.72) {
    return {
      tier: "good",
      label: "Roda bem (GPU + RAM)",
      detail: `Divide entre ${hw.gpuName} (${hw.vramTotalGB} GB) e RAM (${hw.ramTotalGB} GB) — velocidade moderada.`,
      enoughDisk,
    }
  }
  if (neededMem <= hw.ramTotalGB * 0.85) {
    return {
      tier: "slow",
      label: "Vai demorar (CPU/RAM)",
      detail: `Cabe nos ${hw.ramTotalGB} GB de RAM, mas sem caber na VRAM — geração mais lenta.`,
      enoughDisk,
    }
  }
  return {
    tier: "wont_fit",
    label: "Muito pesado pro PC",
    detail: `Precisa de ~${Math.ceil(neededMem)} GB de memória (seu PC tem ${hw.vramTotalGB} GB VRAM + ${hw.ramTotalGB} GB RAM). Escolha uma versão menor.`,
    enoughDisk,
  }
}

let runningProc: ChildProcess | null = null
let runningModelId: string | null = null
let activeAbort: AbortController | null = null
let progressState: LocalModelProgress = {
  active: false,
  modelId: "",
  phase: "idle",
  detail: "",
  percent: 0,
  downloadedBytes: 0,
  totalBytes: 0,
  speedMBs: 0,
}

function localAiRoot(): string {
  const base =
    process.platform === "win32"
      ? process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local")
      : process.env.XDG_DATA_HOME || join(homedir(), ".local", "share")
  return join(base, "Kore", "local-ai")
}

function runtimeDir(): string {
  return join(localAiRoot(), "runtime")
}

function modelsDir(): string {
  return join(localAiRoot(), "models")
}

function registryPath(): string {
  return join(localAiRoot(), "installed.json")
}

export function loadInstalledModels(): InstalledLocalModel[] {
  const file = registryPath()
  if (!existsSync(file)) return []
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"))
    if (!Array.isArray(parsed)) return []
    return (parsed as InstalledLocalModel[]).filter((m) => Boolean(m.entryFile && existsSync(m.entryFile)))
  } catch {
    return []
  }
}

function saveInstalledModels(list: InstalledLocalModel[]): void {
  mkdirSync(localAiRoot(), { recursive: true })
  writeFileSync(registryPath(), JSON.stringify(list, null, 2) + "\n", { mode: 0o600 })
}

function setProgress(patch: Partial<LocalModelProgress>): void {
  progressState = { ...progressState, ...patch }
  if (progressState.active && progressState.phase !== "idle") {
    setIslandTaskHint({
      id: "local-model-install",
      title: progressState.detail.slice(0, 26) || "Baixando IA local",
      progress: Math.round(progressState.percent),
    })
  } else {
    setIslandTaskHint(null)
  }
}

function findLlamaServerExe(dir: string): string | null {
  if (!existsSync(dir)) return null
  const target = process.platform === "win32" ? "llama-server.exe" : "llama-server"
  const walk = (cur: string, depth: number): string | null => {
    if (depth > 3) return null
    for (const entry of readdirSync(cur, { withFileTypes: true })) {
      const full = join(cur, entry.name)
      if (entry.isFile() && entry.name.toLowerCase() === target) return full
      if (entry.isDirectory()) {
        const hit = walk(full, depth + 1)
        if (hit) return hit
      }
    }
    return null
  }
  return walk(dir, 0)
}

async function downloadFileWithResume(
  url: string,
  destPath: string,
  signal: AbortSignal,
  onChunk: (bytesAdded: number) => void,
): Promise<void> {
  mkdirSync(dirname(destPath), { recursive: true })
  const partPath = `${destPath}.part`
  const existingSize = existsSync(partPath) ? statSync(partPath).size : 0

  const headers: Record<string, string> = { "User-Agent": "Kore-Desktop" }
  if (existingSize > 0) headers.Range = `bytes=${existingSize}-`

  const res = await fetch(url, { headers, redirect: "follow", signal })
  if (res.status === 416) {
    if (existsSync(partPath)) renameSync(partPath, destPath)
    return
  }
  if (!res.ok && res.status !== 206) {
    throw new Error(`Falha no download (HTTP ${res.status}): ${basename(destPath)}`)
  }
  const append = res.status === 206 && existingSize > 0
  if (append) onChunk(existingSize)

  const body = res.body
  if (!body) throw new Error("Resposta de download vazia.")

  await new Promise<void>((resolve, reject) => {
    const out = createWriteStream(partPath, { flags: append ? "a" : "w" })
    const nodeStream = Readable.fromWeb(body as Parameters<typeof Readable.fromWeb>[0])
    const onAbort = () => {
      nodeStream.destroy(new Error("Download cancelado."))
      out.close()
    }
    signal.addEventListener("abort", onAbort, { once: true })
    nodeStream.on("data", (chunk: Buffer) => onChunk(chunk.length))
    nodeStream.on("error", (err) => {
      signal.removeEventListener("abort", onAbort)
      out.close()
      reject(err)
    })
    out.on("error", (err) => {
      signal.removeEventListener("abort", onAbort)
      reject(err)
    })
    out.on("finish", () => {
      signal.removeEventListener("abort", onAbort)
      resolve()
    })
    nodeStream.pipe(out)
  })

  renameSync(partPath, destPath)
}

async function ensureLlamaRuntime(signal: AbortSignal): Promise<string> {
  const existing = findLlamaServerExe(runtimeDir())
  if (existing) return existing
  if (process.platform !== "win32") {
    throw new Error("Download automático do runtime llama.cpp suportado no Windows x64.")
  }

  setProgress({ phase: "runtime", detail: "Buscando motor local (llama.cpp)...", percent: 2 })
  const relRes = await fetch("https://api.github.com/repos/ggml-org/llama.cpp/releases/latest", {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "Kore-Desktop" },
    signal,
  })
  if (!relRes.ok) throw new Error(`Falha ao consultar llama.cpp (HTTP ${relRes.status}).`)
  const rel = (await relRes.json()) as { assets?: Array<{ name: string; browser_download_url: string; size: number }> }
  const assets = rel.assets ?? []

  // Prioriza Vulkan x64 (funciona em NVIDIA, AMD e Intel sem exigir CUDA Toolkit), fallback AVX2/CPU
  const asset =
    assets.find((a) => /bin-win-vulkan-x64\.zip$/i.test(a.name)) ??
    assets.find((a) => /bin-win-avx2-x64\.zip$/i.test(a.name)) ??
    assets.find((a) => /bin-win-.*x64\.zip$/i.test(a.name))
  if (!asset) throw new Error("Binário Windows x64 do llama.cpp não encontrado na última release.")

  const zipPath = join(runtimeDir(), asset.name)
  let got = 0
  setProgress({ phase: "runtime", detail: `Baixando motor ${asset.name}...`, percent: 5 })
  await downloadFileWithResume(asset.browser_download_url, zipPath, signal, (n) => {
    got += n
    const pct = asset.size > 0 ? Math.min(95, Math.round((got / asset.size) * 100)) : 50
    setProgress({ phase: "runtime", detail: `Baixando motor local (${pct}%)...`, percent: Math.round(pct * 0.1) })
  })

  setProgress({ phase: "runtime", detail: "Extraindo motor llama-server...", percent: 10 })
  const ps = `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${runtimeDir().replace(/'/g, "''")}' -Force`
  const ex = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", ps], {
    windowsHide: true,
    timeout: 60_000,
  })
  rmSync(zipPath, { force: true })
  if (ex.status !== 0) throw new Error("Falha ao extrair motor llama.cpp.")

  const exe = findLlamaServerExe(runtimeDir())
  if (!exe) throw new Error("llama-server.exe não encontrado após extração.")
  return exe
}

export async function listHfQuants(repo: string): Promise<{ ok: boolean; repo: string; quants: LocalModelQuant[]; error?: string; retryAt?: number; cached?: boolean }> {
  const cleanRepo = repo
    .trim()
    .replace(/^https?:\/\/huggingface\.co\//i, "")
    .replace(/\/+$/, "")
  if (!/^[\w.-]+\/[\w.-]+$/.test(cleanRepo)) {
    return { ok: false, repo: cleanRepo, quants: [], error: "Formato inválido. Use dono/repositorio (ex: unsloth/DeepSeek-V4-Flash-0731-GGUF)." }
  }
  try {
    const { entries, cached, retryAt } = await modelTree(cleanRepo)
    if (!entries) return { ok: false, repo: cleanRepo, quants: [], retryAt, error: "O Hugging Face limitou as consultas temporariamente." }
    const ggufs = entries.filter(
      (e) =>
        e.type === "file" &&
        e.path.toLowerCase().endsWith(".gguf") &&
        !/mmproj|dspark/i.test(e.path),
    )

    const grouped = new Map<string, Array<{ path: string; size: number }>>()
    for (const file of ggufs) {
      const parts = file.path.split("/")
      const key =
        parts.length > 1
          ? parts[0]!
          : basename(file.path, ".gguf").replace(/-\d{5}-of-\d{5}$/i, "")
      const arr = grouped.get(key) ?? []
      arr.push({ path: file.path, size: file.size ?? 0 })
      grouped.set(key, arr)
    }

    const hw = detectHardware()
    const quants: LocalModelQuant[] = Array.from(grouped.entries())
      .map(([id, files]) => {
        files.sort((a, b) => a.path.localeCompare(b.path))
        const totalBytes = files.reduce((sum, f) => sum + f.size, 0)
        const totalGB = Math.round((totalBytes / 1024 ** 3) * 100) / 100
        return {
          id,
          files,
          totalBytes,
          totalGB,
          fit: assessModelFit(totalGB, hw),
        }
      })
      .sort((a, b) => a.totalBytes - b.totalBytes)

    return { ok: true, repo: cleanRepo, quants, cached }
  } catch (err) {
    return { ok: false, repo: cleanRepo, quants: [], error: err instanceof Error ? err.message : String(err) }
  }
}

export function stopLocalModel(): { ok: boolean } {
  if (runningProc && !runningProc.killed) {
    try {
      runningProc.kill()
    } catch {}
  }
  runningProc = null
  runningModelId = null
  return { ok: true }
}

export async function startLocalModel(id: string): Promise<{ ok: boolean; url?: string; model?: string; error?: string }> {
  const installed = loadInstalledModels()
  const target = installed.find((m) => m.id === id)
  if (!target) return { ok: false, error: "Modelo instalado não encontrado." }
  if (!existsSync(target.entryFile)) return { ok: false, error: "Arquivo GGUF não encontrado no disco." }

  const exe = findLlamaServerExe(runtimeDir())
  if (!exe) return { ok: false, error: "Motor llama-server não encontrado. Reinstale o modelo." }

  stopLocalModel()

  const proc = spawn(
    exe,
    [
      "--model",
      target.entryFile,
      "--host",
      "127.0.0.1",
      "--port",
      String(LOCAL_AI_PORT),
      "--alias",
      target.modelAlias,
      "--ctx-size",
      "8192",
      "-ngl",
      "auto",
    ],
    {
      windowsHide: true,
      stdio: "ignore",
    },
  )
  runningProc = proc
  runningModelId = target.id
  proc.on("exit", () => {
    if (runningProc === proc) {
      runningProc = null
      runningModelId = null
    }
  })

  // Aguarda o servidor ficar pronto para responder
  for (let i = 0; i < 60; i++) {
    if (runningProc !== proc) return { ok: false, error: "Servidor local encerrou ao carregar o modelo (verifique RAM/VRAM)." }
    try {
      const r = await fetch(`http://127.0.0.1:${LOCAL_AI_PORT}/health`, { signal: AbortSignal.timeout(1000) })
      if (r.ok) {
        const providerId = saveProvider({
          name: "Kore Local",
          url: LOCAL_AI_BASE_URL,
          model: target.modelAlias,
          local: true,
        })
        target.providerId = providerId
        saveInstalledModels(installed)
        return { ok: true, url: LOCAL_AI_BASE_URL, model: target.modelAlias }
      }
    } catch {
      // still loading
    }
    await new Promise((r) => setTimeout(r, 1000))
  }
  return { ok: true, url: LOCAL_AI_BASE_URL, model: target.modelAlias }
}

export async function installLocalModel(input: {
  repo: string
  quantId: string
}): Promise<{ ok: boolean; model?: InstalledLocalModel; error?: string }> {
  if (progressState.active) {
    return { ok: false, error: "Já existe um download em andamento." }
  }
  const listed = await listHfQuants(input.repo)
  if (!listed.ok) return { ok: false, error: listed.error }
  const quant = listed.quants.find((q) => q.id === input.quantId)
  if (!quant || quant.files.length === 0) {
    return { ok: false, error: `Quantização "${input.quantId}" não encontrada em ${listed.repo}.` }
  }

  const slug = listed.repo.replace(/[^a-zA-Z0-9._-]+/g, "_")
  const modelId = `${slug}:${quant.id}`
  const modelAlias = `${listed.repo.split("/")[1] || slug}-${quant.id}`.slice(0, 80)
  const targetDir = join(modelsDir(), slug, quant.id)

  activeAbort = new AbortController()
  const signal = activeAbort.signal
  setProgress({
    active: true,
    modelId,
    phase: "runtime",
    detail: "Preparando motor local...",
    percent: 1,
    downloadedBytes: 0,
    totalBytes: quant.totalBytes,
    speedMBs: 0,
    error: undefined,
  })

  try {
    await ensureLlamaRuntime(signal)

    let downloaded = 0
    const startedAt = Date.now()
    const entryFile = join(targetDir, basename(quant.files[0]!.path))

    for (let i = 0; i < quant.files.length; i++) {
      const f = quant.files[i]!
      const dest = join(targetDir, basename(f.path))
      if (existsSync(dest) && statSync(dest).size >= f.size && f.size > 0) {
        downloaded += f.size
        continue
      }
      const url = `https://huggingface.co/${listed.repo}/resolve/main/${f.path}`
      setProgress({
        phase: "downloading",
        detail: `Baixando parte ${i + 1}/${quant.files.length} (${basename(f.path)})`,
      })
      await downloadFileWithResume(url, dest, signal, (added) => {
        downloaded += added
        const elapsed = Math.max(0.2, (Date.now() - startedAt) / 1000)
        const speedMBs = Math.round((downloaded / 1024 / 1024 / elapsed) * 10) / 10
        const pct = quant.totalBytes > 0 ? Math.min(98, Math.round(10 + (downloaded / quant.totalBytes) * 85)) : 50
        setProgress({
          phase: "downloading",
          downloadedBytes: downloaded,
          totalBytes: quant.totalBytes,
          speedMBs,
          percent: pct,
          detail: `Parte ${i + 1}/${quant.files.length} · ${(downloaded / 1024 ** 3).toFixed(2)} / ${quant.totalGB} GB (${speedMBs} MB/s)`,
        })
      })
    }

    const record: InstalledLocalModel = {
      id: modelId,
      repo: listed.repo,
      quant: quant.id,
      modelAlias,
      entryFile,
      folder: targetDir,
      totalBytes: quant.totalBytes,
      installedAt: new Date().toISOString(),
    }
    const list = loadInstalledModels().filter((m) => m.id !== modelId)
    list.unshift(record)
    saveInstalledModels(list)

    setProgress({ phase: "starting", detail: "Configurando e iniciando modelo no Kore...", percent: 97 })
    const started = await startLocalModel(modelId)
    if (!started.ok) {
      setProgress({ active: false, phase: "error", detail: started.error || "Erro ao iniciar", error: started.error })
      return { ok: false, error: started.error }
    }

    setProgress({ active: false, phase: "done", detail: `${modelAlias} pronto para uso no Kore!`, percent: 100 })
    return { ok: true, model: record }
  } catch (err) {
    const cancelled = signal.aborted
    const msg = cancelled ? "Download cancelado." : err instanceof Error ? err.message : String(err)
    setProgress({
      active: false,
      phase: cancelled ? "cancelled" : "error",
      detail: msg,
      error: cancelled ? undefined : msg,
    })
    return { ok: false, error: msg }
  } finally {
    activeAbort = null
  }
}

export function removeLocalModel(id: string): { ok: boolean } {
  if (runningModelId === id) stopLocalModel()
  const list = loadInstalledModels()
  const target = list.find((m) => m.id === id)
  if (target?.folder && existsSync(target.folder)) {
    rmSync(target.folder, { recursive: true, force: true })
  }
  saveInstalledModels(list.filter((m) => m.id !== id))
  return { ok: true }
}

export function registerKoreLocalModelsHandlers(): void {
  ipcMain.handle("kore:private-query", async (_, text: string) => {
    const model = loadInstalledModels().find(m => m.id === runningModelId)
    if (!model) throw Error("Inicie um modelo local nas configurações.")
    if (typeof text !== "string" || !text.trim() || text.length > 32000) throw Error("Pergunta inválida.")
    const res = await fetch(LOCAL_AI_BASE_URL + "/chat/completions", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(180000),
      headers: {"Content-Type":"application/json"},
      body: JSON.stringify({model:model.modelAlias,messages:[{role:"user",content:text}],stream:false})
    })
    if (!res.ok) throw Error("O modelo local recusou a solicitação.")
    const data = await res.json() as {choices?:{message?:{content?:string}}[],usage?:{total_tokens?:number}}
    const answer = data.choices?.[0]?.message?.content
    if (!answer) throw Error("Resposta local vazia.")
    return {answer, tokens:data.usage?.total_tokens ?? 0, model:model.modelAlias}
  })
  ipcMain.handle("kore:local-models-state", () => ({
    catalog: LOCAL_MODEL_CATALOG,
    installed: loadInstalledModels(),
    runningModelId,
    serverUrl: LOCAL_AI_BASE_URL,
    progress: progressState,
    hardware: detectHardware(),
  }))
  ipcMain.handle("kore:local-models-quants", (_, repo: string) => listHfQuants(repo))
  ipcMain.handle("kore:local-models-install", (_, input: { repo: string; quantId: string }) => installLocalModel(input))
  ipcMain.handle("kore:local-models-cancel", () => {
    activeAbort?.abort()
    return { ok: true }
  })
  ipcMain.handle("kore:local-models-start", (_, id: string) => startLocalModel(id))
  ipcMain.handle("kore:local-models-stop", () => stopLocalModel())
  ipcMain.handle("kore:local-models-remove", (_, id: string) => removeLocalModel(id))

  app.on("before-quit", () => {
    stopLocalModel()
  })
}
