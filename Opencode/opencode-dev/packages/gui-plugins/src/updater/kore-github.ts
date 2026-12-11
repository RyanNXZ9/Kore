// Kore GitHub latest.json auto-updater platform.
// Checks latest.json from RyanNXZ9's GitHub repository, downloads and optionally verifies SHA-256,
// then applies either an installer (.exe) or a portable archive (.zip) with automatic restart.
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, dirname, extname, join } from "node:path"
import { app } from "electron"
import { Effect } from "effect"
import type { DesktopPlatform } from "./platform"
import type { UpdateTarget } from "./machine"

export const KORE_UPDATE_MANIFEST_URLS: readonly string[] = [
  "https://raw.githubusercontent.com/RyanNXZ9/kore/main/latest.json",
  "https://github.com/RyanNXZ9/kore/releases/latest/download/latest.json",
]

interface KoreLatestManifest {
  version: string
  url: string
  sha256?: string
  notes?: string
}

function parseSemver(raw: string): [number, number, number] {
  const clean = String(raw || "")
    .trim()
    .replace(/^v/i, "")
    .split("-")[0]
  const parts = clean.split(".").map((p) => Number.parseInt(p, 10))
  return [
    Number.isFinite(parts[0]) ? parts[0]! : 0,
    Number.isFinite(parts[1]) ? parts[1]! : 0,
    Number.isFinite(parts[2]) ? parts[2]! : 0,
  ]
}

export function isNewerVersion(remote: string, current: string): boolean {
  const r = parseSemver(remote)
  const c = parseSemver(current)
  if (r[0] !== c[0]) return r[0] > c[0]
  if (r[1] !== c[1]) return r[1] > c[1]
  return r[2] > c[2]
}

async function fetchManifest(): Promise<KoreLatestManifest | null> {
  const override = process.env.KORE_UPDATE_URL?.trim()
  const urls = override ? [override] : KORE_UPDATE_MANIFEST_URLS

  for (const base of urls) {
    try {
      const sep = base.includes("?") ? "&" : "?"
      const res = await fetch(`${base}${sep}t=${Date.now()}`, {
        headers: { "User-Agent": `Kore/${app.getVersion()}` },
        signal: AbortSignal.timeout(12_000),
      })
      if (!res.ok) continue
      const raw = (await res.json()) as Partial<KoreLatestManifest>
      if (
        typeof raw.version === "string" &&
        raw.version.trim() &&
        typeof raw.url === "string" &&
        raw.url.startsWith("https://")
      ) {
        return {
          version: raw.version.trim(),
          url: raw.url.trim(),
          sha256: typeof raw.sha256 === "string" ? raw.sha256.trim().toLowerCase() : undefined,
          notes: typeof raw.notes === "string" ? raw.notes.trim() : undefined,
        }
      }
    } catch {
      // Try next manifest URL
    }
  }
  return null
}

async function downloadAndVerify(manifest: KoreLatestManifest): Promise<string> {
  const safeVer = manifest.version.replace(/[^a-zA-Z0-9._-]/g, "_")
  const dir = join(tmpdir(), "kore-update", safeVer)
  mkdirSync(dir, { recursive: true })

  const parsed = new URL(manifest.url)
  const rawName = basename(parsed.pathname) || `kore-update-${safeVer}.exe`
  const dest = join(dir, rawName.replace(/[^a-zA-Z0-9._-]/g, "_"))
  const tmp = `${dest}.tmp`

  const res = await fetch(manifest.url, {
    headers: { "User-Agent": `Kore/${app.getVersion()}` },
    signal: AbortSignal.timeout(10 * 60_000),
  })
  if (!res.ok || !res.body) {
    throw new Error(`Falha ao baixar atualização (HTTP ${res.status})`)
  }

  const hash = createHash("sha256")
  const out = createWriteStream(tmp)
  const reader = res.body.getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (value) {
        hash.update(value)
        if (!out.write(value)) {
          await new Promise<void>((resolve) => out.once("drain", resolve))
        }
      }
    }
    await new Promise<void>((resolve, reject) => {
      out.once("error", reject)
      out.end(() => resolve())
    })
  } catch (err) {
    out.destroy()
    rmSync(tmp, { force: true })
    throw err
  }

  if (manifest.sha256) {
    const actual = hash.digest("hex").toLowerCase()
    if (actual !== manifest.sha256) {
      rmSync(tmp, { force: true })
      throw new Error(`SHA-256 inválido na atualização (esperado ${manifest.sha256.slice(0, 12)}, obtido ${actual.slice(0, 12)})`)
    }
  }

  if (existsSync(dest)) rmSync(dest, { force: true })
  renameSync(tmp, dest)
  return dest
}

