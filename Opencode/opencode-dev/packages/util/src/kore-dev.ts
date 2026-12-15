import { createHash, randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { basename, join, resolve } from "node:path"
import { graphRoot } from "./kore-store.js"

export const DEV_DIR_NAME = "dev"

export function projectHash(directory: string): string {
  const norm = resolve(directory || ".").replaceAll("\\", "/").toLowerCase()
  return createHash("sha1").update(norm).digest("hex").slice(0, 14)
}

function devRoot(baseDir?: string): string {
  return join(baseDir ?? graphRoot(), DEV_DIR_NAME)
}

async function atomicWriteJson(file: string, data: unknown): Promise<void> {
  await mkdir(join(file, ".."), { recursive: true })
  const tmp = `${file}.${randomUUID().slice(0, 8)}.tmp`
  try {
    await writeFile(tmp, JSON.stringify(data, null, 2) + "\n", "utf8")
    await rename(tmp, file)
  } finally {
    await rm(tmp, { force: true }).catch(() => {})
  }
}

async function readJsonSafe<T>(file: string, fallback: T): Promise<T> {
  try {
    if (!existsSync(file)) return fallback
    const raw = await readFile(file, "utf8")
    const parsed = JSON.parse(raw)
    return parsed as T
  } catch {
    return fallback
  }
}

// ---------------------------------------------------------------------------
// 1. Kore Preview
// ---------------------------------------------------------------------------

export interface PreviewElement {
  url: string
  selector: string
  tag: string
  id?: string
  classes?: string[]
  text?: string
  rect?: { x: number; y: number; width: number; height: number }
  styles?: Record<string, string>
  outerHtml?: string
}

export function validatePreviewUrl(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) throw Error("Informe uma URL para o Kore Preview.")
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`
  let url: URL
  try {
    url = new URL(candidate)
  } catch {
    throw Error("URL inválida para o Kore Preview.")
  }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname.toLowerCase())
  if (url.protocol !== "https:" && !(loopback && url.protocol === "http:")) {
    throw Error("O Kore Preview aceita HTTPS ou endereços locais (localhost / 127.0.0.1).")
  }
  return url.href
}

export function formatPreviewEditPrompt(element: PreviewElement, instruction: string): string {
  const cleanInstruction = instruction.trim()
  const lines = [
    "[Kore Preview · Alteração de elemento selecionado]",
    `URL: ${element.url}`,
    `Seletor CSS: \`${element.selector}\``,
    `Tag: <${element.tag.toLowerCase()}>${element.id ? `#${element.id}` : ""}${element.classes?.length ? `.${element.classes.join(".")}` : ""}`,
  ]
  if (element.text?.trim()) {
    lines.push(`Texto visível: "${element.text.trim().slice(0, 180)}"`)
  }
  if (element.rect) {
    lines.push(
      `Dimensões: ${Math.round(element.rect.width)}x${Math.round(element.rect.height)} em (${Math.round(element.rect.x)}, ${Math.round(element.rect.y)})`,
    )
  }
  if (element.styles && Object.keys(element.styles).length > 0) {
    const styleStr = Object.entries(element.styles)
      .filter(([, v]) => Boolean(v))
      .map(([k, v]) => `${k}: ${v}`)
      .join("; ")
    if (styleStr) lines.push(`Estilos computados: ${styleStr}`)
  }
  if (element.outerHtml?.trim()) {
    lines.push("HTML do elemento:", "```html", element.outerHtml.trim().slice(0, 600), "```")
  }
  lines.push("", `Alteração solicitada: ${cleanInstruction || "Inspecione e melhore este elemento."}`)
  return lines.join("\n")
}

// ---------------------------------------------------------------------------
// 2. Time Machine
// ---------------------------------------------------------------------------

export interface TimeMachineCheckpoint {
  id: string
  directory: string
  sessionId?: string
  messageId?: string
  label: string
  createdAt: string
  kind: "git" | "snapshot"
  ref: string
  branch?: string
  changedFiles: string[]
  restoredAt?: string
}

function tmFile(directory: string, baseDir?: string): string {
  return join(devRoot(baseDir), "timemachine", `${projectHash(directory)}.json`)
}

export async function listCheckpoints(directory: string, baseDir?: string): Promise<TimeMachineCheckpoint[]> {
  const items = await readJsonSafe<TimeMachineCheckpoint[]>(tmFile(directory, baseDir), [])
  return Array.isArray(items) ? items : []
}

