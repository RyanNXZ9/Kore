import { afterEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { agenda } from "./dots.js"
import {
  addWatchedFolder,
  createApprovalPlan,
  decideApprovalStep,
  enqueueTask,
  loadAutomationState,
  processWatchedFile,
  saveMacro,
  simulateIncomingEmail,
  updateTask,
} from "./kore-automation.js"
import { loadConnectorsConfig, saveConnectorsConfig, syncExternalMcpToOpenCode } from "./kore-connectors.js"
import {
  buildMindMapFromText,
  compareItems,
  getMemoryTimeline,
  loadDashboardLayout,
  parseCsvToChartData,
  saveDashboardLayout,
} from "./kore-viz.js"

const tempDirs: string[] = []
function makeTempDir() {
  const dir = mkdtempSync(join(tmpdir(), "kore-suite-"))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe("Kore Connectors & Built-in MCP", () => {
  test("moves Kore MCPs into servers without losing unrelated settings or forwarding credentials", () => {
    const dir = makeTempDir()
    const file = join(dir, "opencode.json")
    const before = process.env.OPENCODE_CONFIG_DIR
    process.env.OPENCODE_CONFIG_DIR = dir
    try {
      const url = "https://example.org/mcp"
      const legacy = { type: "remote", url, enabled: true, oauth: { client_id: "old" } }
      const other = { type: "local", command: ["other"] }
      writeFileSync(file, JSON.stringify({ mcp: { servers: { other }, demo: legacy } }))
      const row = { id:"demo", name:"Demo", description:"", category:"custom", builtin:false, enabled:true, transport:"http", url } as const
      syncExternalMcpToOpenCode([row])
      const read = () => JSON.parse(readFileSync(file, "utf8")).mcp
      expect(read()).toEqual({ servers: { other, demo: { type:"remote", url, oauth:legacy.oauth } } })
      syncExternalMcpToOpenCode([{...row,url:"https://other.example/mcp"}])
      expect(read().servers.demo.oauth).toBeUndefined()
      syncExternalMcpToOpenCode([{...row,enabled:false}])
      expect(read()).toEqual({ servers: { other } })
    } finally {
      if (before === undefined) delete process.env.OPENCODE_CONFIG_DIR
      else process.env.OPENCODE_CONFIG_DIR = before
    }
  })

  test("ships with builtin native MCP connectors enabled by default", () => {
    const dir = makeTempDir()
    const cfg = loadConnectorsConfig(dir)
    const ids = cfg.mcpServers.map((s) => s.id)
    expect(ids).toContain("kore-agenda")
    expect(ids).toContain("kore-email")
    expect(ids).toContain("kore-github")
    expect(cfg.mcpServers.every((s) => s.builtin && s.enabled)).toBe(true)

    const updated = saveConnectorsConfig({ github: { ...cfg.github, defaultOwner: "ryan" } }, dir)
    expect(updated.github.defaultOwner).toBe("ryan")
  })
})

describe("Kore Automation & Agent Engine", () => {
  test("evaluates IFTTT bank email rule and records execution", async () => {
    const dir = makeTempDir()
    const res = await simulateIncomingEmail(
      {
        from: "alertas@banco.com",
        subject: "Fatura disponível",
        body: "Sua fatura do banco venceu em breve.",
      },
      dir,
    )
    expect(res.triggered.length).toBe(1)
    expect(res.triggered[0]!.ruleId).toBe("rule-bank-email")
  })

  test("records macro, processes watched folder modes, background queue and step approvals", () => {
    const dir = makeTempDir()
    const macro = saveMacro(
      {
        name: "Rotina matinal",
        description: "Resumo de e-mails e agenda",
        steps: [{ type: "prompt", label: "Checar agenda", payload: "kore_agenda" }],
      },
      dir,
    )
    expect(macro.steps.length).toBe(1)

    // Watched folder: summarize & classify
    const dropDir = join(dir, "drop")
    mkdirSync(dropDir, { recursive: true })
    const sample = join(dropDir, "relatorio.txt")
    writeFileSync(sample, "Linha 1 do relatório\nLinha 2 importante\n", "utf8")
    const wf = addWatchedFolder({ path: dropDir, mode: "summarize" }, dir)
    const sumRes = processWatchedFile(wf, sample, dir)
    expect(sumRes.ok).toBe(true)
    expect(existsSync(`${sample}.resumo.md`)).toBe(true)

    const wfClassify = addWatchedFolder({ path: dropDir, mode: "classify" }, dir)
    const csvFile = join(dropDir, "dados.csv")
    writeFileSync(csvFile, "a,b\n1,2\n", "utf8")
    const clsRes = processWatchedFile(wfClassify, csvFile, dir)
    expect(clsRes.ok).toBe(true)
    expect(existsSync(join(dropDir, "Planilhas", "dados.csv"))).toBe(true)

    // Queue
    const task = enqueueTask({ title: "Indexar documentos" }, dir)
    const done = updateTask(task.id, { status: "done", detail: "OK" }, dir)
    expect(done?.progress).toBe(100)

    // Approval plan step-by-step
    const plan = createApprovalPlan(
      {
        title: "Deploy seguro",
        description: "Aprovação passo a passo",
        steps: [
          { title: "Rodar testes", action: "test", detail: "bun test" },
          { title: "Publicar", action: "deploy", detail: "release" },
        ],
      },
      dir,
    )
    const after1 = decideApprovalStep({ planId: plan.id, stepId: plan.steps[0]!.id, decision: "approved" }, dir)
    expect(after1?.status).toBe("in_progress")
    expect(after1?.history.length).toBe(1)

    const after2 = decideApprovalStep({ planId: plan.id, stepId: plan.steps[1]!.id, decision: "approved" }, dir)
    expect(after2?.status).toBe("completed")
    expect(loadAutomationState(dir).approvals[0]!.history.length).toBe(2)
  })
})

describe("Kore Data & Visualization", () => {
  test("persists draggable dashboard order, parses CSV, builds mindmap, timeline and comparison", async () => {
    const dir = makeTempDir()
    const saved = saveDashboardLayout({ order: ["tasks", "market", "agenda", "weather", "news"], city: "Curitiba" }, dir)
    expect(saved.order[0]).toBe("tasks")
    expect(loadDashboardLayout(dir).city).toBe("Curitiba")

    const chart = parseCsvToChartData("Mês,Vendas,Custos\nJan,100,40\nFev,150,55")
    expect(chart.labels).toEqual(["Jan", "Fev"])
    expect(chart.series.length).toBe(2)
    expect(chart.series[0]!.values).toEqual([100, 150])

    const mind = buildMindMapFromText("# Projeto Kore\n## Visão\n- Dynamic Island\n## Agente\n- Fluxos Se-Então")
    expect(mind.root).toBe("Projeto Kore")
    expect(mind.branches.length).toBe(2)

    await agenda({ action: "add", kind: "memory", text: "Prefere tema escuro e respostas diretas" }, dir)
    const timeline = getMemoryTimeline(dir)
    expect(timeline.length).toBe(1)
    expect(timeline[0]!.source).toBe("dot")

    const cmp = await compareItems([
      { name: "Notebook A", price: "R$ 5.200", pros: ["Tela OLED", "Leve"], cons: ["Bateria média"] },
      { name: "Notebook B", price: "R$ 4.800", pros: ["Barato"], cons: ["Pesado", "Tela TN"] },
    ])
    expect(cmp.length).toBe(2)
    expect(cmp[0]!.score).toBeGreaterThan(cmp[1]!.score)
  })
})

describe("Kore Blocks 3 & 4 (Cron, App Triggers, Invoice, MindMap Export, Global Search)", () => {
  test("evaluates schedules, app triggers and invoice extractor", async () => {
    const dir = makeTempDir()
    const {
      extractInvoiceInfo,
      getDueSchedules,
      markScheduleRun,
      matchAppTriggers,
      upsertAppTrigger,
      upsertSchedule,
    } = await import("./kore-automation.js")

    const inv = extractInvoiceInfo("Fatura Energia Vencimento 20/12/2026 Total R$ 342,90", "fatura-luz.pdf")
    expect(inv.isInvoice).toBe(true)
    expect(inv.amount).toBe("R$ 342,90")
    expect(inv.dueDate).toBe("2026-12-20")

    const sched = upsertSchedule(
      { name: "Sync 8h", enabled: true, frequency: "daily", time: "08:00", targetType: "sync_embed" },
      dir,
    )
    const at8 = new Date("2026-12-12T08:00:00")
    expect(getDueSchedules(at8, dir).some((s) => s.id === sched.id)).toBe(true)
    markScheduleRun(sched.id, at8, dir)
    expect(getDueSchedules(at8, dir).some((s) => s.id === sched.id)).toBe(false)

    upsertAppTrigger({ name: "Foco VS Code", enabled: true, processName: "Code", action: "pomodoro" }, dir)
    expect(matchAppTriggers("Code", at8, dir).length).toBe(1)
    expect(matchAppTriggers("Code", at8, dir).length).toBe(0) // cooldown ativo
  })

  test("exports mindmap into neural network and finds it via global semantic search", async () => {
    const dir = makeTempDir()
    const { globalSemanticSearch, importMindMapToNetwork } = await import("./kore-memory.js")
    const projDir = join(dir, "MeuProjeto")
    mkdirSync(projDir, { recursive: true })

    const exported = await importMindMapToNetwork(
      {
        root: "Arquitetura Kore",
        branches: [
          { title: "Dynamic Island", children: ["Spotify", "Leitura de tela"] },
          { title: "Automação", children: ["Cron", "Pastas observadas"] },
        ],
      },
      projDir,
      dir,
    )
    expect(exported.ok).toBe(true)
    expect(exported.addedNotes).toBe(3)

    await agenda({ action: "add", kind: "memory", text: "Decidi usar SolidJS para a interface do Kore" }, dir)
    const hits = await globalSemanticSearch("o que decidi sobre SolidJS e Dynamic Island?", { limit: 10 }, dir)
    expect(hits.length).toBeGreaterThanOrEqual(2)
    expect(hits.some((h) => h.source === "dot")).toBe(true)
    expect(hits.some((h) => h.source === "network")).toBe(true)
  })
})
