import { app } from "electron"
import type { Endpoint } from "@opencode/client/service"
import { Context, Effect, FileSystem, Layer, Option, Path, Schema } from "effect"
import { SidecarChanged } from "../../shared/ipc-rpc/events"
import { CHANNEL } from "../constants"
import { emitIpcEvent } from "../ipc-events"
import { ApplicationLifecycle } from "../lifecycle"
import { endsApp } from "../lifecycle/machine"
import { Shutdown } from "../lifecycle/shutdown"
import { getRendererWindows } from "../windows"
import { BackgroundServiceMachine } from "./background-service-machine"
import { cleanStages } from "./cli-stages"
import { keptStages, serviceVersion, shouldRetryEnsure } from "./cli-version"
import { DesktopCli } from "./desktop-cli"
import { getKeepServiceRunning } from "./keep-running"
import { SidecarCredentials } from "./sidecar-credentials"
import { takeSidecarProbe } from "./sidecar-probe"
import {
  buildKoreProxyEnv,
  egressModeUsesProxy,
  ensureKoreProxyReady,
  KORE_PROXY_URL,
  readServiceProxyMarker,
  writeServiceProxyMarker,
} from "../kore-bridge"

export * as BackgroundService from "./background-service"

const RegisteredService = Schema.Struct({
  version: Schema.optional(Schema.String),
  pid: Schema.optional(Schema.Number),
})

export interface Interface {
  readonly connection: Effect.Effect<SidecarCredentials.Data>
  readonly reconnect: Effect.Effect<SidecarCredentials.Data>
}

export class Service extends Context.Service<Service, Interface>()("opencode/desktop/BackgroundService") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const context = yield* Effect.context<FileSystem.FileSystem | Path.Path | DesktopCli.Service>()
    const lifecycle = yield* ApplicationLifecycle.Service
    const shutdown = yield* Shutdown.Service

    const machine = yield* BackgroundServiceMachine.make({
      probe: probe().pipe(Effect.provide(context)),
      ensure: (mode) => ensure(mode).pipe(Effect.provide(context)),
      publish: (data) => {
        SidecarCredentials.set(data)
        // Every window moves its requests and event stream to the new origin, not only the one that reconnected.
        const event = new SidecarChanged({ url: data.url })
        getRendererWindows().forEach((win) => emitIpcEvent(win.webContents, event))
      },
    })

    // The service outlives the app unless the user turned that off. A relaunch or an update handoff keeps it either
    // way: the next app adopts it, or replaces it when its version differs.
    const remove = yield* shutdown.add({
      stop: Effect.suspend(() =>
        endsApp(lifecycle.state()) && !getKeepServiceRunning()
          ? machine.dispose.pipe(Effect.andThen(stop()), Effect.provide(context))
          : Effect.void,
      ),
      resume: Effect.void,
    })

    yield* Effect.addFinalizer(() => Effect.sync(remove))

    return Service.of({ connection: machine.connection, reconnect: machine.reconnect })
  }),
)

// A compatible service the entry module already found is adopted at once; the machine still verifies it with
// `ensure("initial")` (which also completes a terminal handoff), off the renderer's path.
const probe = Effect.fn("BackgroundService.probe")(function* () {
  const service = yield* Effect.promise(takeSidecarProbe)

  if (!service) return undefined
  const setup = yield* prepare("initial")
  const adopted = yield* adopt(setup, service, true)

  // Never adopt a pre-existing opencode-cli.exe that was started without Kore's egress proxy (:41987).
  if (egressModeUsesProxy()) {
    const marker = readServiceProxyMarker()
    if (!adopted.runningPid || !marker || marker.pid !== adopted.runningPid || marker.proxyUrl !== KORE_PROXY_URL) {
      yield* Effect.logInfo("probed CLI lacks Kore egress proxy; forcing proxied restart", {
        runningPid: adopted.runningPid,
        markerPid: marker?.pid,
      })
      return undefined
    }
  }

  return adopted.credentials
})