function launchInstallerAndExit(stagedPath: string): void {
  const ext = extname(stagedPath).toLowerCase()
  // Defesa em profundidade: um instalador Windows nunca deve ser spawnado no Linux.
  if (process.platform !== "win32" && ext === ".exe") return
  const currentExe = process.execPath
  const installDir = dirname(currentExe)

  if (ext === ".zip" && process.platform === "win32") {
    const extractDir = join(dirname(stagedPath), "extracted")
    const scriptPath = join(dirname(stagedPath), "apply-kore-update.cmd")
    const bat = [
      "@echo off",
      "setlocal",
      `set "PID=${process.pid}"`,
      ":waitloop",
      'tasklist /FI "PID eq %PID%" 2>NUL | find /I "%PID%" >NUL',
      "if not errorlevel 1 (",
      "  timeout /t 1 /nobreak >NUL",
      "  goto waitloop",
      ")",
      `if exist "${extractDir}" rmdir /S /Q "${extractDir}"`,
      `powershell -NoProfile -ExecutionPolicy Bypass -Command "Expand-Archive -LiteralPath '${stagedPath}' -DestinationPath '${extractDir}' -Force"`,
      `if errorlevel 1 exit /b 1`,
      `robocopy "${extractDir}" "${installDir}" /E /IS /IT /NFL /NDL /NJH /NJS /NC /NS`,
      `start "" "${currentExe}"`,
      `rmdir /S /Q "${extractDir}"`,
      'del "%~f0"',
    ].join("\r\n")
    writeFileSync(scriptPath, bat, "utf8")
    const child = spawn("cmd.exe", ["/c", scriptPath], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    })
    child.unref()
    app.quit()
    return
  }

  // Default: run downloaded installer (.exe) detached and close the running app
  const child = spawn(stagedPath, [], {
    detached: true,
    stdio: "ignore",
  })
  child.unref()
  app.quit()
}

export const make = Effect.fn("Updater.koreGithub")(function* (
  _channel: string,
  options: {
    readonly installOnQuit: boolean
    readonly onQuitPendingChanged?: () => void
  },
): Effect.fn.Return<DesktopPlatform> {
  let installOnQuit = options.installOnQuit
  let pendingManifest: KoreLatestManifest | null = null
  let stagedFile: string | null = null

  app.on("before-quit", () => {
    if (installOnQuit && stagedFile && existsSync(stagedFile)) {
      const target = stagedFile
      stagedFile = null
      try {
        launchInstallerAndExit(target)
      } catch {
        // Ignore quit-install failure
      }
    }
  })

  const checkForUpdate: Effect.Effect<UpdateTarget | undefined, unknown> = Effect.tryPromise({
    try: async () => {
      const manifest = await fetchManifest()
      if (!manifest) return undefined
      // O release oficial publica um instalador .exe; nunca tentar executá-lo em Linux/macOS.
      if (process.platform !== "win32" && /\.exe($|\?)/i.test(manifest.url)) {
        pendingManifest = null
        return undefined
      }
      if (!isNewerVersion(manifest.version, app.getVersion())) {
        pendingManifest = null
        return undefined
      }
      pendingManifest = manifest
      return { mode: "restart" as const, version: manifest.version }
    },
    catch: (error) => error,
  })

  const stageUpdate = () =>
    Effect.tryPromise({
      try: async () => {
        if (!pendingManifest) {
          pendingManifest = await fetchManifest()
        }
        if (!pendingManifest) throw new Error("Nenhuma atualização pendente.")
        stagedFile = await downloadAndVerify(pendingManifest)
        return stagedFile
      },
      catch: (error) => error,
    })

  const installAndRestart: Effect.Effect<void, unknown> = Effect.try({
    try: () => {
      if (!stagedFile || !existsSync(stagedFile)) {
        throw new Error("Arquivo de atualização não encontrado.")
      }
      const target = stagedFile
      stagedFile = null
      launchInstallerAndExit(target)
    },
    catch: (error) => error,
  })

  yield* Effect.logInfo("kore github updater configured", {
    urls: KORE_UPDATE_MANIFEST_URLS,
    currentVersion: app.getVersion(),
  })

  return {
    checkForUpdate,
    stageUpdate,
    installAndRestart,
    setInstallOnQuit: (enabled: boolean) => {
      installOnQuit = enabled
    },
    isPendingQuitInstall: () => false,
  }
})
