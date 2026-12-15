import { Effect } from "effect"
import { openGraph } from "@opencode/util/kore-graph"
import html from "../../../../util/src/kore-graph.html" with { type: "text" }
import { Commands } from "../commands"
import { Runtime } from "../../framework/runtime"
import { openUrl } from "../../ui/prompt"

export default Runtime.handler(
  Commands.commands.rede,
  Effect.fn("kore.rede")(function* (input) {
    const graph = yield* Effect.acquireRelease(
      Effect.tryPromise(() => openGraph(String(html))),
      (server) => Effect.sync(() => server.close()),
    )
    process.stdout.write(`Kore · Rede de notas\n${graph.url}\nCtrl+C para encerrar.\n`)
    if (!input.headless) yield* openUrl(graph.url)
    return yield* Effect.never
  }),
)
