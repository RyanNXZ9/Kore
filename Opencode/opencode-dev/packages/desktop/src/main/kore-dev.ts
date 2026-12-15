import {flightCopies} from "./kore-studio"
import {flight} from "@opencode/util/kore-flight"
import { BrowserWindow, WebContentsView, ipcMain, type WebContents } from "electron"
import { execFile, spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { copyFile, mkdir, rm } from "node:fs/promises"
import { existsSync } from "node:fs"
import { join, resolve } from "node:path"
import { graphRoot } from "@opencode/util/kore-store"
import {
  addCheckpoint,
  analyzeTerminalError,
  buildAutofixPrompt,
  buildBugReportPrompt,
  buildJudgePrompt,
  detectProjectDNA,
  formatOvernightReport,
  formatPreviewEditPrompt,
  formatProjectDNAContext,
  listArenaRuns,
  listBugRecordings,
  listCheckpoints,
  loadOvernightQueue,
  loadProjectDNA,
  parseJudgeVerdict,
  removeCheckpoint,
  saveArenaRun,
  saveBugRecording,
  saveCheckpoints,
  saveOvernightQueue,
  saveProjectDNA,
  validatePreviewUrl,
  type ArenaCandidate,
  type ArenaRun,
  type BugRecording,
  type OvernightTask,
  type PreviewElement,
  type ProjectDNA,
  type TimeMachineCheckpoint,
} from "@opencode/util/kore-dev"

type Frame = { x: number; y: number; width: number; height: number }

interface ActivePreview {
  sender: WebContents
  view: WebContentsView
  url: string
  picking: boolean
  recording: boolean
  close: () => void
}

let activePreview: ActivePreview | undefined

function emit(sender: WebContents, payload: Record<string, unknown>) {
  if (!sender.isDestroyed()) {
    sender.send("kore:dev-event", payload)
  }
}

function runGit(cwd: string, args: string[], envExtra?: Record<string, string>): Promise<string> {
  return new Promise((done, fail) => {
    execFile(
      "git",
      args,
      {
        cwd,
        timeout: 45000,
        windowsHide: true,
        maxBuffer: 4 * 1024 * 1024,
        env: envExtra ? { ...process.env, ...envExtra } : process.env,
      },
      (err, stdout, stderr) => {
        if (err) fail(Error((stderr || err.message || "git error").trim().slice(0, 600)))
        else done(stdout.trim())
      },
    )
  })
}

function runShell(cwd: string, command: string, timeoutMs = 90000): Promise<{ exitCode: number; output: string }> {
  return new Promise((done) => {
    const isWin = process.platform === "win32"
    const shell = isWin ? "powershell.exe" : process.env.SHELL || "/bin/sh"
    const args = isWin ? ["-NoProfile", "-NonInteractive", "-Command", command] : ["-lc", command]
    const chunks: string[] = []
    let total = 0
    const MAX_OUT = 180_000

    const child = spawn(shell, args, {
      cwd,
      windowsHide: true,
      env: { ...process.env, FORCE_COLOR: "0" },
    })

    const push = (buf: Buffer | string) => {
      if (total >= MAX_OUT) return
      const text = typeof buf === "string" ? buf : buf.toString("utf8")
      const slice = text.slice(0, MAX_OUT - total)
      chunks.push(slice)
      total += slice.length
    }

    child.stdout?.on("data", push)
    child.stderr?.on("data", push)

    const timer = setTimeout(() => {
      try {
        child.kill("SIGTERM")
      } catch {
        // Ignore
      }
      push("\n[Kore] Tempo limite excedido.")
    }, timeoutMs)

    child.once("error", (err) => {
      clearTimeout(timer)
      done({ exitCode: 1, output: err.message })
    })

    child.once("close", (code) => {
      clearTimeout(timer)
      done({ exitCode: typeof code === "number" ? code : 1, output: chunks.join("") })
    })
  })
}

// ---------------------------------------------------------------------------
// 1. Kore Preview (Embedded WebContentsView + Element Picker + Recorder)
// ---------------------------------------------------------------------------

const PICKER_SCRIPT = `(() => {
  if (window.__korePickerActive) return true;
  window.__korePickerActive = true;
  const box = document.createElement('div');
  box.id = '__kore_picker_box';
  Object.assign(box.style, {
    position: 'fixed', pointerEvents: 'none', zIndex: '2147483646',
    border: '2px solid #60a5fa', background: 'rgba(96,165,250,0.14)',
    borderRadius: '4px', transition: 'all 40ms ease', display: 'none'
  });
  const tag = document.createElement('div');
  tag.id = '__kore_picker_tag';
  Object.assign(tag.style, {
    position: 'fixed', pointerEvents: 'none', zIndex: '2147483647',
    background: '#0f172a', color: '#e2e8f0', font: '600 11px/1.3 ui-monospace,monospace',
    padding: '3px 7px', borderRadius: '5px', border: '1px solid #60a5fa', display: 'none'
  });
  document.documentElement.appendChild(box);
  document.documentElement.appendChild(tag);

  function cssSelector(el) {
    if (!el || el.nodeType !== 1) return '';
    if (el.id) return '#' + CSS.escape(el.id);
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && parts.length < 5) {
      let part = cur.tagName.toLowerCase();
      if (cur.classList && cur.classList.length) {
        part += '.' + Array.from(cur.classList).slice(0, 2).map(c => CSS.escape(c)).join('.');
      }
      const parent = cur.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter(s => s.tagName === cur.tagName);
        if (siblings.length > 1) part += ':nth-of-type(' + (siblings.indexOf(cur) + 1) + ')';
      }
      parts.unshift(part);
      if (cur.id) break;
      cur = parent;
    }
    return parts.join(' > ');
  }

  function cleanup() {
    window.__korePickerActive = false;
    window.removeEventListener('mousemove', onMove, true);
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('keydown', onKey, true);
    box.remove();
    tag.remove();
  }
  window.__korePickerStop = cleanup;

  function onMove(e) {
    const el = document.elementFromPoint(e.clientX, e.clientY);
    if (!el || el === box || el === tag) return;
    const r = el.getBoundingClientRect();
    box.style.display = 'block';
    box.style.left = r.left + 'px';
    box.style.top = r.top + 'px';
    box.style.width = r.width + 'px';
    box.style.height = r.height + 'px';
    tag.style.display = 'block';
    tag.textContent = cssSelector(el);
    tag.style.left = Math.max(4, Math.min(window.innerWidth - 220, r.left)) + 'px';
    tag.style.top = Math.max(4, r.top - 24) + 'px';
  }

  function onClick(e) {
    e.preventDefault();
    e.stopPropagation();
    const el = document.elementFromPoint(e.clientX, e.clientY);
    if (!el) return;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const payload = {
      url: location.href,
      selector: cssSelector(el),
      tag: el.tagName,
      id: el.id || undefined,
      classes: el.classList ? Array.from(el.classList).slice(0, 8) : [],
      text: (el.innerText || el.textContent || '').trim().slice(0, 200),
      rect: { x: r.x, y: r.y, width: r.width, height: r.height },
      styles: {
        color: cs.color,
        backgroundColor: cs.backgroundColor,
        fontSize: cs.fontSize,
        padding: cs.padding,
        display: cs.display,
      },
      outerHtml: (el.outerHTML || '').slice(0, 700),
    };
    console.log('__KORE_PICK__' + JSON.stringify(payload));
    cleanup();
  }

  function onKey(e) {
    if (e.key === 'Escape') {
      cleanup();
      console.log('__KORE_PICK_CANCEL__');
    }
  }

  window.addEventListener('mousemove', onMove, true);
  window.addEventListener('click', onClick, true);
  window.addEventListener('keydown', onKey, true);
  return true;
})()`

const RECORDER_SCRIPT = `(() => {
  if (window.__koreBugRecActive) return true;
  window.__koreBugRecActive = true;
  function sel(el) {
    if (!el || el.nodeType !== 1) return '';
    if (el.id) return '#' + el.id;
    const cls = el.classList && el.classList.length ? '.' + Array.from(el.classList).slice(0, 2).join('.') : '';
    return el.tagName.toLowerCase() + cls;
  }
  const onClick = (e) => {
    const el = e.target;
    console.log('__KORE_BUG_STEP__' + JSON.stringify({
      at: new Date().toISOString().slice(11, 19),
      action: 'click',
      target: sel(el),
      detail: ((el && (el.innerText || el.getAttribute?.('aria-label') || el.value)) || '').toString().trim().slice(0, 120),
    }));
  };
  const onInput = (e) => {
    const el = e.target;
    const type = (el && el.type) || '';
    const detail = type === 'password' ? '(campo de senha)' : String(el?.value || '').slice(0, 80);
    console.log('__KORE_BUG_STEP__' + JSON.stringify({
      at: new Date().toISOString().slice(11, 19),
      action: 'input',
      target: sel(el),
      detail,
    }));
  };
  const onErr = (e) => {
    console.error('[window.error] ' + (e.message || 'Erro de runtime'));
  };
  const onRej = (e) => {
    console.error('[unhandledrejection] ' + String(e.reason || 'Promise rejeitada'));
  };
  window.addEventListener('click', onClick, true);
  window.addEventListener('change', onInput, true);
  window.addEventListener('error', onErr);
  window.addEventListener('unhandledrejection', onRej);
  window.__koreBugRecStop = () => {
    window.__koreBugRecActive = false;
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('change', onInput, true);
    window.removeEventListener('error', onErr);
    window.removeEventListener('unhandledrejection', onRej);
  };
  return true;
})()`

function layoutPreview(sender: WebContents, view: WebContentsView, frame?: Frame) {
  const win = BrowserWindow.fromWebContents(sender)
  if (!win || win.isDestroyed() || !frame) return
  if (![frame.x, frame.y, frame.width, frame.height].every(Number.isFinite)) return
  const z = sender.getZoomFactor()
  const bounds = win.getContentBounds()
  const x = Math.max(0, Math.ceil(frame.x * z))
  const y = Math.max(40, Math.ceil(frame.y * z))
  const width = Math.min(bounds.width - x, Math.floor(frame.width * z))
  const height = Math.min(bounds.height - y, Math.floor(frame.height * z))
  view.setVisible(width > 0 && height > 0)
  if (width > 0 && height > 0) view.setBounds({ x, y, width, height })
}

async function handlePreview(sender: WebContents, input: Record<string, any>) {
  const command = String(input.command || "")
  if (command === "close") {
    activePreview?.close()
    return { ok: true }
  }
  if (command === "resize") {
    if (activePreview) layoutPreview(sender, activePreview.view, input.frame)
    return { ok: true }
  }
  if (command === "reload") {
    activePreview?.view.webContents.reload()
    return { ok: true }
  }
  if (command === "back") {
    const wc = activePreview?.view.webContents
    if (wc?.navigationHistory.canGoBack()) wc.navigationHistory.goBack()
    return { ok: true }
  }
  if (command === "pick") {
    if (!activePreview) throw Error("Abra uma página no Kore Preview antes de selecionar elementos.")
    const enable = input.enabled !== false
    activePreview.picking = enable
    if (enable) {
      await activePreview.view.webContents.executeJavaScript(PICKER_SCRIPT)
    } else {
      await activePreview.view.webContents.executeJavaScript("window.__korePickerStop?.()")
    }
    return { ok: true, picking: enable }
  }
  if (command === "record") {
    if (!activePreview) return { ok: true, recording: false }
    const enable = Boolean(input.enabled)
    activePreview.recording = enable
    if (enable) {
      await activePreview.view.webContents.executeJavaScript(RECORDER_SCRIPT).catch(() => {})
    } else {
      await activePreview.view.webContents.executeJavaScript("window.__koreBugRecStop?.()").catch(() => {})
    }
    return { ok: true, recording: enable }
  }
  if (command === "capture") {
    const targetWc = activePreview?.view.webContents ?? sender
    const img = await targetWc.capturePage()
    return { ok: true, dataUrl: img.toDataURL(), url: activePreview?.url || "" }
  }
  if (command === "format-prompt") {
    return {
      ok: true,
      prompt: formatPreviewEditPrompt(input.element as PreviewElement, String(input.instruction || "")),
    }
  }
  if (command !== "open") throw Error("Comando de preview desconhecido.")

  const url = validatePreviewUrl(String(input.url || ""))
  const win = BrowserWindow.fromWebContents(sender)
  if (!win) throw Error("Janela principal não encontrada.")

  if (activePreview && !activePreview.view.webContents.isDestroyed()) {
    activePreview.url = url
    layoutPreview(sender, activePreview.view, input.frame)
    await activePreview.view.webContents.loadURL(url)
    return { ok: true, url }
  }

  const view = new WebContentsView({
    webPreferences: {
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
      partition: "persist:kore-dev-preview",
    },
  })
  const wc = view.webContents
  wc.session.setPermissionRequestHandler((_w, _perm, done) => done(false))
  wc.session.setPermissionCheckHandler(() => false)

  wc.on("console-message", (details: any, legacyLevel?: number, legacyMessage?: string) => {
    const message = typeof details?.message === "string" ? details.message : legacyMessage
    if (typeof message !== "string") return
    const rawLevel = details?.level ?? legacyLevel
    if (message.startsWith("__KORE_PICK__")) {
      try {
        const element = JSON.parse(message.slice("__KORE_PICK__".length)) as PreviewElement
        if (activePreview) activePreview.picking = false
        emit(sender, { type: "preview:picked", element })
      } catch {
        // Ignore malformed payload
      }
      return
    }
    if (message === "__KORE_PICK_CANCEL__") {
      if (activePreview) activePreview.picking = false
      emit(sender, { type: "preview:pick-cancel" })
      return
    }
    if (message.startsWith("__KORE_BUG_STEP__")) {
      try {
        const step = JSON.parse(message.slice("__KORE_BUG_STEP__".length))
        emit(sender, { type: "bug:step", step })
      } catch {
        // Ignore
      }
      return
    }
    const lvl =
      rawLevel === "error" || rawLevel >= 3
        ? "error"
        : rawLevel === "warning" || rawLevel === 2
          ? "warn"
          : "log"
    emit(sender, {
      type: "preview:log",
      entry: { at: new Date().toISOString().slice(11, 19), level: lvl, message: message.slice(0, 600) },
    })
  })

  wc.on("will-navigate", (e, navUrl) => {
    try {
      validatePreviewUrl(navUrl)
    } catch {
      e.preventDefault()
    }
  })
  wc.setWindowOpenHandler(() => ({ action: "deny" }))

  wc.on("did-finish-load", () => {
    if (!activePreview) return
    activePreview.url = wc.getURL()
    emit(sender, { type: "preview:navigated", url: activePreview.url })
    if (activePreview.recording) {
      void wc.executeJavaScript(RECORDER_SCRIPT).catch(() => {})
    }
  })

  wc.on("did-fail-load", (_e, code, desc, failedUrl) => {
    if (code === -3) return
    emit(sender, {
      type: "preview:log",
      entry: { at: new Date().toISOString().slice(11, 19), level: "network", message: `Falha ao carregar ${failedUrl}: ${desc} (${code})` },
    })
  })

  const close = () => {
    if (activePreview?.view !== view) return
    activePreview = undefined
    sender.removeListener("destroyed", close)
    sender.removeListener("render-process-gone", close)
    if (!win.isDestroyed()) win.contentView.removeChildView(view)
    if (!wc.isDestroyed()) wc.close({ waitForBeforeUnload: false })
  }

  activePreview = { sender, view, url, picking: false, recording: false, close }
  sender.once("destroyed", close)
  sender.once("render-process-gone", close)
  win.contentView.addChildView(view)
  layoutPreview(sender, view, input.frame)

  await wc.loadURL(url).catch((err) => {
    if (err?.code === "ERR_ABORTED") return
    close()
    throw Error(`Não foi possível carregar ${url}: ${err?.message || err}`)
  })
  return { ok: true, url }
}

// ---------------------------------------------------------------------------
// 2. Time Machine (Non-destructive Git refs + working-tree restore)
// ---------------------------------------------------------------------------

export async function createTimeMachineCheckpoint(
  input: {
    directory: string
    label: string
    sessionId?: string
    messageId?: string
  },
  baseDir?: string,
): Promise<TimeMachineCheckpoint> {
  const dir = resolve(input.directory || ".")
  const id = `tm-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`
  const label = (input.label || "Checkpoint").trim().slice(0, 140)

  let gitRoot = ""
  try {
    gitRoot = await runGit(dir, ["rev-parse", "--show-toplevel"])
  } catch {
    throw Error("O Time Machine requer um repositório Git inicializado no projeto.")
  }

  const branch = await runGit(gitRoot, ["rev-parse", "--abbrev-ref", "HEAD"]).catch(() => "HEAD")
  const head = await runGit(gitRoot, ["rev-parse", "HEAD"]).catch(() => "")
  const statusOut = await runGit(gitRoot, ["status", "--porcelain"]).catch(() => "")
  const changedFiles = statusOut
    ? statusOut
        .split(/\r?\n/)
        .map((l) => l.trim().replace(/^[MARCUD?!]{1,2}\s+/, ""))
        .filter(Boolean)
        .slice(0, 40)
    : []

  // Snapshot working tree (tracked + untracked) into a real Git commit ref without touching HEAD or user index.
  const tmpDir = join(baseDir ?? graphRoot(), "dev", "tmp")
  await mkdir(tmpDir, { recursive: true })
  const tmpIndex = join(tmpDir, `idx-${id}`)
  const realIndex = join(gitRoot, ".git", "index")

  let commitSha = head
  try {
    if (existsSync(realIndex)) {
      await copyFile(realIndex, tmpIndex)
    }
    const env = {
      GIT_INDEX_FILE: tmpIndex,
      GIT_AUTHOR_NAME: process.env.GIT_AUTHOR_NAME || "Kore Time Machine",
      GIT_AUTHOR_EMAIL: process.env.GIT_AUTHOR_EMAIL || "timemachine@kore.local",
      GIT_COMMITTER_NAME: process.env.GIT_COMMITTER_NAME || "Kore Time Machine",
      GIT_COMMITTER_EMAIL: process.env.GIT_COMMITTER_EMAIL || "timemachine@kore.local",
    }
    await runGit(gitRoot, ["add", "-A"], env)
    const treeSha = await runGit(gitRoot, ["write-tree"], env)
    const commitArgs = head
      ? ["commit-tree", treeSha, "-p", head, "-m", `kore-timemachine: ${label}`]
      : ["commit-tree", treeSha, "-m", `kore-timemachine: ${label}`]
    commitSha = await runGit(gitRoot, commitArgs, env)
    await runGit(gitRoot, ["update-ref", `refs/kore-tm/${id}`, commitSha])
  } finally {
    await rm(tmpIndex, { force: true }).catch(() => {})
  }

  const checkpoint: TimeMachineCheckpoint = {
    id,
    directory: gitRoot,
    sessionId: input.sessionId,
    messageId: input.messageId,
    label,
    createdAt: new Date().toISOString(),
    kind: "git",
    ref: commitSha,
    branch,
    changedFiles,
  }
  await addCheckpoint(checkpoint, baseDir)
  return checkpoint
}

export async function restoreTimeMachineCheckpoint(
  directory: string,
  id: string,
  baseDir?: string,
): Promise<{ ok: boolean; backupId: string; restored: TimeMachineCheckpoint; removedFiles: string[] }> {
  const dir = resolve(directory || ".")
  const gitRoot = await runGit(dir, ["rev-parse", "--show-toplevel"])
  const items = await listCheckpoints(gitRoot, baseDir)
  const target = items.find((c) => c.id === id)
  if (!target) throw Error("Checkpoint não encontrado.")

  // Auto-backup current state before jumping back in time.
  const backup = await createTimeMachineCheckpoint(
    {
      directory: gitRoot,
      label: `Backup automático antes de voltar para "${target.label}"`,
    },
    baseDir,
  )

  // Restore files using a temporary index so the user's real Git staging area is untouched,
  // and remove non-ignored files that were created after the checkpoint.
  const tmpDir = join(baseDir ?? graphRoot(), "dev", "tmp")
  await mkdir(tmpDir, { recursive: true })
  const tmpIndex = join(tmpDir, `restore-${id}-${randomUUID().slice(0, 6)}`)
  const removedFiles: string[] = []
  try {
    const targetListRaw = await runGit(gitRoot, ["ls-tree", "-r", "--name-only", target.ref])
    const targetFiles = new Set(targetListRaw ? targetListRaw.split(/\r?\n/).filter(Boolean) : [])

    const currentListRaw = await runGit(gitRoot, ["ls-files", "-co", "--exclude-standard"])
    const currentFiles = currentListRaw ? currentListRaw.split(/\r?\n/).filter(Boolean) : []

    for (const rel of currentFiles) {
      if (!targetFiles.has(rel)) {
        const abs = resolve(gitRoot, rel)
        if (abs.startsWith(resolve(gitRoot))) {
          await rm(abs, { force: true }).catch(() => {})
          removedFiles.push(rel)
        }
      }
    }

    const env = { GIT_INDEX_FILE: tmpIndex }
    await runGit(gitRoot, ["read-tree", target.ref], env)
    await runGit(gitRoot, ["checkout-index", "-a", "-f"], env)
  } finally {
    await rm(tmpIndex, { force: true }).catch(() => {})
  }

  const now = new Date().toISOString()
  const updated = (await listCheckpoints(gitRoot, baseDir)).map((c) =>
    c.id === id ? { ...c, restoredAt: now } : c,
  )
  await saveCheckpoints(gitRoot, updated, baseDir)
  return { ok: true, backupId: backup.id, restored: updated.find((c) => c.id === id) ?? target, removedFiles }
}

// ---------------------------------------------------------------------------
// IPC Registration
// ---------------------------------------------------------------------------

export function registerKoreDevHandlers(): void {
  ipcMain.handle("kore:dev", async ({ sender }, input: Record<string, any>) => {
    const action = String(input?.action || "")
    const dir = input?.directory ? resolve(String(input.directory)) : process.cwd()

    if(["flight.clone","flight.cleanup","flight.preview","flight.apply"].includes(action))return flightCopies(dir,action,input.ids||[])
    if(action.startsWith("flight.")) return flight(dir,input)
    // 1. Kore Preview
    if (action.startsWith("preview.")) {
      return handlePreview(sender, { ...input, command: action.slice("preview.".length) })
    }

    // 2. Time Machine
    if (action === "timemachine.list") {
      let targetDir = dir
      try {
        targetDir = await runGit(dir, ["rev-parse", "--show-toplevel"])
      } catch {
        // Keep dir
      }
      return { ok: true, directory: targetDir, items: await listCheckpoints(targetDir) }
    }
    if (action === "timemachine.create") {
      const checkpoint = await createTimeMachineCheckpoint({
        directory: dir,
        label: String(input.label || "Estado antes da mensagem"),
        sessionId: input.sessionId ? String(input.sessionId) : undefined,
        messageId: input.messageId ? String(input.messageId) : undefined,
      })
      return { ok: true, checkpoint, items: await listCheckpoints(checkpoint.directory) }
    }
    if (action === "timemachine.restore") {
      return restoreTimeMachineCheckpoint(dir, String(input.id || ""))
    }
    if (action === "timemachine.delete") {
      let targetDir = dir
      try {
        targetDir = await runGit(dir, ["rev-parse", "--show-toplevel"])
        await runGit(targetDir, ["update-ref", "-d", `refs/kore-tm/${String(input.id || "")}`]).catch(() => {})
      } catch {
        // Ignore
      }
      const items = await removeCheckpoint(targetDir, String(input.id || ""))
      return { ok: true, items }
    }

    // 3. Arena de Modelos
    if (action === "arena.list") {
      return { ok: true, runs: await listArenaRuns(dir) }
    }
    if (action === "arena.build-judge") {
      return {
        ok: true,
        prompt: buildJudgePrompt(String(input.problem || ""), (input.candidates || []) as ArenaCandidate[]),
      }
    }
    if (action === "arena.parse-verdict") {
      return {
        ok: true,
        verdict: parseJudgeVerdict(String(input.raw || ""), (input.candidateIds || []) as string[]),
      }
    }
    if (action === "arena.save") {
      const runs = await saveArenaRun(input.run as ArenaRun)
      return { ok: true, runs }
    }

    // 4. Autofix
    if (action === "autofix.run") {
      const command = String(input.command || "").trim()
      if (!command) throw Error("Informe um comando para o Autofix executar e monitorar.")
      const res = await runShell(dir, command)
      const diagnostic = res.exitCode !== 0 ? analyzeTerminalError(res.output) : null
      const fixPrompt = diagnostic ? buildAutofixPrompt(diagnostic, command, res.exitCode) : ""
      return { ok: true, ...res, diagnostic, fixPrompt }
    }
    if (action === "autofix.analyze") {
      const output = String(input.output || "")
      const command = String(input.command || "terminal")
      const diagnostic = analyzeTerminalError(output)
      const fixPrompt = diagnostic ? buildAutofixPrompt(diagnostic, command) : ""
      return { ok: true, diagnostic, fixPrompt }
    }

    // 5. Project DNA
    if (action === "dna.get") {
      const dna = (await loadProjectDNA(dir)) ?? (await detectProjectDNA(dir))
      return { ok: true, dna, context: formatProjectDNAContext(dna) }
    }
    if (action === "dna.scan") {
      const dna = await detectProjectDNA(dir)
      return { ok: true, dna, context: formatProjectDNAContext(dna) }
    }
    if (action === "dna.save") {
      const dna = await saveProjectDNA(input.dna as ProjectDNA)
      return { ok: true, dna, context: formatProjectDNAContext(dna) }
    }

    // 6. Modo Madrugada
    if (action === "overnight.get") {
      const queue = await loadOvernightQueue(dir)
      return { ok: true, queue, report: formatOvernightReport(queue) }
    }
    if (action === "overnight.add") {
      const queue = await loadOvernightQueue(dir)
      const task: OvernightTask = {
        id: `night-${Date.now().toString(36)}-${randomUUID().slice(0, 4)}`,
        title: String(input.title || "Tarefa da madrugada").trim().slice(0, 120),
        prompt: String(input.prompt || "").trim(),
        testCommand: input.testCommand ? String(input.testCommand).trim() : undefined,
        status: "queued",
        createdAt: new Date().toISOString(),
      }
      if (!task.prompt) throw Error("Descreva o que deve ser feito na tarefa.")
      queue.tasks = [...queue.tasks, task]
      const saved = await saveOvernightQueue(queue)
      return { ok: true, queue: saved, report: formatOvernightReport(saved) }
    }
    if (action === "overnight.remove") {
      const queue = await loadOvernightQueue(dir)
      queue.tasks = queue.tasks.filter((t) => t.id !== String(input.id || ""))
      const saved = await saveOvernightQueue(queue)
      return { ok: true, queue: saved, report: formatOvernightReport(saved) }
    }
    if (action === "overnight.update") {
      const queue = await loadOvernightQueue(dir)
      const id = String(input.id || "")
      const patch = (input.patch || {}) as Partial<OvernightTask>
      queue.tasks = queue.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t))
      if (typeof input.running === "boolean") queue.running = input.running
      const saved = await saveOvernightQueue(queue)
      return { ok: true, queue: saved, report: formatOvernightReport(saved) }
    }
    if (action === "overnight.verify") {
      const testCommand = String(input.testCommand || "").trim()
      let testPassed: boolean | undefined
      let testOutput = ""
      if (testCommand) {
        const res = await runShell(dir, testCommand, 120000)
        testPassed = res.exitCode === 0
        testOutput = res.output.slice(-6000)
      }
      let diffStat = ""
      let diff = ""
      let branch = ""
      try {
        const gitRoot = await runGit(dir, ["rev-parse", "--show-toplevel"])
        branch = await runGit(gitRoot, ["rev-parse", "--abbrev-ref", "HEAD"]).catch(() => "")
        const stat = await runGit(gitRoot, ["diff", "--stat"]).catch(() => "")
        const shortStatus = await runGit(gitRoot, ["status", "--short"]).catch(() => "")
        diffStat = [stat, shortStatus ? `Status:\n${shortStatus}` : ""].filter(Boolean).join("\n")
        diff = (await runGit(gitRoot, ["diff"]).catch(() => "")).slice(0, 24000)
      } catch {
        // Non-git project
      }
      return { ok: true, testPassed, testOutput, diffStat, diff, branch }
    }

    // 7. Gravador de Bugs
    if (action === "bugs.list") {
      return { ok: true, items: await listBugRecordings(dir) }
    }
    if (action === "bugs.save") {
      const rec = input.recording as BugRecording
      const items = await saveBugRecording(rec)
      return { ok: true, items, prompt: buildBugReportPrompt(rec) }
    }
    if (action === "bugs.build-prompt") {
      return { ok: true, prompt: buildBugReportPrompt(input.recording as BugRecording) }
    }

    throw Error(`Ação kore:dev desconhecida: ${action}`)
  })
}
