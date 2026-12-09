import { describe, expect, test } from "bun:test"
import { Model } from "@opencode/schema/model"
import { Provider } from "@opencode/schema/provider"
import { SessionRunnerFallback } from "../src/session/runner/fallback.js"

const ref = (providerID: string, id: string, variant?: string) =>
  Model.Ref.make({
    providerID: Provider.ID.make(providerID),
    id: Model.ID.make(id),
    ...(variant === undefined ? {} : { variant: Model.VariantID.make(variant) }),
  })

const selection = (providerID: string, model: string) => ({
  providerID: Provider.ID.make(providerID),
  model: Model.ID.make(model),
})

const names = (models: ReadonlyArray<Model.Ref>) => models.map((model) => `${model.providerID}/${model.id}`)

describe("SessionRunnerFallback.candidates", () => {
  test("keeps configured order and skips the current model", () => {
    const result = SessionRunnerFallback.candidates({
      current: ref("opencode", "primary"),
      models: [
        selection("opencode", "primary"),
        selection("deepseek", "deepseek-chat"),
        selection("pollinations", "openai"),
      ],
      cooldowns: new Map(),
      now: 0,
    })
    expect(names(result)).toEqual(["deepseek/deepseek-chat", "pollinations/openai"])
  })

  test("skips a model while it cools down and returns it once the cooldown ends", () => {
    const input = {
      current: ref("opencode", "primary"),
      models: [selection("deepseek", "deepseek-chat"), selection("pollinations", "openai")],
      cooldowns: new Map([["deepseek/deepseek-chat", 10_000]]),
    }
    expect(names(SessionRunnerFallback.candidates({ ...input, now: 9_999 }))).toEqual(["pollinations/openai"])
    expect(names(SessionRunnerFallback.candidates({ ...input, now: 10_000 }))).toEqual([
      "deepseek/deepseek-chat",
      "pollinations/openai",
    ])
  })

  test("treats another variant of the current model as a candidate", () => {
    const result = SessionRunnerFallback.candidates({
      current: ref("opencode", "primary", "high"),
      models: [{ ...selection("opencode", "primary"), variant: Model.VariantID.make("low") }],
      cooldowns: new Map(),
      now: 0,
    })
    expect(result.map((model) => model.variant)).toEqual([Model.VariantID.make("low")])
  })
})