export async function saveCheckpoints(
  directory: string,
  items: TimeMachineCheckpoint[],
  baseDir?: string,
): Promise<TimeMachineCheckpoint[]> {
  const trimmed = items.slice(0, 80)
  await atomicWriteJson(tmFile(directory, baseDir), trimmed)
  return trimmed
}

export async function addCheckpoint(
  checkpoint: TimeMachineCheckpoint,
  baseDir?: string,
): Promise<TimeMachineCheckpoint[]> {
  const existing = await listCheckpoints(checkpoint.directory, baseDir)
  const next = [checkpoint, ...existing.filter((item) => item.id !== checkpoint.id)]
  return saveCheckpoints(checkpoint.directory, next, baseDir)
}

export async function removeCheckpoint(
  directory: string,
  id: string,
  baseDir?: string,
): Promise<TimeMachineCheckpoint[]> {
  const existing = await listCheckpoints(directory, baseDir)
  const next = existing.filter((item) => item.id !== id)
  return saveCheckpoints(directory, next, baseDir)
}

// ---------------------------------------------------------------------------
// 3. Arena de Modelos (3 solvers + 1 judge)
// ---------------------------------------------------------------------------

export interface ArenaCandidate {
  id: string
  modelId: string
  providerID: string
  label: string
  answer: string
  durationMs: number
  error?: string
}

export interface ArenaJudgeVerdict {
  winnerId: string
  ranking: string[]
  scores: Record<string, number>
  rationale: string
  raw: string
}

export interface ArenaRun {
  id: string
  directory: string
  prompt: string
  createdAt: string
  judgeModel: { id: string; providerID: string; label: string }
  candidates: ArenaCandidate[]
  verdict?: ArenaJudgeVerdict
}

export function buildJudgePrompt(problem: string, candidates: ArenaCandidate[]): string {
  const blocks = candidates.map((c, idx) => {
    const body = c.error ? `[ERRO]: ${c.error}` : c.answer.trim().slice(0, 6000)
    return `### Candidato ${idx + 1} (id: "${c.id}", modelo: ${c.label})\n${body}`
  })
  return [
    "Você é o juiz técnico da Arena de Modelos do Kore.",
    "Avalie as soluções candidatas para o mesmo problema considerando: correção técnica, completude, clareza, edge cases e qualidade do código.",
    "Responda SOMENTE com um objeto JSON válido neste formato exato:",
    '{"winnerId":"<id>","ranking":["<id1>","<id2>","<id3>"],"scores":{"<id1>":95,"<id2>":82,"<id3>":70},"rationale":"Explicação objetiva em português (2-4 frases)."}',
    "",
    "## Problema original",
    problem.trim().slice(0, 4000),
    "",
    "## Soluções candidatas",
    ...blocks,
  ].join("\n")
}

export function parseJudgeVerdict(raw: string, candidateIds: string[]): ArenaJudgeVerdict {
  const text = raw.trim()
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const jsonCandidate = fenced ? fenced[1]!.trim() : text
  const firstBrace = jsonCandidate.indexOf("{")
  const lastBrace = jsonCandidate.lastIndexOf("}")
  const validSet = new Set(candidateIds)

  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      const parsed = JSON.parse(jsonCandidate.slice(firstBrace, lastBrace + 1)) as Partial<ArenaJudgeVerdict>
      const scores: Record<string, number> = {}
      if (parsed.scores && typeof parsed.scores === "object") {
        for (const id of candidateIds) {
          const val = Number((parsed.scores as Record<string, unknown>)[id])
          if (Number.isFinite(val)) scores[id] = Math.max(0, Math.min(100, Math.round(val)))
        }
      }
      const rawRanking = Array.isArray(parsed.ranking)
        ? parsed.ranking.filter((id): id is string => typeof id === "string" && validSet.has(id))
        : []
      for (const id of candidateIds) {
        if (!rawRanking.includes(id)) rawRanking.push(id)
      }
      const winnerId =
        typeof parsed.winnerId === "string" && validSet.has(parsed.winnerId)
          ? parsed.winnerId
          : rawRanking[0] || candidateIds[0] || ""
      const rationale =
        typeof parsed.rationale === "string" && parsed.rationale.trim()
          ? parsed.rationale.trim()
          : "Avaliação concluída pelo modelo juiz."
      return { winnerId, ranking: rawRanking, scores, rationale, raw: text }
    } catch {
      // Fall through to heuristic parsing
    }
  }

  const matched = candidateIds.find((id) => text.includes(id)) ?? candidateIds[0] ?? ""
  return {
    winnerId: matched,
    ranking: [matched, ...candidateIds.filter((id) => id !== matched)],
    scores: Object.fromEntries(candidateIds.map((id, i) => [id, id === matched ? 90 : Math.max(50, 80 - i * 10)])),
    rationale: text.slice(0, 600) || "Veredito extraído da resposta do modelo juiz.",
    raw: text,
  }
}

