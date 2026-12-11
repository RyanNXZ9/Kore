// Native IPC bridge for Kore Skills (offline skills catalog).
import { execFile } from "node:child_process"
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import { promisify } from "node:util"
import { app, ipcMain } from "electron"

const execFileAsync = promisify(execFile)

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

function opencodeConfigDir(): string {
  return join(homedir(), ".config", "opencode")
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
  ipcMain.handle("kore:skills-list", async () => listSkills())
  ipcMain.handle("kore:skills-install", async (_evt, name: string) => installBundledSkill(name))
  ipcMain.handle("kore:skills-uninstall", async (_evt, name: string) => uninstallSkill(name))
}
