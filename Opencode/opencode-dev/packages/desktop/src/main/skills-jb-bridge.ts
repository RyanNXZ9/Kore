// Native IPC bridge for Kore Skills (415 offline skills from Eng_source marketplace)
// and Default Auto JB (global chat instructions in ~/.config/opencode/AGENTS.md).
import { execFile } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { homedir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { promisify } from "node:util"
import { app, ipcMain } from "electron"

const execFileAsync = promisify(execFile)

const JB_BEGIN = "<!-- Kore:jb:start -->"
const JB_END = "<!-- Kore:jb:end -->"
const JB_BLOCK_RE = /\n*<!-- Kore:jb:start -->\r?\n([\s\S]*?)\r?\n<!-- Kore:jb:end -->\r?\n?/
const SAFE_SKILL_NAME = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,96}$/

export interface KoreSkillEntry {
  id: string
  name: string
  description: string
  repo: string
  category: string
  installed: boolean
  installedPath: string
  bundled: boolean
}

export interface KoreJbStatus {
  enabled: boolean
  text: string
  path: string
  hasDefault: boolean
}

function koreDataDir(): string {
  return join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "Kore")
}

function opencodeConfigDir(): string {
  return join(homedir(), ".config", "opencode")
}

function globalAgentsMdPath(): string {
  return join(opencodeConfigDir(), "AGENTS.md")
}

function jbStateFile(): string {
  return join(koreDataDir(), "jb_state.json")
}