export async function listArenaRuns(directory: string, baseDir?: string): Promise<ArenaRun[]> {
  const file = join(devRoot(baseDir), "arena", `${projectHash(directory)}.json`)
  const runs = await readJsonSafe<ArenaRun[]>(file, [])
  return Array.isArray(runs) ? runs : []
}

export async function saveArenaRun(run: ArenaRun, baseDir?: string): Promise<ArenaRun[]> {
  const file = join(devRoot(baseDir), "arena", `${projectHash(run.directory)}.json`)
  const existing = await listArenaRuns(run.directory, baseDir)
  const next = [run, ...existing.filter((r) => r.id !== run.id)].slice(0, 30)
  await atomicWriteJson(file, next)
  return next
}

// ---------------------------------------------------------------------------
// 4. Autofix (Terminal Error Analyzer)
// ---------------------------------------------------------------------------

export interface TerminalDiagnostic {
  id: string
  category:
    | "typescript"
    | "javascript"
    | "python"
    | "rust"
    | "go"
    | "native"
    | "dependency"
    | "port"
    | "test"
    | "unknown"
  summary: string
  file?: string
  line?: number
  column?: number
  code?: string
  suggestedCommand?: string
  confidence: "high" | "medium" | "low"
  excerpt: string
  detectedAt: string
}

