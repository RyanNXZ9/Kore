import { projectNetwork } from "@opencode/util/kore-memory"
import { expect } from "bun:test"
import { Effect, Layer } from "effect"
import { LanguageModel } from "@opencode/ai/effect"
import { ChatCompletions } from "@opencode/ai/apis"
import { TestLLM } from "@opencode/ai/testing"
import { Agent } from "@opencode/core/agent"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNodePlatform } from "@opencode/core/effect/app-node-platform"
import { Watcher } from "@opencode/core/filesystem/watcher"
import { Job } from "@opencode/core/job"
import { KV } from "@opencode/core/kv"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { Model } from "@opencode/core/model"
import { Provider } from "@opencode/core/provider"
import { AbsolutePath } from "@opencode/core/schema"
import { Plugin } from "@opencode/core/plugin"
import { Skill } from "@opencode/core/skill"
import { Session } from "@opencode/core/session"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { tempGlobalLayer } from "../fixture/global"
import { offlineModels } from "../fixture/models"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"

const llmLayer = TestLLM.testLayer({ fallback: TestLLM.text("Working on it", "work") })
const it = testEffect(
  Layer.merge(
    llmLayer,
    AppNodeBuilder.build(LayerNode.group([Session.node, LocationServiceMap.node, Job.node, KV.node]), [
      Global.node.replace(tempGlobalLayer),
      offlineModels,
      Watcher.node.replace(Watcher.configured({ enabled: false })),
      LayerNodePlatform.aiClient.replace(llmLayer),
      SessionRunnerModel.node.replace(
        Layer.succeed(SessionRunnerModel.Service, {
          select: (session) => Effect.fail(new SessionRunnerModel.ModelNotSelectedError({ sessionID: session.id })),
          resolve: () =>
            Effect.succeed(
              SessionRunnerModel.resolved(
                LanguageModel.make({
                  id: "network",
                  provider: "test",
                  api: ChatCompletions.with({ baseURL: "https://api.openai.com/v1", metadataKey: "openai" }),
                }),
                {
                  capabilities: { tools: true, input: ["text"], output: ["text"] },
                  cost: [],
                  limit: { context: 200_000, output: 32_000 },
                },
              ),
            ),
        }),
      ),
    ]),
  ),
)

const model = Model.Ref.make({ id: Model.ID.make("network"), providerID: Provider.ID.make("test") })

it.live("recovers a completed turn in a fresh session of the same project only", () =>
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    const tmp = yield* tmpdirScoped()
    const network = projectNetwork(tmp.path)!
    const installed = yield* Effect.gen(function* () {
      const plugins = yield* Plugin.Service
      yield* plugins.awaitActivation
      const skills = yield* Skill.Service
      return yield* skills.list()
    }).pipe(Effect.provide(LocationServiceMap.Service.get({ directory: AbsolutePath.make(tmp.path) })))
    expect(installed.some((skill) => skill.id === "kore-rede" && skill.content.includes("memórias"))).toBe(true)
    const requests: string[] = []
    yield* TestLLM.Test.use((llm) =>
      llm.serve((request) => {
        requests.push(JSON.stringify(request.messages))
        return TestLLM.text("Decidimos usar SQLite para o catálogo Marfim.", "work")
      }),
    )
    const run = (path: string, text: string, agent = "build") =>
      Effect.gen(function* () {
        const session = yield* sessions.create({
          location: { directory: AbsolutePath.make(path) },
          title: "Rede do Kore",
          agent: Agent.ID.make(agent),
          model,
        })
        yield* sessions.prompt({ sessionID: session.id, text })
        yield* sessions.wait(session.id)
      })
    yield* run(tmp.path, "Quero guardar uma preferência pessoal.", "dots")
    expect(yield* Effect.promise(() => network.recall("preferência"))).toBe("")
    yield* run(tmp.path, "Quero persistir o catálogo do projeto.")
    expect(yield* Effect.promise(() => network.recall("catálogo"))).toContain("Marfim")
    requests.length = 0
    yield* run(tmp.path, "Onde fica o catálogo?")
    expect(requests.join(" ")).toContain("Marfim")
    requests.length = 0
    yield* run((yield* tmpdirScoped()).path, "Onde fica o catálogo?")
    expect(requests.join(" ")).not.toContain("Marfim")
  }),
)
