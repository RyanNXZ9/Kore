import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { RelayConfig } from "./config"
import type { LimitJob } from "./machine"
import type { Logger } from "./log"

export interface HandoffResult {
  ok: boolean
  message: string
}

const SCRIPT = `param(
  [Parameter(Mandatory=$true)][string]$Title,
  [Parameter(Mandatory=$true)][string]$TextFile,
  [int]$FocusMs = 450,
  [switch]$Submit
)
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class KoreRelayWin {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
}
"@
$target = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -match $Title } | Select-Object -First 1
if (-not $target) { Write-Output "ERR no-window"; exit 1 }
[KoreRelayWin]::ShowWindow($target.MainWindowHandle, 9) | Out-Null
[KoreRelayWin]::SetForegroundWindow($target.MainWindowHandle) | Out-Null
Start-Sleep -Milliseconds $FocusMs
if ([KoreRelayWin]::GetForegroundWindow() -ne $target.MainWindowHandle) { Write-Output "ERR not-focused"; exit 2 }
Set-Clipboard -Value (Get-Content -LiteralPath $TextFile -Raw)
Start-Sleep -Milliseconds 120
[System.Windows.Forms.SendKeys]::SendWait("^v")
Start-Sleep -Milliseconds 250
if ($Submit) { [System.Windows.Forms.SendKeys]::SendWait("{ENTER}") }
Write-Output "OK $($target.MainWindowTitle)"
`

const MAX_OUTPUT = 400

export function resolveHandoffText(config: RelayConfig, job: LimitJob, ip: string): string {
  const custom = job.prompt.trim()
  if (custom) return custom
  return config.handoffPrompt.replaceAll("{reason}", job.reason).replaceAll("{ip}", ip)
}

/** Runs the handoff. The browser-facing text is pasted through a temp file, never interpolated into PowerShell. */
export async function runHandoff(config: RelayConfig, job: LimitJob, ip: string, log: Logger): Promise<HandoffResult> {
  const text = resolveHandoffText(config, job, ip)

  if (config.handoff === "none") {
    log.info(`handoff disabled; text ready: ${text}`)
    return { ok: true, message: "handoff=disabled" }
  }

  if (config.dryRun) {
    log.info(`[dry-run] focaria a janela /"${config.windowTitle}/" e colaria: ${text.slice(0, 200)}`)
    return { ok: true, message: "dry-run" }
  }

  const directory = await mkdtemp(join(tmpdir(), "kore-relay-"))
  const script = join(directory, "handoff.ps1")
  const textFile = join(directory, "prompt.txt")

  try {
    await writeFile(script, SCRIPT, "utf8")
    await writeFile(textFile, text, "utf8")

    const args = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-Title", config.windowTitle, "-TextFile", textFile, "-FocusMs", String(config.focusMs)]
    if (config.submit) args.push("-Submit")

    const proc = Bun.spawn(["powershell", ...args], { stdout: "pipe", stderr: "pipe" })
    const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
    const message = (stdout.trim() || stderr.trim()).slice(0, MAX_OUTPUT)

    if (code !== 0 || !message.startsWith("OK")) {
      log.error(`handoff failed (exit ${code}): ${message}`)
      return { ok: false, message }
    }

    log.info(`handoff delivered to "${message.slice(3)}"`)
    return { ok: true, message }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}
