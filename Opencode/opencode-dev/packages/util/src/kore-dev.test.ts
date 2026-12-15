import { describe, expect, test } from "bun:test"
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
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
  listBugRecordings,
  listCheckpoints,
  loadOvernightQueue,
  parseJudgeVerdict,
  removeCheckpoint,
  saveArenaRun,
  saveBugRecording,
  saveOvernightQueue,
  saveProjectDNA,
  validatePreviewUrl,
  listArenaRuns,
} from "./kore-dev.js"

describe("kore-dev core suite", () => {
  test("Kore Preview validates local/https URLs and formats element prompts", () => {
    expect(validatePreviewUrl("localhost:3000")).toBe("http://localhost:3000/")
    expect(validatePreviewUrl("https://example.com/app")).toBe("https://example.com/app")
    expect(() => validatePreviewUrl("http://evil.example.com")).toThrow()
    expect(() => validatePreviewUrl("javascript:alert(1)")).toThrow()

    const prompt = formatPreviewEditPrompt(
      {
        url: "http://localhost:5173/",
        selector: "button.cta-primary",
        tag: "BUTTON",
        classes: ["cta-primary"],
        text: "Começar agora",
        rect: { x: 20, y: 40, width: 180, height: 44 },
        styles: { backgroundColor: "rgb(0, 0, 0)", fontSize: "14px" },
        outerHtml: '<button class="cta-primary">Começar agora</button>',
      },
      "Deixe o botão mais alto com borda arredondada",
    )
    expect(prompt).toContain("button.cta-primary")
    expect(prompt).toContain("Deixe o botão mais alto")
    expect(prompt).toContain("180x44")
  })

  test("Time Machine persists, lists, and removes per-project checkpoints", async () => {
    const root = await mkdtemp(join(tmpdir(), "kore-dev-tm-"))
    try {
      const project = join(root, "proj")
      await addCheckpoint(
        {
          id: "cp-1",
          directory: project,
          sessionId: "sess-1",
          messageId: "msg-1",
          label: "Antes da refatoração",
          createdAt: "2026-12-15T00:00:00.000Z",
          kind: "git",
          ref: "abc1234",
          branch: "main",
          changedFiles: ["src/app.ts"],
        },
        root,
      )
      const list = await listCheckpoints(project, root)
      expect(list.length).toBe(1)
      expect(list[0]!.messageId).toBe("msg-1")

      const after = await removeCheckpoint(project, "cp-1", root)
      expect(after.length).toBe(0)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("Arena builds judge prompt, parses JSON verdict, and persists runs", async () => {
    const root = await mkdtemp(join(tmpdir(), "kore-dev-arena-"))
    try {
      const candidates = [
        { id: "c1", modelId: "m1", providerID: "p1", label: "Model A", answer: "const x = 1", durationMs: 420 },
        { id: "c2", modelId: "m2", providerID: "p1", label: "Model B", answer: "const x = 2", durationMs: 510 },
        { id: "c3", modelId: "m3", providerID: "p2", label: "Model C", answer: "const x = 3", durationMs: 390 },
      ]
      const judgePrompt = buildJudgePrompt("Crie um parser rápido", candidates)
      expect(judgePrompt).toContain("Model A")
      expect(judgePrompt).toContain("Model C")

      const verdict = parseJudgeVerdict(
        '```json\n{"winnerId":"c2","ranking":["c2","c1","c3"],"scores":{"c1":80,"c2":94,"c3":72},"rationale":"Model B tratou todos os edge cases."}\n```',
        ["c1", "c2", "c3"],
      )
      expect(verdict.winnerId).toBe("c2")
      expect(verdict.scores.c2).toBe(94)
      expect(verdict.ranking).toEqual(["c2", "c1", "c3"])

      const project = join(root, "app")
      await saveArenaRun(
        {
          id: "run-1",
          directory: project,
          prompt: "Crie um parser",
          createdAt: "2026-12-15T00:00:00.000Z",
          judgeModel: { id: "judge", providerID: "p1", label: "Judge" },
          candidates,
          verdict,
        },
        root,
      )
      const runs = await listArenaRuns(project, root)
      expect(runs.length).toBe(1)
      expect(runs[0]!.verdict?.winnerId).toBe("c2")
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("Autofix detects TypeScript, Python, missing modules, and port conflicts", () => {
    const ts = analyzeTerminalError("src/index.ts(42,10): error TS2322: Type 'string' is not assignable to type 'number'.")
    expect(ts?.category).toBe("typescript")
    expect(ts?.file).toBe("src/index.ts")
    expect(ts?.line).toBe(42)
    expect(ts?.code).toBe("TS2322")

    const dep = analyzeTerminalError("Error: Cannot find module 'zod'")
    expect(dep?.category).toBe("dependency")
    expect(dep?.suggestedCommand).toBe("bun add zod")

    const py = analyzeTerminalError('Traceback (most recent call last):\n  File "app.py", line 17, in <module>\nKeyError: \'token\'')
    expect(py?.category).toBe("python")
    expect(py?.file).toBe("app.py")
    expect(py?.line).toBe(17)

    const port = analyzeTerminalError("Error: listen EADDRINUSE: address already in use :::3000")
    expect(port?.category).toBe("port")

    const fixPrompt = buildAutofixPrompt(ts!, "bun run typecheck", 1)
    expect(fixPrompt).toContain("TS2322")
    expect(fixPrompt).toContain("src/index.ts:42:10")
  })

  test("Project DNA detects stack/dependencies and preserves user conventions & decisions", async () => {
    const root = await mkdtemp(join(tmpdir(), "kore-dev-dna-"))
    try {
      const proj = join(root, "sample-app")
      await mkdir(join(proj, "src"), { recursive: true })
      await writeFile(join(proj, "tsconfig.json"), "{}\n", "utf8")
      await writeFile(join(proj, "bun.lock"), "", "utf8")
      await writeFile(
        join(proj, "package.json"),
        JSON.stringify({
          name: "sample-app",
          scripts: { test: "bun test", dev: "vite" },
          dependencies: { "solid-js": "^1.9.0", vite: "^6.0.0" },
        }),
        "utf8",
      )

      const detected = await detectProjectDNA(proj, root)
      expect(detected.architecture.languages).toContain("TypeScript")
      expect(detected.architecture.frameworks).toContain("SolidJS")
      expect(detected.architecture.packageManager).toBe("bun")
      expect(detected.dependencies.some((d) => d.name === "solid-js")).toBe(true)

      detected.conventions.push("Usar sinais SolidJS em vez de estado mutável")
      detected.decisions.push({
        id: "adr-1",
        title: "IPC único por módulo",
        rationale: "Reduz acoplamento no preload",
        date: "2026-12-15",
      })
      await saveProjectDNA(detected, root)

      const redetected = await detectProjectDNA(proj, root)
      expect(redetected.conventions).toContain("Usar sinais SolidJS em vez de estado mutável")
      expect(redetected.decisions.length).toBe(1)

      const ctx = formatProjectDNAContext(redetected)
      expect(ctx).toContain("<project_dna")
      expect(ctx).toContain("IPC único por módulo")
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("Modo Madrugada stores queue and generates morning report", async () => {
    const root = await mkdtemp(join(tmpdir(), "kore-dev-night-"))
    try {
      const proj = join(root, "night-proj")
      const q = await loadOvernightQueue(proj, root)
      q.tasks.push({
        id: "t1",
        title: "Adicionar paginação na API",
        prompt: "Implemente paginação cursor-based",
        testCommand: "bun test",
        status: "ready",
        createdAt: "2026-12-15T01:00:00.000Z",
        branch: "kore/madrugada-t1",
        testPassed: true,
        diffStat: "2 files changed, 48 insertions(+)",
        summary: "Paginação adicionada com testes verdes.",
      })
      await saveOvernightQueue(q, root)
      const reloaded = await loadOvernightQueue(proj, root)
      expect(reloaded.tasks.length).toBe(1)
      const report = formatOvernightReport(reloaded)
      expect(report).toContain("Relatório do Modo Madrugada")
      expect(report).toContain("PASSOU")
      expect(report).toContain("kore/madrugada-t1")
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("Gravador de Bugs persists recordings and builds reproduction bundle prompt", async () => {
    const root = await mkdtemp(join(tmpdir(), "kore-dev-bug-"))
    try {
      const proj = join(root, "bug-proj")
      const rec = {
        id: "bug-1",
        directory: proj,
        title: "Botão salvar trava modal",
        url: "http://localhost:5173/settings",
        startedAt: "2026-12-15T00:10:00.000Z",
        endedAt: "2026-12-15T00:10:42.000Z",
        steps: [{ at: "00:10:12", action: "click", target: "button#save", detail: "Clique em Salvar" }],
        logs: [{ at: "00:10:13", level: "error" as const, message: "TypeError: Cannot read properties of undefined" }],
        screenshots: [{ at: "00:10:14", label: "Após clique", dataUrl: "data:image/png;base64,iVBORw0KGgo=" }],
      }
      await saveBugRecording(rec, root)
      const list = await listBugRecordings(proj, root)
      expect(list.length).toBe(1)

      const prompt = buildBugReportPrompt(rec)
      expect(prompt).toContain("Botão salvar trava modal")
      expect(prompt).toContain("button#save")
      expect(prompt).toContain("TypeError: Cannot read properties of undefined")
      expect(prompt).toContain("1 captura(s) anexada(s)")
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