export function analyzeTerminalError(output: string): TerminalDiagnostic | null {
  const raw = output.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, "").trim()
  if (!raw) return null
  const lines = raw.split(/\r?\n/)
  const excerpt = lines.slice(-24).join("\n").slice(0, 2400)
  const now = new Date().toISOString()

  // TypeScript: src/foo.ts(12,5): error TS2322: ... or src/foo.ts:12:5 - error TS2322: ...
  const tsMatch = raw.match(/([^\s:(]+\.tsx?)(?:\((\d+),(\d+)\)|:(\d+):(\d+))[:\s-]+error\s+(TS\d+):\s*(.+)/i)
  if (tsMatch) {
    return {
      id: randomUUID(),
      category: "typescript",
      file: tsMatch[1],
      line: Number(tsMatch[2] || tsMatch[4]),
      column: Number(tsMatch[3] || tsMatch[5]),
      code: tsMatch[6],
      summary: `${tsMatch[6]}: ${tsMatch[7]!.trim()}`,
      confidence: "high",
      excerpt,
      detectedAt: now,
    }
  }

  // Missing Node/Bun module
  const modMatch = raw.match(/Cannot find (?:module|package)\s+['"]([^'"]+)['"]/i)
  if (modMatch) {
    const pkg = modMatch[1]!
    const isLocal = pkg.startsWith(".") || pkg.startsWith("/")
    return {
      id: randomUUID(),
      category: "dependency",
      summary: `Módulo não encontrado: ${pkg}`,
      suggestedCommand: isLocal ? undefined : `bun add ${pkg}`,
      confidence: "high",
      excerpt,
      detectedAt: now,
    }
  }

  // Python ModuleNotFoundError / Traceback
  const pyMod = raw.match(/ModuleNotFoundError:\s+No module named ['"]([^'"]+)['"]/)
  if (pyMod) {
    return {
      id: randomUUID(),
      category: "dependency",
      summary: `Pacote Python ausente: ${pyMod[1]}`,
      suggestedCommand: `pip install ${pyMod[1]}`,
      confidence: "high",
      excerpt,
      detectedAt: now,
    }
  }
  const pyTrace = raw.match(/File "([^"]+)", line (\d+)[\s\S]*?\n([A-Za-z_]\w*Error:\s*.+)/)
  if (pyTrace) {
    return {
      id: randomUUID(),
      category: "python",
      file: pyTrace[1],
      line: Number(pyTrace[2]),
      summary: pyTrace[3]!.trim(),
      confidence: "high",
      excerpt,
      detectedAt: now,
    }
  }

  // Port in use
  const portMatch = raw.match(/EADDRINUSE[^0-9]*(\d{2,5})?/i)
  if (portMatch) {
    return {
      id: randomUUID(),
      category: "port",
      summary: portMatch[1] ? `Porta ${portMatch[1]} já está em uso.` : "Porta já está em uso (EADDRINUSE).",
      confidence: "high",
      excerpt,
      detectedAt: now,
    }
  }

  // Rust compiler error
  const rustMatch = raw.match(/error\[(E\d+)\]:\s*(.+)\r?\n\s*-->\s*([^:\r\n]+):(\d+):(\d+)/)
  if (rustMatch) {
    return {
      id: randomUUID(),
      category: "rust",
      code: rustMatch[1],
      summary: `${rustMatch[1]}: ${rustMatch[2]!.trim()}`,
      file: rustMatch[3],
      line: Number(rustMatch[4]),
      column: Number(rustMatch[5]),
      confidence: "high",
      excerpt,
      detectedAt: now,
    }
  }

  // JS/Bun runtime error with stack frame
  const jsErr = raw.match(/\b((?:Type|Reference|Syntax|Range)Error:\s*.+)/)
  if (jsErr) {
    const loc = raw.match(/at\s+(?:[^\s]+\s+\()?([^\s():]+\.(?:[jt]sx?|mjs|cjs)):(\d+):(\d+)\)?/)
    return {
      id: randomUUID(),
      category: "javascript",
      summary: jsErr[1]!.trim(),
      file: loc?.[1],
      line: loc ? Number(loc[2]) : undefined,
      column: loc ? Number(loc[3]) : undefined,
      confidence: loc ? "high" : "medium",
      excerpt,
      detectedAt: now,
    }
  }

  // Generic failing test or error line
  const errLine = lines.find((l) => /\b(error|failed|fail|exception|panic)\b/i.test(l))
  if (errLine) {
    return {
      id: randomUUID(),
      category: /\b(fail|assert|expect)\b/i.test(errLine) ? "test" : "unknown",
      summary: errLine.trim().slice(0, 220),
      confidence: "low",
      excerpt,
      detectedAt: now,
    }
  }

  return null
}

export function buildAutofixPrompt(diag: TerminalDiagnostic, command: string, exitCode?: number): string {
  const lines = [
    "[Kore Autofix · Correção automática de erro no terminal]",
    `Comando executado: \`${command}\`${exitCode !== undefined ? ` (exit code ${exitCode})` : ""}`,
    `Categoria: ${diag.category}`,
    `Causa identificada: ${diag.summary}`,
  ]
  if (diag.file) {
    lines.push(`Local: ${diag.file}${diag.line ? `:${diag.line}` : ""}${diag.column ? `:${diag.column}` : ""}`)
  }
  if (diag.suggestedCommand) {
    lines.push(`Comando sugerido: \`${diag.suggestedCommand}\``)
  }
  lines.push("", "Saída do terminal:", "```", diag.excerpt, "```", "")
  lines.push("Identifique a causa raiz no código, aplique a correção mínima necessária e valide rodando o comando novamente.")
  return lines.join("\n")
}

// ---------------------------------------------------------------------------
// 5. Project DNA
// ---------------------------------------------------------------------------

export interface ProjectDecision {
  id: string
  title: string
  rationale: string
  date: string
}

export interface ProjectDNA {
  directory: string
  name: string
  updatedAt: string
  architecture: {
    languages: string[]
    frameworks: string[]
    packageManager: string
    entrypoints: string[]
    structure: string[]
  }
  conventions: string[]
  decisions: ProjectDecision[]
  dependencies: Array<{ name: string; version: string; kind: "runtime" | "dev" }>
  scripts: Record<string, string>
  notes: string
}

function dnaFile(directory: string, baseDir?: string): string {
  return join(devRoot(baseDir), "dna", `${projectHash(directory)}.json`)
}

export async function loadProjectDNA(directory: string, baseDir?: string): Promise<ProjectDNA | null> {
  return readJsonSafe<ProjectDNA | null>(dnaFile(directory, baseDir), null)
}

