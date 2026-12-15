import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  composeMorningBriefing,
  DEFAULT_PERSONALITY,
  deleteVisualMemory,
  formatPersonalityPrompt,
  isSensitiveWindow,
  learnFromUserMessage,
  loadVisualMemory,
  observeActivity,
  recordVisualMemory,
  savePersonality,
  saveVisualMemoryConfig,
  searchVisualMemory,
  type RoutinesState,
} from "./dot-personal.js"

describe("dot-personal core suite", () => {
  test("Personalidade adaptativa learns tone, depth, and explanation style from user messages", async () => {
    const root = await mkdtemp(join(tmpdir(), "dot-pers-"))
    try {
      let profile = { ...DEFAULT_PERSONALITY }
      profile = learnFromUserMessage(profile, "mano faz um resumo curto e direto ao ponto pf")
      expect(profile.tone).toBe("casual")
      expect(profile.depth).toBe("curto")
      expect(profile.samplesAnalyzed).toBe(1)

      profile = learnFromUserMessage(profile, "agora me mostra um exemplo na prática passo a passo")
      expect(profile.explanation).toBe("passo-a-passo")

      await savePersonality(profile, root)
      const prompt = formatPersonalityPrompt(profile)
      expect(prompt).toContain("<dot_personality>")
      expect(prompt).toContain("informal")
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("Memória visual stays off by default, skips sensitive windows, and searches snapshots when enabled", async () => {
    const root = await mkdtemp(join(tmpdir(), "dot-vmem-"))
    try {
      const initial = await loadVisualMemory(root)
      expect(initial.config.enabled).toBe(false)

      // Disabled by default -> refuses passive recording
      const blocked = await recordVisualMemory(
        { appName: "Code", windowTitle: "projeto.ts", summary: "Editor aberto", tags: ["code"] },
        root,
      )
      expect(blocked.saved).toBe(false)
      expect(blocked.reason).toBe("disabled")

      // Activate visual memory
      await saveVisualMemoryConfig({ enabled: true }, root)

      // Sensitive window filter
      expect(isSensitiveWindow("chrome", "Nubank - Login")).toBe(true)
      const sensitive = await recordVisualMemory(
        { appName: "chrome", windowTitle: "Bitwarden Password Vault", summary: "Cofre", tags: [] },
        root,
      )
      expect(sensitive.saved).toBe(false)
      expect(sensitive.reason).toBe("sensitive_window")

      // Normal work window
      const ok = await recordVisualMemory(
        {
          appName: "Figma",
          windowTitle: "Landing Page V2 - Figma",
          summary: "Protótipo de interface com tabela de preços",
          tags: ["design", "figma", "preços"],
        },
        root,
      )
      expect(ok.saved).toBe(true)
      expect(ok.state.entries.length).toBe(1)

      const hits = searchVisualMemory(ok.state.entries, "preços figma")
      expect(hits.length).toBe(1)
      expect(hits[0]!.appName).toBe("Figma")

      const cleared = await deleteVisualMemory(undefined, root)
      expect(cleared.entries.length).toBe(0)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("Rotinas inteligentes detects recurring app habits and proposes automations", () => {
    const morning = new Date("2026-12-15T09:15:00")
    let state: RoutinesState = { enabled: true, observations: [], suggestions: [] }
    state = observeActivity(state, { kind: "app", target: "Code", date: morning })
    state = observeActivity(state, { kind: "app", target: "Code", date: morning })
    expect(state.suggestions.length).toBe(0)

    state = observeActivity(state, { kind: "app", target: "Code", date: morning })
    expect(state.suggestions.length).toBe(1)
    expect(state.suggestions[0]!.kind).toBe("app_trigger")
    expect(state.suggestions[0]!.payload.processName).toBe("Code")
  })

  test("Briefing matinal composes greeting, agenda, tasks, emails, and news", () => {
    const briefing = composeMorningBriefing({
      assistantName: "Dot",
      now: new Date("2026-12-15T08:30:00"),
      weather: { city: "São Paulo", tempC: 24 },
      agenda: [{ title: "Daily de produto", date: "10:00" }],
      emails: [{ from: "equipe@kore.ai", subject: "Release pronta" }],
      tasks: [
        { text: "Revisar PR #12", done: false },
        { text: "Feito ontem", done: true },
      ],
      news: [{ title: "Novos modelos locais avançam" }],
    })
    expect(briefing.greeting).toBe("Bom dia")
    expect(briefing.pendingTasks.length).toBe(1)
    expect(briefing.summaryText).toContain("Daily de produto")
    expect(briefing.summaryText).toContain("Revisar PR #12")
    expect(briefing.summaryText).toContain("24°C")
  })
})
