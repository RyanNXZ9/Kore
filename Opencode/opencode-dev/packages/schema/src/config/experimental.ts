export * as ConfigExperimental from "./experimental.js"

import { Record, Schema } from "effect"
import { Machine } from "../machine.js"
import { NonNegativeInt, PositiveInt, optional } from "../schema.js"
import { ConfigFlag } from "./flag.js"
import { ConfigModel } from "./model.js"
import { ConfigPolicy } from "./policy.js"

const Port = Schema.Int.check(Schema.isGreaterThan(0)).check(Schema.isLessThanOrEqualTo(65535))

// Shared by every structured rotation: they all can check that the address block really changed before the fallback runs.
const Shared = {
  verify: Schema.Boolean.pipe(optional).annotate({
    description: "Check that the address the provider sees really changed. Defaults to true.",
  }),
  trace: Schema.String.pipe(optional).annotate({
    description:
      "Address echo read for the check. Defaults to https://opencode.ai/cdn-cgi/trace, the host model traffic goes to.",
  }),
  timeout: Schema.DurationFromString.pipe(optional).annotate({
    description: "How long to wait for the new address. Defaults to 90 seconds.",
  }),
  attempts: PositiveInt.pipe(optional).annotate({
    description: "Rotation attempts when the provider hands back the same address block. Defaults to 2.",
  }),
}

const RotateCommand = Schema.Struct({
  mode: Schema.Literal("command"),
  command: Schema.String.annotate({
    description: "Shell command that rotates the egress, for example a script that reconnects a VPN.",
  }),
}).annotate({ identifier: "Config.FallbackRotateCommand" })

const RotateWarp = Schema.Struct({
  mode: Schema.Literal("warp"),
  ...Shared,
  cli: Schema.String.pipe(optional).annotate({
    description:
      "Path to warp-cli. Defaults to OPENCODE_WARP_BIN, OUC_WARP_BIN, PATH, then Cloudflare WARP's install directory.",
  }),
  scope: Schema.Literals(["isolated", "tun"]).pipe(optional).annotate({
    description:
      'WARP scope. "isolated" routes only this process through WARP\'s local proxy, "tun" routes the whole machine. Defaults to "isolated".',
  }),
  protocol: Schema.Literals(["masque", "wireguard"]).pipe(optional).annotate({
    description: 'Tunnel protocol. Defaults to "masque" for isolated and "wireguard" for tun.',
  }),
  proxyPort: Port.pipe(optional).annotate({
    description: "WARP's local proxy port in isolated scope. Defaults to 40000.",
  }),
  acceptTos: Schema.Boolean.pipe(optional).annotate({
    description: "Pass --accept-tos to warp-cli. Defaults to true.",
  }),
  register: Schema.Boolean.pipe(optional).annotate({
    description: "Register a fresh WARP client when warp-cli reports a missing registration. Defaults to true.",
  }),
}).annotate({ identifier: "Config.FallbackRotateWarp" })

const RotateTor = Schema.Struct({
  mode: Schema.Literal("tor"),
  ...Shared,
  host: Schema.String.pipe(optional).annotate({ description: "Tor host. Defaults to 127.0.0.1." }),
  controlPort: Port.pipe(optional).annotate({
    description: "Tor control port. Defaults to 9051, then 9151 (Tor Browser).",
  }),
  socksPort: Port.pipe(optional).annotate({
    description: "Tor SOCKS port used for routing and for the check. Defaults to 9050, then 9150.",
  }),
  password: Schema.String.pipe(optional).annotate({
    description: 'Control port password. Omit for the default cookie-less login (AUTHENTICATE "").',
  }),
  launch: Schema.String.pipe(optional).annotate({
    description: "Shell command run when the SOCKS port is closed, for example to start Tor Browser or tor.exe.",
  }),
}).annotate({ identifier: "Config.FallbackRotateTor" })

const Rotate = Schema.Union([Schema.String, RotateCommand, RotateWarp, RotateTor]).annotate({
  identifier: "Config.FallbackRotate",
})