export async function saveProjectDNA(dna: ProjectDNA, baseDir?: string): Promise<ProjectDNA> {
  const next: ProjectDNA = { ...dna, updatedAt: new Date().toISOString() }
  await atomicWriteJson(dnaFile(dna.directory, baseDir), next)
  return next
}

export async function detectProjectDNA(directory: string, baseDir?: string): Promise<ProjectDNA> {
  const dir = resolve(directory || ".")
  const existing = await loadProjectDNA(dir, baseDir)
  const languages = new Set<string>(existing?.architecture.languages ?? [])
  const frameworks = new Set<string>(existing?.architecture.frameworks ?? [])
  const entrypoints = new Set<string>(existing?.architecture.entrypoints ?? [])
  const deps: Array<{ name: string; version: string; kind: "runtime" | "dev" }> = []
  const scripts: Record<string, string> = {}
  let packageManager = existing?.architecture.packageManager ?? "unknown"
  let structure: string[] = []

  try {
    const entries = await readdir(dir, { withFileTypes: true })
    structure = entries
      .filter((e) => !e.name.startsWith(".") && e.name !== "node_modules" && e.name !== "__pycache__" && e.name !== "dist")
      .slice(0, 24)
      .map((e) => (e.isDirectory() ? `${e.name}/` : e.name))

    const names = new Set(entries.map((e) => e.name))
    if (names.has("bun.lock") || names.has("bun.lockb")) packageManager = "bun"
    else if (names.has("pnpm-lock.yaml")) packageManager = "pnpm"
    else if (names.has("yarn.lock")) packageManager = "yarn"
    else if (names.has("package-lock.json")) packageManager = "npm"
    else if (names.has("pyproject.toml") || names.has("requirements.txt")) packageManager = "pip/python"
    else if (names.has("Cargo.toml")) packageManager = "cargo"
    else if (names.has("go.mod")) packageManager = "go"

    if (names.has("tsconfig.json")) languages.add("TypeScript")
    if (names.has("Cargo.toml")) languages.add("Rust")
    if (names.has("go.mod")) languages.add("Go")
    if (names.has("CMakeLists.txt")) languages.add("C/C++")
    if (names.has("pyproject.toml") || names.has("requirements.txt")) languages.add("Python")
  } catch {
    // Directory unreadable
  }

  // Parse package.json
  const pkgPath = join(dir, "package.json")
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(await readFile(pkgPath, "utf8")) as Record<string, any>
      languages.add(existsSync(join(dir, "tsconfig.json")) ? "TypeScript" : "JavaScript")
      if (typeof pkg.main === "string") entrypoints.add(pkg.main)
      if (typeof pkg.module === "string") entrypoints.add(pkg.module)
      if (pkg.scripts && typeof pkg.scripts === "object") {
        for (const [k, v] of Object.entries(pkg.scripts)) {
          if (typeof v === "string") scripts[k] = v
        }
      }
      const addDeps = (obj: unknown, kind: "runtime" | "dev") => {
        if (!obj || typeof obj !== "object") return
        for (const [name, ver] of Object.entries(obj as Record<string, unknown>)) {
          if (typeof ver === "string") deps.push({ name, version: ver, kind })
        }
      }
      addDeps(pkg.dependencies, "runtime")
      addDeps(pkg.devDependencies, "dev")

      const allNames = new Set(deps.map((d) => d.name.toLowerCase()))
      if (allNames.has("solid-js")) frameworks.add("SolidJS")
      if (allNames.has("react")) frameworks.add("React")
      if (allNames.has("next")) frameworks.add("Next.js")
      if (allNames.has("vue")) frameworks.add("Vue")
      if (allNames.has("svelte")) frameworks.add("Svelte")
      if (allNames.has("electron")) frameworks.add("Electron")
      if (allNames.has("vite")) frameworks.add("Vite")
      if (allNames.has("tailwindcss")) frameworks.add("Tailwind CSS")
      if (allNames.has("express")) frameworks.add("Express")
      if (allNames.has("fastify")) frameworks.add("Fastify")
      if (allNames.has("hono")) frameworks.add("Hono")
    } catch {
      // Ignore malformed package.json
    }
  }

  // Parse requirements.txt
  const reqPath = join(dir, "requirements.txt")
  if (existsSync(reqPath)) {
    try {
      const raw = await readFile(reqPath, "utf8")
      languages.add("Python")
      for (const line of raw.split(/\r?\n/)) {
        const clean = line.split("#")[0]!.trim()
        if (!clean || clean.startsWith("-")) continue
        const m = clean.match(/^([A-Za-z0-9_.-]+)\s*([=<>!~].*)?$/)
        if (m) deps.push({ name: m[1]!, version: (m[2] || "*").trim(), kind: "runtime" })
      }
    } catch {
      // Ignore
    }
  }

  const dna: ProjectDNA = {
    directory: dir,
    name: existing?.name || basename(dir) || "Projeto",
    updatedAt: new Date().toISOString(),
    architecture: {
      languages: [...languages],
      frameworks: [...frameworks],
      packageManager,
      entrypoints: [...entrypoints].slice(0, 12),
      structure,
    },
    conventions: existing?.conventions ?? [],
    decisions: existing?.decisions ?? [],
    dependencies: deps.length > 0 ? deps.slice(0, 60) : existing?.dependencies ?? [],
    scripts: Object.keys(scripts).length > 0 ? scripts : existing?.scripts ?? {},
    notes: existing?.notes ?? "",
  }
  return saveProjectDNA(dna, baseDir)
}

