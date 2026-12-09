# kore-relay

Watches for a provider usage limit reported by the Kore app, rotates the public IP through the Kore daemon, waits
until the IP has actually changed, then hands the pending work to Antigravity and exits.

The app side of the hook is `packages/app/src/kore/relay.ts`: when the limit detector matches, it posts
`{ reason, token }` to `http://127.0.0.1:47821/limit` and waits 1.5 s. If the relay answers, the relay owns the
rotation; if the connection is refused, the app rotates the daemon itself as before. No relay running means no
change in behaviour.

## Run

```bash
bun kore-relay/src/index.ts            # rotate + hand off to Antigravity, exit when done
bun kore-relay/src/index.ts --dry-run  # log what it would paste, touch no window
bun kore-relay/src/index.ts --handoff none
```

The relay exits 0 when the job was handed off and 2 when it gave up or was stopped. It exits after the queue drains;
pass `--no-exit-when-idle` to keep it serving.

## Handoff

`--handoff antigravity` finds a process whose main window title matches `--window-title` (default
`antigravity`, case-insensitive regex), brings it to the foreground, verifies it is focused, pastes the prompt and
presses Enter. The text goes through a temp file, never through PowerShell string interpolation.

This is keyboard theatre, not an integration: it needs the app already open, it takes focus, and a window whose
title matches the regex but is not the right document would receive the prompt. Keep `--window-title` specific to
the project, and use `--dry-run` first. If Antigravity ever grows a CLI or a local API, replace `handoff.ts` and
leave the rest alone.

## Budget

`--max-attempts` (default 6) caps rotations per job, and every rotation has `--rotate-timeout-ms` (default 90 s)
to change the IP. A run that spends the budget without a new IP reports `gave-up` and exits 2 instead of retrying
forever; a provider limit that is account-scoped, not IP-scoped, is exactly that case. A rotation attempt is
rejected before generation, so failed attempts consume no tokens; the tokens burn when a request passes and the
agent keeps working.

## Stop

- `POST /stop` to the relay, Ctrl+C, or `--stop-file <path>` checked every loop iteration.
- `GET /status` reports phase, job, attempt, baseline IP and current IP.
- `GET /health` for a liveness probe.

## Flags

Run `bun kore-relay/src/index.ts --help` for the full list. Config also loads from `--config <file.json>`, and
`KORE_TOKEN` seeds the daemon token; the app overrides it with the token it already holds.

## Layout

- `src/machine.ts` - the pure state machine (`transition`), tested in `test/machine.test.ts`.
- `src/index.ts` - driver: queue, timers, rotation, handoff, shutdown.
- `src/daemon.ts` - Kore daemon `/api/status` and `/api/rotate` client.
- `src/handoff.ts` - Antigravity window focus + paste.
- `src/server.ts` - the HTTP surface the app posts to.
- `src/config.ts`, `src/log.ts` - flags, JSON config, logging.