const ensure = Effect.fn("BackgroundService.ensure")(function* (mode: BackgroundServiceMachine.ConnectMode) {
  const runFork = Effect.runForkWith(yield* Effect.context<FileSystem.FileSystem | Path.Path>())
  const setup = yield* prepare(mode)
  const fs = yield* FileSystem.FileSystem

  // Wait for Kore's local egress proxy (:41987) before spawning opencode-cli.exe so WARP/Tor actually carries traffic.
  const proxy = yield* Effect.promise(() => ensureKoreProxyReady(10_000))
  const proxyEnv = proxy.useProxy ? buildKoreProxyEnv(proxy.proxyUrl) : undefined

  // If an existing opencode-cli.exe is registered without matching Kore proxy env, stop it cleanly so Service.ensure
  // spawns a fresh one with HTTP_PROXY/HTTPS_PROXY pointing at 127.0.0.1:41987.
  const existingPid = yield* fs.readFileString(setup.file ?? setup.client.fallback()).pipe(
    Effect.map(
      (text) => Option.getOrUndefined(Schema.decodeUnknownOption(Schema.fromJsonString(RegisteredService))(text))?.pid,
    ),
    Effect.orElseSucceed(() => undefined),
  )
  const marker = readServiceProxyMarker()
  const desiredProxyUrl = proxy.useProxy ? proxy.proxyUrl : ""
  if (
    existingPid &&
    (!marker || marker.pid !== existingPid || marker.proxyUrl !== desiredProxyUrl)
  ) {
    yield* Effect.logInfo("replacing CLI service to apply Kore egress proxy", {
      existingPid,
      desiredProxyUrl,
      mode: proxy.mode,
    })
    yield* Effect.tryPromise(() => setup.client.Service.stop({ file: setup.file, pty: "handoff" })).pipe(
      Effect.catch(() => Effect.void),
    )
  }

  const run = (version = setup.version) =>
    setup.client.Service.ensure({
      file: setup.file,
      version,
      // A fixed port makes a second contender fail to bind and back off; port 0 never collides, so two
      // services could boot against the same database.
      command: [
        ...setup.cli.command,
        "serve",
        "--service",
        ...(setup.isolated ? ["--hostname", "0.0.0.0", "--port", String(0x0c0c)] : []),
      ],
      env: proxyEnv,
      onStart: (reason, previousVersion) =>
        runFork(
          Effect.logInfo("v2 CLI background service starting", {
            reason,
            previousVersion,
            koreProxy: desiredProxyUrl || "direct",
          }),
        ),
    })

  const service = yield* Effect.tryPromise(() =>
    run().catch((error) => {
      if (!shouldRetryEnsure(setup.version, error instanceof Error ? error.message : String(error))) throw error

      return run(setup.cli.version)
    }),
  )

  const ready = yield* adopt(setup, service, false)
  if (ready.runningPid) {
    writeServiceProxyMarker(ready.runningPid, desiredProxyUrl)
  }

  // Only packaged and isolated builds run a staged copy; any other binary sits in the source tree.
  // Keep both the bundled stage and the running server's stage so its executable stays on disk. This runs only
  // once `Service.ensure` settled which server runs, never for a probed one it may still replace.
  if (mode === "initial" && (app.isPackaged || setup.isolated) && setup.cli.binary && ready.runningVersion)
    runFork(
      cleanStages(setup.cli.binary, { keep: keptStages(setup.cli.version, ready.runningVersion) }).pipe(
        Effect.catch((error) => Effect.logError("failed to clean staged v2 CLIs", { error })),
      ),
    )

  return ready.credentials
})

const stop = Effect.fn("BackgroundService.stop")(function* () {
  const path = yield* Path.Path
  const reuse = !app.isPackaged && process.env.OPENCODE_DESKTOP_REUSE_SERVER === "1"

  // A reused development server belongs to whoever started it.
  if (reuse) return
  const client = yield* Effect.promise(() => import("@opencode/client/service"))
  yield* Effect.logInfo("stopping v2 background service on quit")
  yield* Effect.tryPromise(() => client.Service.stop({ file: serviceFile(path, false), pty: "clear" })).pipe(
    Effect.catch((error) => Effect.logError("failed to stop v2 background service on quit", { error })),
  )
})

const prepare = Effect.fn("BackgroundService.prepare")(function* (mode: BackgroundServiceMachine.ConnectMode) {
  yield* Effect.logInfo("starting v2 background service")
  const path = yield* Path.Path
  const desktopCli = yield* DesktopCli.Service
  const reuse = !app.isPackaged && process.env.OPENCODE_DESKTOP_REUSE_SERVER === "1"
  const isolated = !app.isPackaged && !reuse && process.env.OPENCODE_DESKTOP_ISOLATED_SERVER === "1"
  const cli = yield* desktopCli.resolve
  const version = reuse ? undefined : serviceVersion({ channel: CHANNEL, isolated, mode, version: cli.version })

  if (isolated) process.env.XDG_STATE_HOME = app.getPath("userData")
  const client = yield* Effect.promise(() => import("@opencode/client/service"))

  const file = serviceFile(path, reuse)

  return { cli, client, file, isolated, version }
})

function serviceFile(path: Path.Path, reuse: boolean) {
  if (reuse) return process.env.OPENCODE_DESKTOP_REUSE_SERVICE_FILE || undefined

  return process.env.OPENCODE_DESKTOP_SERVER_CHANNEL === "local"
    ? path.join(
        process.env.XDG_STATE_HOME ?? path.join(app.getPath("home"), ".local", "state"),
        "opencode",
        "service-local.json",
      )
    : undefined
}

const adopt = Effect.fn("BackgroundService.adopt")(function* (
  setup: Effect.Success<ReturnType<typeof prepare>>,
  service: Endpoint,
  probed: boolean,
) {
  const fs = yield* FileSystem.FileSystem

  if (service.auth?.type !== "basic") throw new Error("V2 CLI background service did not provide authentication")
  const url = new URL(service.url)

  if (url.hostname === "0.0.0.0") url.hostname = "127.0.0.1"

  const registered = yield* fs.readFileString(setup.file ?? setup.client.fallback()).pipe(
    Effect.map((text) => Option.getOrUndefined(Schema.decodeUnknownOption(Schema.fromJsonString(RegisteredService))(text))),
    Effect.orElseSucceed(() => undefined),
  )
  const runningVersion = registered?.version
  const runningPid = registered?.pid

  yield* Effect.logInfo("v2 CLI background service ready", {
    version: setup.version,
    runningVersion,
    runningPid,
    probed,
    ...endpoint(url.origin),
  })

  return {
    credentials: { url: url.origin, password: service.auth.password } satisfies SidecarCredentials.Data,
    runningVersion,
    runningPid,
  }
})

function endpoint(url: string | undefined) {
  if (!url || !URL.canParse(url)) return {}
  const parsed = new URL(url)

  return { url, hostname: parsed.hostname, port: parsed.port }
}