export function formatProjectDNAContext(dna: ProjectDNA): string {
  const lines = [
    `<project_dna project="${dna.name}">`,
    `Diretório: ${dna.directory}`,
    `Stack: ${[...dna.architecture.languages, ...dna.architecture.frameworks].join(", ") || "Não detectada"} (PM: ${dna.architecture.packageManager})`,
  ]
  if (dna.architecture.structure.length > 0) {
    lines.push(`Estrutura raiz: ${dna.architecture.structure.slice(0, 14).join(", ")}`)
  }
  if (dna.conventions.length > 0) {
    lines.push("Convenções:", ...dna.conventions.map((c) => `- ${c}`))
  }
  if (dna.decisions.length > 0) {
    lines.push("Decisões arquiteturais:", ...dna.decisions.map((d) => `- ${d.title}: ${d.rationale}`))
  }
  if (dna.dependencies.length > 0) {
    const topDeps = dna.dependencies
      .slice(0, 20)
      .map((d) => `${d.name}@${d.version}`)
      .join(", ")
    lines.push(`Dependências principais: ${topDeps}`)
  }
  if (dna.notes.trim()) {
    lines.push(`Notas: ${dna.notes.trim()}`)
  }
  lines.push("</project_dna>")
  return lines.join("\n")
}

// ---------------------------------------------------------------------------
// 6. Modo Madrugada (Overnight Queue + Report)
// ---------------------------------------------------------------------------

export type OvernightStatus = "queued" | "running" | "ready" | "approved" | "rejected" | "failed"

export interface OvernightTask {
  id: string
  title: string
  prompt: string
  testCommand?: string
  status: OvernightStatus
  createdAt: string
  startedAt?: string
  finishedAt?: string
  branch?: string
  checkpointId?: string
  diffStat?: string
  diff?: string
  testOutput?: string
  testPassed?: boolean
  summary?: string
  error?: string
}

export interface OvernightQueue {
  directory: string
  updatedAt: string
  running: boolean
  tasks: OvernightTask[]
}

function overnightFile(directory: string, baseDir?: string): string {
  return join(devRoot(baseDir), "overnight", `${projectHash(directory)}.json`)
}

export async function loadOvernightQueue(directory: string, baseDir?: string): Promise<OvernightQueue> {
  const dir = resolve(directory || ".")
  const fallback: OvernightQueue = { directory: dir, updatedAt: new Date().toISOString(), running: false, tasks: [] }
  const data = await readJsonSafe<OvernightQueue>(overnightFile(dir, baseDir), fallback)
  return {
    directory: dir,
    updatedAt: data.updatedAt || fallback.updatedAt,
    running: Boolean(data.running),
    tasks: Array.isArray(data.tasks) ? data.tasks : [],
  }
}

export async function saveOvernightQueue(queue: OvernightQueue, baseDir?: string): Promise<OvernightQueue> {
  const next: OvernightQueue = { ...queue, updatedAt: new Date().toISOString() }
  await atomicWriteJson(overnightFile(queue.directory, baseDir), next)
  return next
}

