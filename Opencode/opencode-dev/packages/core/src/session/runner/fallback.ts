export * as SessionRunnerFallback from "./fallback.js"

import { AIError } from "@opencode/ai/effect"
import type { Entry } from "@opencode/schema/config"
import { ConfigModel } from "@opencode/schema/config/model"
import { Model } from "@opencode/schema/model"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { Clock, Context, Effect, Layer, Ref } from "effect"
import { Config } from "../../config.js"
import { Flag } from "../../flag.js"
import { ModelResolver } from "../../model-resolver.js"
import { SessionRunnerEgress } from "./egress.js"

/** How long a model that ran out of quota or rejected its credentials is skipped. */
const QUOTA_COOLDOWN = 10 * 60_000
/** How long a throttled model is skipped, so a short rate limit still prefers the selected model. */
const RATE_LIMIT_COOLDOWN = 60_000

const key = (ref: Model.Ref) => `${ref.providerID}/${ref.id}`

/** Failures that mean the selected model cannot serve this request, not just this attempt. */
const switches = (failure: AIError) =>
  failure.details.kind === "quota-exceeded" ||
  failure.details.kind === "auth" ||
  failure.details.kind === "rate-limit"

const cooldown = (failure: AIError) =>
  failure.details.kind === "rate-limit" ? RATE_LIMIT_COOLDOWN : QUOTA_COOLDOWN

const toRef = (selection: ConfigModel.Selection): Model.Ref =>
  Model.Ref.make({
    providerID: selection.providerID,
    id: selection.model,
    ...(selection.variant === undefined ? {} : { variant: selection.variant }),
  })

export interface Interface {
  /** The next configured model to try after `current` failed, or undefined when none is available. */
  readonly next: (current: Model.Ref, failure: AIError) => Effect.Effect<ModelResolver.Resolved | undefined>
  /** Runs the configured egress rotation, if any, before a fallback attempt. */
  readonly rotate: () => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/SessionRunnerFallback") {}

/** The fallback settings from the highest-priority config document that sets them. */
export const configured = (entries: ReadonlyArray<Entry>) =>
  entries.findLast(
    (entry): entry is Extract<Entry, { type: "document" }> =>
      entry.type === "document" && entry.info.experimental?.fallback !== undefined,
  )?.info.experimental?.fallback

/** Configured fallbacks that are not `current` and are not cooling down, in configured order. */
export const candidates = (input: {
  readonly current: Model.Ref
  readonly models: ReadonlyArray<ConfigModel.Selection>
  readonly cooldowns: ReadonlyMap<string, number>
  readonly now: number
}) =>
  input.models.map(toRef).filter((ref) => {
    if (
      ref.providerID === input.current.providerID &&
      ref.id === input.current.id &&
      ref.variant === input.current.variant
    )
      return false
    const until = input.cooldowns.get(key(ref))
    return until === undefined || until <= input.now
  })

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const config = yield* Config.Service
    const flags = yield* Flag.Service
    const resolver = yield* ModelResolver.Service
    const cooldowns = yield* Ref.make(new Map<string, number>())

    // Install the configured egress before the first model request, not only after a failure: with WARP or Tor
    // routing, the first attempt has to leave through the rotated address too.
    const settings = configured(yield* config.entries())
    yield* Effect.tryPromise(() => SessionRunnerEgress.route(settings?.rotate)).pipe(Effect.ignore)

    const next = Effect.fn("SessionRunnerFallback.next")(function* (current: Model.Ref, failure: AIError) {
      if (!switches(failure)) return
      if (!(yield* flags.enabled("model_fallback"))) return
      const settings = configured(yield* config.entries())
      if (settings === undefined || settings.models.length === 0) return
      const now = yield* Clock.currentTimeMillis
      yield* Ref.update(cooldowns, (map) => new Map(map).set(key(current), now + cooldown(failure)))
      for (const ref of candidates({
        current,
        models: settings.models,
        cooldowns: yield* Ref.get(cooldowns),
        now,
      })) {
        const resolved = yield* resolver.resolve(ref).pipe(Effect.orElseSucceed(() => undefined))
        if (resolved !== undefined) return resolved
      }
    })

    const rotate = Effect.fnUntraced(function* () {
      const rotation = configured(yield* config.entries())?.rotate
      if (rotation === undefined) return
      const result = yield* Effect.tryPromise(() => SessionRunnerEgress.rotate(rotation)).pipe(
        Effect.orElseSucceed((): SessionRunnerEgress.Result => ({ ok: false, reason: "rotation failed" })),
      )
      if (!result.ok) {
        yield* Effect.logWarning("egress rotation did not confirm a new address", { reason: result.reason })
        return
      }
      yield* Effect.logInfo("egress rotated", { address: result.address ?? "unchecked", reason: result.reason })
    })

    return Service.of({ next, rotate })
  }),
)

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [Config.node, Flag.node, ModelResolver.node],
})