function atomicWrite(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.kore.tmp`
  writeFileSync(tmp, content, "utf8")
  renameSync(tmp, path)
}

function resolveResourceFile(...segments: string[]): string | null {
  const candidates = [
    join(process.resourcesPath || "", ...segments),
    resolve(app.getAppPath(), "..", ...segments),
    resolve(app.getAppPath(), "resources", ...segments),
    resolve(process.cwd(), "resources", ...segments),
    resolve(process.cwd(), "packages", "desktop", "resources", ...segments),
  ]
  for (const c of candidates) {
    if (c && existsSync(c)) return c
  }
  return null
}

function readDefaultJbText(): string {
  const file = resolveResourceFile("kore", "default-jb.md")
  if (!file) return ""
  try {
    return readFileSync(file, "utf8").trim()
  } catch {
    return ""
  }
}

function readJbStateFile(): { initialized?: boolean; enabled?: boolean; draft?: string } {
  try {
    const f = jbStateFile()
    if (!existsSync(f)) return {}
    const parsed = JSON.parse(readFileSync(f, "utf8")) as Record<string, unknown>
    return {
      initialized: Boolean(parsed.initialized),
      enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : undefined,
      draft: typeof parsed.draft === "string" ? parsed.draft : undefined,
    }
  } catch {
    return {}
  }
}

function writeJbStateFile(state: { initialized: boolean; enabled: boolean; draft: string }): void {
  atomicWrite(jbStateFile(), JSON.stringify(state, null, 2))
}

function applyJbToAgentsMd(enabled: boolean, text: string): void {
  const target = globalAgentsMdPath()
  const existing = existsSync(target) ? readFileSync(target, "utf8") : ""
  const stripped = existing.replace(JB_BLOCK_RE, "\n").trimEnd()
  const cleanText = text.trim()

  if (!enabled || !cleanText) {
    if (existing !== stripped) {
      atomicWrite(target, stripped ? `${stripped}\n` : "")
    }
    return
  }

  const block = `${JB_BEGIN}\n${cleanText}\n${JB_END}\n`
  const next = stripped ? `${stripped}\n\n${block}` : block
  if (next !== existing) {
    atomicWrite(target, next)
  }
}

function ensureDefaultJbOnFirstRun(): void {
  const st = readJbStateFile()
  if (st.initialized) return
  const def = readDefaultJbText()
  if (!def) return
  try {
    applyJbToAgentsMd(true, def)
    writeJbStateFile({ initialized: true, enabled: true, draft: def })
  } catch {
    // Non-fatal on startup
  }
}

function getJbStatus(): KoreJbStatus {
  const target = globalAgentsMdPath()
  const def = readDefaultJbText()
  const st = readJbStateFile()
  const existing = existsSync(target) ? readFileSync(target, "utf8") : ""
  const match = JB_BLOCK_RE.exec(existing)
  return {
    enabled: Boolean(match),
    text: match ? match[1]!.trim() : st.draft || def,
    path: target,
    hasDefault: Boolean(def),
  }
}

function skillSearchDirs(): string[] {
  const home = homedir()
  return [
    join(opencodeConfigDir(), "skills"),
    join(home, ".agents", "skills"),
    join(home, ".opencode", "skills"),
  ]
}

function findInstalledSkillPath(name: string): string {
  for (const base of skillSearchDirs()) {
    const dir = join(base, name)
    if (existsSync(join(dir, "SKILL.md"))) return dir
  }
  return ""
}

function listSkills(): { ok: boolean; skills: KoreSkillEntry[]; targetDir: string; error?: string } {
  const targetDir = join(opencodeConfigDir(), "skills")
  const catalogFile = resolveResourceFile("marketplace", "catalog.json")
  const byName = new Map<string, KoreSkillEntry>()

  if (catalogFile) {
    try {
      const raw = JSON.parse(readFileSync(catalogFile, "utf8")) as {
        entries?: Array<{
          id?: string
          kind?: string
          name?: string
          description?: string
          repo?: string
          category?: string
        }>
      }
      for (const e of raw.entries ?? []) {
        if (e.kind !== "skill" || !e.name) continue
        const installedPath = findInstalledSkillPath(e.name)
        byName.set(e.name, {
          id: e.id || `skill:${e.name}`,
          name: e.name,
          description: e.description || "",
          repo: e.repo || "",
          category: e.category || "Skill",
          installed: Boolean(installedPath),
          installedPath,
          bundled: true,
        })
      }
    } catch {
      // Ignore malformed catalog
    }
  }

  // Also discover any user-installed skills not listed in catalog.json
  for (const base of skillSearchDirs()) {
    if (!existsSync(base)) continue
    try {
      for (const entry of readdirSync(base, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue
        const dir = join(base, entry.name)
        if (!existsSync(join(dir, "SKILL.md"))) continue
        if (!byName.has(entry.name)) {
          byName.set(entry.name, {
            id: `skill:${entry.name}`,
            name: entry.name,
            description: "Skill instalada localmente.",
            repo: "local",
            category: "Local",
            installed: true,
            installedPath: dir,
            bundled: false,
          })
        }
      }
    } catch {
      // Ignore unreadable dir
    }
  }

  const skills = Array.from(byName.values()).sort((a, b) => {
    if (a.installed !== b.installed) return a.installed ? -1 : 1
    return a.name.localeCompare(b.name)
  })
  return { ok: true, skills, targetDir }
}

async function installBundledSkill(name: string): Promise<{ ok: boolean; path?: string; error?: string }> {
  if (!SAFE_SKILL_NAME.test(name)) {
    return { ok: false, error: "Nome de skill inválido." }
  }
  const zipFile = resolveResourceFile("marketplace", "skills.zip")
  if (!zipFile) {
    return { ok: false, error: "Pacote skills.zip não encontrado nesta instalação." }
  }
  const targetBase = join(opencodeConfigDir(), "skills")
  const destDir = join(targetBase, name)
  mkdirSync(targetBase, { recursive: true })

  const psScript = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::OpenRead($args[0])
try {
  $prefix = $args[1] + '/'
  $dest = [System.IO.Path]::GetFullPath($args[2])
  $found = $false
  foreach ($entry in $zip.Entries) {
    if (-not $entry.FullName.StartsWith($prefix)) { continue }
    $rel = $entry.FullName.Substring($prefix.Length)
    if (-not $rel -or $rel.EndsWith('/')) { continue }
    if ($rel.Contains('..')) { throw 'Invalid zip entry path' }
    $outPath = [System.IO.Path]::GetFullPath((Join-Path $dest $rel))
    if (-not $outPath.StartsWith($dest + [System.IO.Path]::DirectorySeparatorChar)) { throw 'Zip slip blocked' }
    $parent = Split-Path -Parent $outPath
    if (-not (Test-Path $parent)) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }
    [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $outPath, $true)
    $found = $true
  }
  if (-not $found) { throw 'Skill não encontrada dentro de skills.zip.' }
} finally {
  $zip.Dispose()
}
`

  try {
    await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", psScript, zipFile, name, destDir],
      { timeout: 30_000, windowsHide: true },
    )
    if (!existsSync(join(destDir, "SKILL.md"))) {
      return { ok: false, error: "SKILL.md ausente após extração." }
    }
    return { ok: true, path: destDir }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

function uninstallSkill(name: string): { ok: boolean; error?: string } {
  if (!SAFE_SKILL_NAME.test(name)) {
    return { ok: false, error: "Nome de skill inválido." }
  }
  let removed = false
  for (const base of skillSearchDirs()) {
    const dir = join(base, name)
    if (existsSync(join(dir, "SKILL.md"))) {
      rmSync(dir, { recursive: true, force: true })
      removed = true
    }
  }
  return removed ? { ok: true } : { ok: false, error: "Skill não encontrada para remoção." }
}

export function registerSkillsJbBridgeHandlers(): void {
  ensureDefaultJbOnFirstRun()

  ipcMain.handle("kore:jb-status", async () => getJbStatus())

  ipcMain.handle("kore:jb-set", async (_evt, input: { enabled: boolean; text?: string }) => {
    const current = getJbStatus()
    const nextText = typeof input?.text === "string" ? input.text : current.text
    const enabled = Boolean(input?.enabled)
    applyJbToAgentsMd(enabled, nextText)
    writeJbStateFile({ initialized: true, enabled, draft: nextText })
    return getJbStatus()
  })

  ipcMain.handle("kore:jb-reset", async () => {
    const def = readDefaultJbText()
    applyJbToAgentsMd(Boolean(def), def)
    writeJbStateFile({ initialized: true, enabled: Boolean(def), draft: def })
    return getJbStatus()
  })

  ipcMain.handle("kore:skills-list", async () => listSkills())
  ipcMain.handle("kore:skills-install", async (_evt, name: string) => installBundledSkill(name))
  ipcMain.handle("kore:skills-uninstall", async (_evt, name: string) => uninstallSkill(name))
}