export function formatOvernightReport(queue: OvernightQueue): string {
  const done = queue.tasks.filter((t) => t.status === "ready" || t.status === "approved").length
  const failed = queue.tasks.filter((t) => t.status === "failed").length
  const pending = queue.tasks.filter((t) => t.status === "queued" || t.status === "running").length
  const lines = [
    `# Relatório do Modo Madrugada — ${basename(queue.directory)}`,
    `Atualizado em: ${queue.updatedAt}`,
    `Resumo: ${done} prontas/aprovadas · ${failed} com falha · ${pending} pendentes`,
    "",
  ]
  for (const task of queue.tasks) {
    lines.push(`## [${task.status.toUpperCase()}] ${task.title}`)
    if (task.branch) lines.push(`- Branch/versão: \`${task.branch}\``)
    if (task.testCommand) {
      lines.push(`- Testes (\`${task.testCommand}\`): ${task.testPassed === true ? "PASSOU" : task.testPassed === false ? "FALHOU" : "não executado"}`)
    }
    if (task.diffStat) lines.push(`- Alterações: ${task.diffStat}`)
    if (task.summary) lines.push(`- Resumo: ${task.summary}`)
    if (task.error) lines.push(`- Erro: ${task.error}`)
    lines.push("")
  }
  return lines.join("\n").trim()
}

// ---------------------------------------------------------------------------
// 7. Gravador de Bugs
// ---------------------------------------------------------------------------

export interface BugStep {
  at: string
  action: string
  target?: string
  detail?: string
}

export interface BugLogEntry {
  at: string
  level: "log" | "warn" | "error" | "network" | "terminal"
  message: string
}

export interface BugScreenshot {
  at: string
  label: string
  dataUrl: string
}

export interface BugRecording {
  id: string
  directory: string
  title: string
  url?: string
  startedAt: string
  endedAt?: string
  steps: BugStep[]
  logs: BugLogEntry[]
  screenshots: BugScreenshot[]
  notes?: string
}

function bugsFile(directory: string, baseDir?: string): string {
  return join(devRoot(baseDir), "bugs", `${projectHash(directory)}.json`)
}

export async function listBugRecordings(directory: string, baseDir?: string): Promise<BugRecording[]> {
  const items = await readJsonSafe<BugRecording[]>(bugsFile(directory, baseDir), [])
  return Array.isArray(items) ? items : []
}

export async function saveBugRecording(recording: BugRecording, baseDir?: string): Promise<BugRecording[]> {
  const existing = await listBugRecordings(recording.directory, baseDir)
  const next = [recording, ...existing.filter((r) => r.id !== recording.id)].slice(0, 25)
  await atomicWriteJson(bugsFile(recording.directory, baseDir), next)
  return next
}

export function buildBugReportPrompt(recording: BugRecording): string {
  const lines = [
    "[Kore Gravador de Bugs · Pacote de reprodução]",
    `Título: ${recording.title || "Bug gravado"}`,
    `Projeto: ${recording.directory}`,
  ]
  if (recording.url) lines.push(`URL: ${recording.url}`)
  lines.push(`Período: ${recording.startedAt}${recording.endedAt ? ` → ${recording.endedAt}` : ""}`)
  if (recording.notes?.trim()) lines.push(`Observações: ${recording.notes.trim()}`)

  if (recording.steps.length > 0) {
    lines.push("", "## Passos reproduzidos")
    recording.steps.forEach((step, idx) => {
      const target = step.target ? ` em \`${step.target}\`` : ""
      const detail = step.detail ? ` — ${step.detail}` : ""
      lines.push(`${idx + 1}. [${step.at}] ${step.action}${target}${detail}`)
    })
  }

  if (recording.logs.length > 0) {
    lines.push("", "## Logs relevantes", "```")
    for (const entry of recording.logs.slice(-40)) {
      lines.push(`[${entry.level.toUpperCase()}] ${entry.at} ${entry.message}`)
    }
    lines.push("```")
  }

  if (recording.screenshots.length > 0) {
    lines.push(
      "",
      `## Evidências visuais (${recording.screenshots.length} captura(s) anexada(s))`,
      ...recording.screenshots.map((s, idx) => `- Print ${idx + 1}: ${s.label} (${s.at})`),
    )
  }

  lines.push("", "Analise os passos, logs e imagens anexadas para localizar a causa raiz e propor a correção.")
  return lines.join("\n")
}