export class Info extends Schema.Class<Info>("ConfigExperimental.Info")({
  portable_shell_scanner: Schema.Boolean.pipe(optional).annotate({
    description: "Deprecated: the built-in shell permission scanner is now always enabled.",
  }),
  codemode_vm: Schema.Boolean.pipe(optional).annotate({
    description: "Deprecated: ignored because Code Mode always runs on the VM.",
  }),
  all_flags: Schema.Boolean.pipe(optional).annotate({
    description:
      "Enable all flags except opt-in-only flags on any build channel, like OPENCODE_FLAGS=all. Per-flag config settings take precedence over all_flags; false leaves the build defaults in effect.",
  }),
  ...Record.map(ConfigFlag.registry, (description, key) =>
    Schema.Boolean.pipe(optional).annotate({
      description:
        ConfigFlag.optInOnly.has(key) || ConfigFlag.localOnly.has(key)
          ? description
          : `${description} Defaults to on in local and dev builds and off in releases.`,
    }),
  ),
  video_generate: Schema.Union([
    Schema.Boolean,
    Schema.Struct({
      model: ConfigModel.Selection.pipe(optional).annotate({
        description:
          "Default model for the generate_video tool when the agent doesn't choose one, as providerID/modelID. Falls back to automatic selection when it isn't available.",
      }),
    }),
  ])
    .pipe(optional)
    .annotate({
      description:
        "Settings for the generate_video tool, which is offered while a connected provider has a video model.",
    }),
  part_rows: Schema.Boolean.pipe(optional).annotate({
    description:
      "Write each assistant part as its own session_part row instead of rewriting the whole message on every event. Defaults to true; set false to fall back to whole-message writes.",
  }),
  image_generate: Schema.Union([
    Schema.Boolean,
    Schema.Struct({
      model: ConfigModel.Selection.pipe(optional).annotate({
        description:
          "Default model for the generate_image tool when the agent doesn't choose one, as providerID/modelID. Falls back to automatic selection when it isn't available.",
      }),
    }),
  ])
    .pipe(optional)
    .annotate({
      description:
        "Settings for the generate_image tool, which is offered while a connected provider has an image model.",
    }),
  subagent_depth: NonNegativeInt.pipe(optional).annotate({
    description: "Maximum subagent nesting depth. Defaults to 1.",
  }),
  location_idle_timeout: Schema.Union([Schema.DurationFromString, Schema.Literal(false)])
    .pipe(optional)
    .annotate({
      description:
        'How long a location can go without session activity before its services are unloaded. Running sessions and background jobs keep a location loaded. Set to false to never unload (default: "60 minutes")',
    }),
  machine_relays: Schema.Union([Schema.Array(Machine.RelayUrl), Schema.Literal(false)])
    .pipe(optional)
    .annotate({
      description:
        "Iroh relay server URLs (`http://` or `https://`) for machine connections. Omit to use n0's public relays, set to `false` or `[]` to disable relays (direct UDP only), or provide one or more custom relay URLs. Changes take effect on server restart.",
    }),
  policies: ConfigPolicy.Info.pipe(Schema.Array, optional).annotate({
    description: "Deprecated: use top-level policies. Ordered policies controlling access to configured resources",
  }),
  fallback: Schema.Struct({
    models: Schema.Array(ConfigModel.Selection).annotate({
      description:
        "Ordered models to try when the selected model is rate limited, out of quota, or rejects its credentials, as providerID/modelID.",
    }),
    rotate: Rotate.pipe(optional).annotate({
      description:
        'Egress rotation run before each fallback attempt. A string is a shell command; an object rotates WARP or Tor itself and checks that the address block changed. Isolated WARP and Tor also route this process\'s model traffic through the rotated exit.',
    }),
  })
    .pipe(optional)
    .annotate({
      description:
        "Automatic model fallback after the selected model fails. Opt-in: nothing happens until models are listed.",
    }),
}) {}
