export type RelayServerPhase = "idle" | "watching" | "handing" | "done" | "gave-up"

export interface RelayLiveSnapshot {
  running: boolean
  available?: boolean
  error?: string
  pid?: number
  port?: number
  phase?: RelayServerPhase
  lastPhase?: RelayServerPhase | null
  queued?: number
  job?: { id?: string; reason?: string; prompt?: string } | null
  attempt?: number
  baseIp?: string | null
  currentIp?: string | null
  ip?: string | null
  reason?: string | null
  handoff?: string
  windowTitle?: string
  dryRun?: boolean
  maxAttempts?: number
  rotateTimeoutMs?: number
}

export type RelayUiState =
  | { kind: "off"; snapshot: null; detail: string }
  | { kind: "starting"; snapshot: RelayLiveSnapshot | null; detail: string }
  | { kind: "unavailable"; snapshot: null; detail: string }
  | { kind: "idle"; snapshot: RelayLiveSnapshot; detail: string }
  | { kind: "running"; snapshot: RelayLiveSnapshot; detail: string }
  | { kind: "done"; snapshot: RelayLiveSnapshot; detail: string }
  | { kind: "gave-up"; snapshot: RelayLiveSnapshot; detail: string }

export type RelayUiEvent =
  | { type: "start-requested" }
  | { type: "stop-completed" }
  | { type: "start-failed"; error: string; detail?: string }
  | { type: "snapshot"; data: RelayLiveSnapshot }
  | { type: "bridge-missing" }

export const INITIAL_RELAY_UI_STATE: RelayUiState = {
  kind: "off",
  snapshot: null,
  detail: "",
}

export function transitionRelayUi(state: RelayUiState, event: RelayUiEvent): RelayUiState {
  switch (event.type) {
    case "start-requested":
      return {
        kind: "starting",
        snapshot: state.snapshot,
        detail: "Iniciando processo do relay…",
      }

    case "stop-completed":
      return {
        kind: "off",
        snapshot: null,
        detail: "",
      }

    case "bridge-missing":
      return {
        kind: "unavailable",
        snapshot: null,
        detail: "Ponte nativa Electron indisponível neste ambiente.",
      }

    case "start-failed": {
      if (event.error === "relay_unavailable") {
        return {
          kind: "unavailable",
          snapshot: null,
          detail: event.detail || "Bun ou kore-relay não encontrados nesta instalação.",
        }
      }
      return {
        kind: "off",
        snapshot: null,
        detail: event.detail || event.error || "Falha ao iniciar o relay.",
      }
    }

    case "snapshot": {
      const snap = event.data
      if (snap.available === false || snap.error === "relay_unavailable") {
        return {
          kind: "unavailable",
          snapshot: null,
          detail: "Bun ou kore-relay não encontrados nesta instalação.",
        }
      }
      if (!snap.running) {
        if (state.kind === "starting") return state
        return {
          kind: "off",
          snapshot: null,
          detail: "",
        }
      }

      const phase = snap.phase ?? "idle"
      if (phase === "watching" || phase === "handing") {
        return {
          kind: "running",
          snapshot: snap,
          detail: phase === "handing" ? "Entregando prompt na janela alvo…" : "Girando IP e aguardando estabilização…",
        }
      }

      if (phase === "done" || (phase === "idle" && snap.lastPhase === "done")) {
        return {
          kind: "done",
          snapshot: snap,
          detail: snap.reason || "Handoff concluído.",
        }
      }

      if (phase === "gave-up" || (phase === "idle" && snap.lastPhase === "gave-up")) {
        return {
          kind: "gave-up",
          snapshot: snap,
          detail: formatGiveUpReason(snap.reason),
        }
      }

      return {
        kind: "idle",
        snapshot: snap,
        detail: "",
      }
    }
  }
}

export function formatGiveUpReason(reason?: string | null): string {
  switch (reason) {
    case "account-scoped":
      return "Limite aparente de conta (dois 429 após IPs distintos)."
    case "crash-recovery":
      return "Recuperado após reinício durante entrega — handoff não repetido."
    case "window-missing":
      return "Janela alvo não encontrada."
    case "budget-exhausted":
      return "Orçamento de tentativas esgotado sem novo IP."
    case "stopped":
      return "Interrompido manualmente."
    default:
      return reason ? `Desistiu (${reason}).` : "Desistiu sem conseguir concluir."
  }
}

export function relayPhaseLabel(state: RelayUiState): string {
  switch (state.kind) {
    case "off":
      return "Desligado"
    case "starting":
      return "Subindo"
    case "unavailable":
      return "Relay ausente"
    case "idle":
      return "Ativo (sem job)"
    case "running":
      return state.snapshot.phase === "handing" ? "Entregando" : "Girando IP"
    case "done":
      return "Entregue"
    case "gave-up":
      return "Desistiu"
  }
}

export function isRelayActive(state: RelayUiState): boolean {
  return state.kind === "idle" || state.kind === "running" || state.kind === "done" || state.kind === "gave-up"
}
