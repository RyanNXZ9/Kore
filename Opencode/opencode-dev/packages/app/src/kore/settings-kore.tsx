import { createMemo, createSignal, For, onCleanup, onMount, Show, type Component } from "solid-js"
import { createStore } from "solid-js/store"
import { Button } from "@opencode/ui/button"
import { Loader } from "@opencode/ui/loader"
import { Select } from "@opencode/ui/select"
import { Switch } from "@opencode/ui/switch"
import { TextInput } from "@opencode/ui/text-input"
import { SettingsList } from "@/settings/list"
import { SettingsRow } from "@/settings/row"
import {
  ensureKoreDaemon,
  formatKoreTokens,
  getKoreBridge,
  koreApi,
  readKoreUsage,
  updateKoreVisual,
  useKoreVisual,
  type KoreRelayConfig,
  type KoreRelayHandoff,
  type KoreStatusResponse,
  type KoreUsageHeatCell,
  type KoreUsageStats,
  type KoreUsageView,
} from "./api"
import {
  INITIAL_RELAY_UI_STATE,
  isRelayActive,
  relayPhaseLabel,
  transitionRelayUi,
  type RelayLiveSnapshot,
  type RelayUiEvent,
  type RelayUiState,
} from "./relay-machine"
import "@/settings/settings.css"
import "./settings-kore.css"
import { openKoreTutorial } from "./tutorial"

const EGRESS_MODES = [
  { id: "warp", label: "WARP" },
  { id: "tor", label: "Tor" },
  { id: "custom", label: "Proxy Custom" },
  { id: "vpn", label: "VPN" },
  { id: "clean", label: "Clean" },
] as const

const WARP_SCOPE_OPTIONS = [
  { value: "isolated", label: "Isolado (somente Kore)" },
  { value: "system", label: "Sistema inteiro (VPN global)" },
] as const

const PERSONA_OPTIONS = [
  { value: "", label: "Nenhuma" },
  { value: "active", label: "Ativa (AGENTS.md)" },
  { value: "preset", label: "Preset Original" },
] as const

const RELAY_HANDOFF_OPTIONS: readonly { value: KoreRelayHandoff; label: string }[] = [
  { value: "none", label: "Nenhum (somente girar IP)" },
  { value: "antigravity", label: "Antigravity (colar na janela)" },
] as const

const USAGE_DAYS = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"] as const

/** Groups heatmap cells into 12 Monday-first week columns ending on the newest day. */
function buildUsageWeeks(cells: KoreUsageHeatCell[], count = 12): (KoreUsageHeatCell | null)[][] {
  if (cells.length === 0) return []
  const byDate = new Map(cells.map((cell) => [cell.date, cell]))
  const dates = cells.map((cell) => cell.date).sort()
  const last = new Date(`${dates[dates.length - 1]}T00:00:00Z`)
  if (Number.isNaN(last.getTime())) return []
  const mondayOffset = (last.getUTCDay() + 6) % 7
  const lastMonday = last.getTime() - mondayOffset * 86_400_000
  const weeks: (KoreUsageHeatCell | null)[][] = []
  for (let w = count - 1; w >= 0; w--) {
    const weekStart = lastMonday - w * 7 * 86_400_000
    const week: (KoreUsageHeatCell | null)[] = []
    for (let d = 0; d < 7; d++) {
      const key = new Date(weekStart + d * 86_400_000).toISOString().slice(0, 10)
      week.push(byDate.get(key) ?? null)
    }
    weeks.push(week)
  }
  return weeks
}

const KoreUsagePanel: Component<{ view: KoreUsageView }> = (props) => {
  const totals = () => props.view.totals
  const weeks = createMemo(() => buildUsageWeeks(props.view.heatmap))
  const maxDay = createMemo(() => Math.max(1, ...props.view.heatmap.map((cell) => cell.tokens)))
  const models = createMemo(() => [...props.view.models].sort((a, b) => b.total - a.total).slice(0, 6))
  const hasData = () => props.view.available && totals().total > 0

  const tiles = () => [
    { label: "Entrada", value: formatKoreTokens(totals().input) },
    { label: "Saída", value: formatKoreTokens(totals().output) },
    { label: "Raciocínio", value: formatKoreTokens(totals().reasoning) },
    { label: "Cache lido", value: formatKoreTokens(totals().cache_read) },
    { label: "Cache escrito", value: formatKoreTokens(totals().cache_write) },
    { label: "Hoje", value: formatKoreTokens(totals().today_tokens) },
    { label: "Semana", value: formatKoreTokens(totals().week_tokens) },
    { label: "Sessões", value: String(totals().sessions) },
    { label: "Mensagens", value: String(totals().messages) },
    { label: "Livros", value: totals().books.toFixed(1) },
  ]

  const meters = () => [
    {
      label: "Cache hit",
      value: `${totals().cache_hit_pct.toFixed(1)}%`,
      hint: `${formatKoreTokens(totals().cache_read)} lidos`,
    },
    { label: "TPS médio", value: totals().avg_tps.toFixed(1), hint: "tokens/s" },
    { label: "TTFT médio", value: `${Math.round(totals().avg_ttft_ms)} ms`, hint: "primeira resposta" },
  ]

  return (
    <div class="settings-section">
      <h3 class="settings-section-title">Uso &amp; Tokens</h3>
      <div class="kore-usage-card">
        <Show
          when={hasData()}
          fallback={
            <div class="kore-usage-empty">
              {props.view.note ||
                "Ainda sem dados de uso. As estatísticas aparecem depois que o OpenCode processar mensagens com o serviço Kore conectado."}
            </div>
          }
        >
          <div class="kore-usage-hero">
            <div class="kore-usage-hero-main">
              <span class="kore-usage-hero-value">{formatKoreTokens(totals().total)}</span>
              <span class="kore-usage-hero-label">tokens processados</span>
            </div>
            <div class="kore-usage-hero-side">
              <span class="kore-usage-streak-pill" title="Dias consecutivos com uso">
                Streak {props.view.streak.current} dia(s)
              </span>
              <span class="kore-usage-hero-hint">
                Recorde {props.view.streak.best} · {props.view.streak.active_days} dia(s) ativos
              </span>
            </div>
          </div>

          <div class="kore-usage-tiles">
            <For each={tiles()}>
              {(tile) => (
                <div class="kore-usage-tile">
                  <span class="kore-usage-tile-label">{tile.label}</span>
                  <span class="kore-usage-tile-value">{tile.value}</span>
                </div>
              )}
            </For>
          </div>

          <div class="kore-usage-meters">
            <For each={meters()}>
              {(meter) => (
                <div class="kore-usage-meter">
                  <span class="kore-usage-meter-label">{meter.label}</span>
                  <span class="kore-usage-meter-value">{meter.value}</span>
                  <span class="kore-usage-meter-hint">{meter.hint}</span>
                </div>
              )}
            </For>
          </div>

          <Show when={models().length > 0}>
            <div class="kore-usage-models">
              <span class="kore-usage-block-title">Modelos mais usados</span>
              <For each={models()}>
                {(model) => (
                  <div class="kore-usage-model-row">
                    <span class="kore-usage-model-name" title={`${model.provider}/${model.id}`}>
                      {model.id}
                    </span>
                    <span class="kore-usage-model-bar">
                      <i style={{ width: `${Math.max(2, Math.min(100, model.pct))}%` }} />
                    </span>
                    <span class="kore-usage-model-total">{formatKoreTokens(model.total)}</span>
                  </div>
                )}
              </For>
            </div>
          </Show>

          <Show when={weeks().length > 0}>
            <div class="kore-usage-heat">
              <span class="kore-usage-block-title">Últimas 12 semanas</span>
              <div class="kore-usage-heat-body">
                <div class="kore-usage-heat-days">
                  <For each={USAGE_DAYS}>{(day) => <span>{day}</span>}</For>
                </div>
                <div class="kore-usage-heat-weeks">
                  <For each={weeks()}>
                    {(week) => (
                      <div class="kore-usage-heat-week">
                        <For each={week}>
                          {(cell) => (
                            <span
                              class="kore-usage-heat-cell"
                              data-level={cell ? cell.level : 0}
                              title={
                                cell
                                  ? `${cell.date} · ${formatKoreTokens(cell.tokens)} tokens · ${cell.messages} msg`
                                  : ""
                              }
                              style={
                                cell ? { opacity: String(0.3 + 0.7 * Math.min(1, cell.tokens / maxDay())) } : undefined
                              }
                            />
                          )}
                        </For>
                      </div>
                    )}
                  </For>
                </div>
              </div>
            </div>
          </Show>
        </Show>
      </div>
    </div>
  )
}

export const SettingsKore: Component = () => {
  const [section, setSection] = createSignal("usage")
  const sections = [
    { id: "usage", label: "Uso e tokens" },
    { id: "network", label: "Rede" },
    { id: "relay", label: "Relay" },
    { id: "prompt", label: "Instruções do chat" },
    { id: "gateway", label: "Gateway" },
    { id: "diagnostics", label: "Diagnóstico" },
  ]
  const visual = useKoreVisual()

  const [status, setStatus] = createSignal<KoreStatusResponse | null>(null)
  const [usage, setUsage] = createSignal<KoreUsageStats | null>(null)
  const [daemonOnline, setDaemonOnline] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const [notice, setNotice] = createSignal("")
  const [customProxy, setCustomProxy] = createSignal("127.0.0.1:10808")

  const [logsText, setLogsText] = createSignal("")
  const [showLogs, setShowLogs] = createSignal(false)

  const [jbEnabled, setJbEnabled] = createSignal(true)
  const [jbText, setJbText] = createSignal("")
  const [jbPath, setJbPath] = createSignal("")
  const [jbExpanded, setJbExpanded] = createSignal(false)
  const [jbBusy, setJbBusy] = createSignal(false)
  const [jbFeedback, setJbFeedback] = createSignal("")

  const loadJbStatus = async () => {
    const bridge = getKoreBridge()
    if (!bridge?.jbStatus) return
    try {
      const res = await bridge.jbStatus()
      setJbEnabled(res.enabled)
      setJbText(res.text)
      setJbPath(res.path)
    } catch {
      // ignore if native bridge unavailable
    }
  }

  const toggleJb = async (checked: boolean) => {
    const bridge = getKoreBridge()
    if (!bridge?.jbSet) return
    setJbBusy(true)
    setJbFeedback("")
    try {
      const res = await bridge.jbSet({ enabled: checked })
      setJbEnabled(res.enabled)
      setJbText(res.text)
      setJbPath(res.path)
      setJbFeedback(res.enabled ? "JB padrão ativo no chat." : "JB padrão desativado.")
    } catch (err) {
      setJbFeedback(err instanceof Error ? err.message : "Falha ao atualizar JB.")
    } finally {
      setJbBusy(false)
    }
  }

  const saveJbText = async () => {
    const bridge = getKoreBridge()
    if (!bridge?.jbSet) return
    setJbBusy(true)
    setJbFeedback("")
    try {
      const res = await bridge.jbSet({ enabled: jbEnabled(), text: jbText() })
      setJbEnabled(res.enabled)
      setJbText(res.text)
      setJbFeedback("Instrução JB salva em AGENTS.md.")
    } catch (err) {
      setJbFeedback(err instanceof Error ? err.message : "Falha ao salvar JB.")
    } finally {
      setJbBusy(false)
    }
  }

  const resetJbDefault = async () => {
    const bridge = getKoreBridge()
    if (!bridge?.jbReset) return
    setJbBusy(true)
    setJbFeedback("")
    try {
      const res = await bridge.jbReset()
      setJbEnabled(res.enabled)
      setJbText(res.text)
      setJbPath(res.path)
      setJbFeedback("JB padrão restaurado e ativado.")
    } catch (err) {
      setJbFeedback(err instanceof Error ? err.message : "Falha ao restaurar JB padrão.")
    } finally {
      setJbBusy(false)
    }
  }

  const [relayStore, setRelayStore] = createStore<{
    ui: RelayUiState
    testing: boolean
    preview: string
    previewTitle: string
  }>({
    ui: INITIAL_RELAY_UI_STATE,
    testing: false,
    preview: "",
    previewTitle: "",
  })

  let relayPanelEl: HTMLDivElement | undefined
  let relayPanelVisible = true

  const dispatchRelay = (event: RelayUiEvent) => {
    setRelayStore("ui", (prev) => transitionRelayUi(prev, event))
  }

  const relayCfg = () => visual().relay

  const patchRelayConfig = (patch: Partial<KoreRelayConfig>) => {
    updateKoreVisual({ relay: { ...relayCfg(), ...patch } })
  }

  const pollRelayStatus = async () => {
    const port = relayCfg().port
    const bridge = getKoreBridge()
    if (bridge?.relayStatus) {
      try {
        const data = (await bridge.relayStatus(port)) as unknown as RelayLiveSnapshot
        dispatchRelay({ type: "snapshot", data })
      } catch {
        dispatchRelay({ type: "snapshot", data: { running: false } })
      }
      return
    }
    try {
      const res = await fetch(`http://127.0.0.1:${port}/status`, {
        signal: AbortSignal.timeout(1500),
      })
      if (!res.ok) {
        dispatchRelay({ type: "snapshot", data: { running: false } })
        return
      }
      const raw = (await res.json()) as Record<string, unknown>
      dispatchRelay({
        type: "snapshot",
        data: { ...(raw as unknown as RelayLiveSnapshot), running: true, available: true },
      })
    } catch {
      dispatchRelay({ type: "bridge-missing" })
    }
  }

  const startRelayProcess = async () => {
    const bridge = getKoreBridge()
    if (!bridge?.relayStart) {
      dispatchRelay({ type: "bridge-missing" })
      return
    }
    dispatchRelay({ type: "start-requested" })
    const res = await bridge.relayStart(relayCfg())
    if (!res.ok) {
      dispatchRelay({ type: "start-failed", error: res.error || "start_failed", detail: res.detail })
      return
    }
    await pollRelayStatus()
  }

  const stopRelayProcess = async () => {
    const bridge = getKoreBridge()
    if (!bridge?.relayStop) {
      dispatchRelay({ type: "bridge-missing" })
      return
    }
    await bridge.relayStop(relayCfg().port)
    dispatchRelay({ type: "stop-completed" })
  }

  const restartRelayProcess = async () => {
    const bridge = getKoreBridge()
    if (!bridge?.relayRestart) {
      dispatchRelay({ type: "bridge-missing" })
      return
    }
    dispatchRelay({ type: "start-requested" })
    const res = await bridge.relayRestart(relayCfg())
    if (!res.ok) {
      dispatchRelay({ type: "start-failed", error: res.error || "restart_failed", detail: res.detail })
      return
    }
    await pollRelayStatus()
  }

  const toggleRelayEnabled = async (checked: boolean) => {
    patchRelayConfig({ enabled: checked })
    if (checked) {
      await startRelayProcess()
    } else {
      await stopRelayProcess()
    }
  }

  const testRelayHandoff = async () => {
    const bridge = getKoreBridge()
    if (!bridge?.relayTestHandoff) {
      setRelayStore({
        preview: "Ponte nativa indisponível para testar handoff.",
        previewTitle: "",
      })
      return
    }
    setRelayStore("testing", true)
    try {
      const cfg = relayCfg()
      const res = await bridge.relayTestHandoff({
        port: cfg.port,
        reason: "teste-manual",
        windowTitle: cfg.windowTitle,
        handoff: cfg.handoff,
      })
      setRelayStore({
        preview: res.text || "Sem texto gerado.",
        previewTitle: res.windowTitle || cfg.windowTitle,
      })
    } catch (err) {
      setRelayStore({
        preview: err instanceof Error ? err.message : String(err),
        previewTitle: "",
      })
    } finally {
      setRelayStore("testing", false)
    }
  }

  const refreshStatus = async (force = false) => {
    try {
      const res = await koreApi<KoreStatusResponse>(`/api/status${force ? "?refresh=1" : ""}`)
      setStatus(res)
      setDaemonOnline(true)
      if (res.network?.custom_proxy) setCustomProxy(res.network.custom_proxy)
      koreApi<KoreUsageStats>(`/usage/stats${force ? "?force=1" : ""}`)
        .then((u) => setUsage(u))
        .catch(() => {})
    } catch {
      setDaemonOnline(false)
    }
  }

  const updateSettingsOption = async (patch: Record<string, unknown>) => {
    try {
      await koreApi("/api/settings", { method: "POST", body: patch })
      await refreshStatus(false)
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }

  const startDaemon = async () => {
    setBusy(true)
    setNotice("Iniciando serviço Kore…")
    try {
      const res = await ensureKoreDaemon()
      if (res.ok) {
        setNotice("Serviço Kore conectado.")
        await refreshStatus(true)
      } else {
        setNotice(res.error || "Não foi possível iniciar o serviço Kore.")
      }
    } finally {
      setBusy(false)
    }
  }

  onMount(() => {
    void (async () => {
      await refreshStatus(false)
      if (!daemonOnline()) {
        const auto = await ensureKoreDaemon()
        if (auto.ok) await refreshStatus(true)
      }
    })()
    const id = window.setInterval(() => {
      if (!document.hidden) void refreshStatus(false)
    }, 10000)

    void loadJbStatus()
    void pollRelayStatus()
    const relayTimer = window.setInterval(() => {
      if (!document.hidden && relayPanelVisible) void pollRelayStatus()
    }, 2000)

    const onVis = () => {
      if (!document.hidden && relayPanelVisible) void pollRelayStatus()
    }
    document.addEventListener("visibilitychange", onVis)

    let io: IntersectionObserver | undefined
    if (relayPanelEl && typeof IntersectionObserver !== "undefined") {
      io = new IntersectionObserver((entries) => {
        const entry = entries[0]
        relayPanelVisible = Boolean(entry?.isIntersecting)
        if (relayPanelVisible && !document.hidden) void pollRelayStatus()
      })
      io.observe(relayPanelEl)
    }

    onCleanup(() => {
      window.clearInterval(id)
      window.clearInterval(relayTimer)
      document.removeEventListener("visibilitychange", onVis)
      io?.disconnect()
    })
  })

  const rotateIp = async () => {
    setBusy(true)
    const oldIp = net()?.public_ip || ""
    const t0 = Date.now()
    setNotice("Rotacionando IP de saída…")
    try {
      const res = await koreApi<{ ok: boolean; message?: string; ip?: string }>("/api/rotate", {
        method: "POST",
        body: {},
      })
      const secs = ((Date.now() - t0) / 1000).toFixed(1)
      if (res.ip && oldIp && res.ip !== oldIp) {
        setNotice(`IP trocado em ${secs}s: ${oldIp} → ${res.ip}`)
      } else {
        setNotice(res.message || (res.ip ? `Novo IP (${secs}s): ${res.ip}` : `IP rotacionado em ${secs}s.`))
      }
      await refreshStatus(true)
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const healWarp = async () => {
    setBusy(true)
    setNotice("Reparando Cloudflare WARP…")
    try {
      const res = await koreApi<{ ok: boolean; message?: string }>("/api/heal-warp", {
        method: "POST",
        body: {},
      })
      setNotice(res.message || "WARP verificado.")
      await refreshStatus(true)
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const setEgressMode = async (mode: string) => {
    setBusy(true)
    setNotice(`Alterando modo para ${mode.toUpperCase()}…`)
    try {
      await koreApi("/api/network", {
        method: "POST",
        body: mode === "custom" ? { egress_mode: "custom", custom_proxy: customProxy().trim() } : { egress_mode: mode },
      })
      setNotice(`Modo ${mode.toUpperCase()} aplicado.`)
      await refreshStatus(true)
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const updateNetworkOption = async (patch: Record<string, unknown>) => {
    try {
      await koreApi("/api/network", { method: "POST", body: patch })
      await refreshStatus(false)
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }

  const gatewayAction = async (action: "start" | "stop" | "clear_cooldowns") => {
    setBusy(true)
    try {
      await koreApi("/api/gateway", { method: "POST", body: { action } })
      setNotice(
        action === "start"
          ? "Gateway local :4199 ativo."
          : action === "stop"
            ? "Gateway pausado."
            : "Cooldowns limpos.",
      )
      await refreshStatus(false)
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const loadLogs = async () => {
    setShowLogs(true)
    try {
      const res = await koreApi<Record<string, unknown>>("/api/logs")
      setLogsText(JSON.stringify(res, null, 2))
    } catch (err) {
      setLogsText(err instanceof Error ? err.message : String(err))
    }
  }

  const runDoctor = async () => {
    setShowLogs(true)
    try {
      const res = await koreApi<Record<string, unknown>>("/api/doctor")
      setLogsText(JSON.stringify(res, null, 2))
    } catch (err) {
      setLogsText(err instanceof Error ? err.message : String(err))
    }
  }

  const net = () => status()?.network
  const gw = () => status()?.gateway
  const cfg = () => status()?.settings
  const usageView = () => readKoreUsage(usage())

  return (
    <>
      <div class="settings-tab-header kore-settings-header">
        <div class="settings-tab-header-row">
          <div class="flex flex-col gap-1">
            <h2 class="settings-tab-title">Kore</h2>
            <span class="text-11-regular text-v2-text-text-muted">
              Uso, conexão e ferramentas da Kore. Selecione uma seção para configurar.
            </span>
          </div>
          <div class="kore-inline-actions">
            <Button size="normal" variant="ghost" onClick={() => openKoreTutorial()}>
              Tutorial
            </Button>
            <Button size="normal" variant="outline" disabled={busy()} onClick={() => void refreshStatus(true)}>
              Atualizar
            </Button>
            <Show
              when={daemonOnline()}
              fallback={
                <Button size="normal" disabled={busy()} onClick={() => void startDaemon()}>
                  Iniciar serviço
                </Button>
              }
            >
              <Button size="normal" disabled={busy()} onClick={() => void rotateIp()}>
                Trocar IP agora
              </Button>
            </Show>
          </div>
        </div>
      </div>

      <div class="settings-tab-body">
        <Show when={notice()}>
          <div class="kore-status-banner">
            <span>{notice()}</span>
            <Button size="small" variant="ghost" onClick={() => setNotice("")}>
              Fechar
            </Button>
          </div>
        </Show>

        <Show when={!daemonOnline()}>
          <div class="kore-status-banner">
            <span>
              Serviço local Kore (127.0.0.1:41990) offline. Temas, fundo ASCII e wordmark funcionam nativamente; inicie
              o serviço para usar WARP/Tor/Guard e plugins.
            </span>
            <Button size="small" variant="outline" disabled={busy()} onClick={() => void startDaemon()}>
              Conectar serviço
            </Button>
          </div>
        </Show>

        <Show when={daemonOnline() && net()?.proxy_foreign_owner}>
          <div class="kore-status-banner">
            <span>
              Porta :{net()?.proxy_port || 41987} ocupada por outra cópia (PID {net()?.proxy_foreign_owner?.pid} ·{" "}
              {net()?.proxy_foreign_owner?.name || net()?.proxy_foreign_owner?.exe || "processo externo"}). Feche essa
              outra instância para o Kore controlar o proxy e trocar o IP.
            </span>
          </div>
        </Show>

        <Show when={daemonOnline() && net()?.last_rotate_ok === false && net()?.last_error}>
          <div class="kore-status-banner">
            <span>Última rotação falhou: {net()?.last_error}</span>
          </div>
        </Show>

        <nav class="kore-section-nav" aria-label="Seções da Kore">
          <For each={sections}>
            {(item) => (
              <button
                type="button"
                class="kore-section-button"
                aria-pressed={section() === item.id}
                aria-controls={"kore-section-" + item.id}
                onClick={() => setSection(item.id)}
              >
                {item.label}
              </button>
            )}
          </For>
        </nav>
        <div id="kore-section-usage" hidden={section() !== "usage"}>
          <KoreUsagePanel view={usageView()} />
        </div>

        {/* Visão geral da rede */}
        <div class="settings-section kore-settings-section" id="kore-section-network" hidden={section() !== "network"}>
          <h3 class="settings-section-title">Conexão &amp; Motor de Limite</h3>
          <div class="kore-settings-grid">
            <div class="kore-stat-card">
              <span class="kore-stat-label">IP de saída ({(net()?.mode || "warp").toUpperCase()})</span>
              <span class="kore-stat-value">{net()?.public_ip || (daemonOnline() ? "Verificando…" : "Offline")}</span>
              <span class="kore-stat-sub">
                Proxy :{net()?.proxy_port || 41987} {net()?.proxy_running ? "ativo" : "parado"}
              </span>
            </div>
            <div class="kore-stat-card">
              <span class="kore-stat-label">Trocas de IP</span>
              <span class="kore-stat-value">{net()?.hops ?? 0}</span>
              <span class="kore-stat-sub">
                Guard {net()?.guard_running ? "ativo" : "inativo"} · Keeper{" "}
                {net()?.keeper_running ? "ativo" : "inativo"}
              </span>
            </div>
            <div class="kore-stat-card">
              <span class="kore-stat-label">Tokens no OpenCode</span>
              <span class="kore-stat-value">{formatKoreTokens(usageView().totals.total)}</span>
              <span class="kore-stat-sub">Streak: {usageView().streak.current} dia(s)</span>
            </div>
            <div class="kore-stat-card">
              <span class="kore-stat-label">Gateway local (:4199)</span>
              <span class="kore-stat-value">{gw()?.running ? "Online" : "Parado"}</span>
              <span class="kore-stat-sub">
                {gw()?.impersonate_available ? "TLS Impersonate ativo" : "curl_cffi ausente"} · {gw()?.requests ?? 0}{" "}
                reqs
              </span>
            </div>
          </div>

          <SettingsList>
            <SettingsRow
              title="Modo de saída"
              description="Define por onde o tráfego protegido e as trocas de IP do OpenCode saem."
            >
              <div class="kore-mode-pills">
                <For each={EGRESS_MODES}>
                  {(m) => (
                    <button
                      type="button"
                      class="kore-pill"
                      data-active={(net()?.mode || "warp") === m.id}
                      disabled={!daemonOnline() || busy()}
                      onClick={() => void setEgressMode(m.id)}
                    >
                      {m.label}
                    </button>
                  )}
                </For>
              </div>
            </SettingsRow>

            <Show when={(net()?.mode || "") === "custom"}>
              <SettingsRow
                title="Endereço do Proxy Custom"
                description="Host:porta SOCKS5 ou HTTP usado quando o modo Proxy Custom está selecionado."
              >
                <div class="kore-inline-actions">
                  <div class="w-[180px]">
                    <TextInput
                      type="text"
                      appearance="base"
                      value={customProxy()}
                      onInput={(e) => setCustomProxy(e.currentTarget.value)}
                      placeholder="127.0.0.1:10808"
                    />
                  </div>
                  <Button
                    size="normal"
                    variant="outline"
                    disabled={busy()}
                    onClick={() => void setEgressMode("custom")}
                  >
                    Aplicar
                  </Button>
                </div>
              </SettingsRow>
            </Show>

            <Show when={(net()?.mode || "warp") === "warp"}>
              <SettingsRow
                title="Escopo do Cloudflare WARP"
                description="Isolado roteia apenas o OpenCode via :41987; Sistema inteiro usa o túnel global do Windows."
              >
                <Select
                  options={[...WARP_SCOPE_OPTIONS]}
                  current={WARP_SCOPE_OPTIONS.find((o) => o.value === (net()?.warp_scope || "isolated"))}
                  value={(o) => o.value}
                  label={(o) => o.label}
                  placement="bottom-end"
                  gutter={6}
                  disabled={!daemonOnline()}
                  onSelect={(opt) => opt && void updateNetworkOption({ warp_scope: opt.value })}
                />
              </SettingsRow>
            </Show>

            <SettingsRow
              title="Troca automática de IP ao detectar bloqueio"
              description="Detecta avisos de limite/429 na interface e aciona rotação automática junto com o Guard."
            >
              <Switch
                checked={visual().autoRotateOnLimit}
                onChange={(checked) => updateKoreVisual({ autoRotateOnLimit: checked })}
              />
            </SettingsRow>

            <SettingsRow
              title="Auto-resume após limite"
              description="Retoma a sessão automaticamente depois que o Guard troca o IP."
            >
              <Switch
                checked={Boolean(net()?.auto_resume ?? true)}
                disabled={!daemonOnline()}
                onChange={(checked) => void updateNetworkOption({ auto_resume: checked })}
              />
            </SettingsRow>

            <SettingsRow
              title="Chat handoff automático"
              description="Transfere contexto para um novo chat automaticamente quando o limite da sessão é atingido."
            >
              <Switch
                checked={Boolean(net()?.chat_handoff ?? true)}
                disabled={!daemonOnline()}
                onChange={(checked) => void updateNetworkOption({ chat_handoff: checked })}
              />
            </SettingsRow>

            <SettingsRow
              title="Iniciar serviço Kore com o Windows"
              description="Mantém o motor de limite e o proxy :41987 prontos ao ligar o PC."
            >
              <Switch
                checked={Boolean(cfg()?.start_with_windows ?? true)}
                disabled={!daemonOnline()}
                onChange={(checked) => void updateSettingsOption({ start_with_windows: checked })}
              />
            </SettingsRow>

            <SettingsRow
              title="Fechar aviso Free limit reached"
              description="Dispensa automaticamente o modal de limite gratuito dentro da interface."
            >
              <Switch
                checked={visual().autoDismissFreeLimit}
                onChange={(checked) => updateKoreVisual({ autoDismissFreeLimit: checked })}
              />
            </SettingsRow>

            <SettingsRow
              title="Fallback automático para Tor"
              description="Alterna para Tor portátil caso o WARP esgote tentativas consecutivas."
            >
              <Switch
                checked={Boolean(net()?.auto_tor ?? true)}
                disabled={!daemonOnline()}
                onChange={(checked) => void updateNetworkOption({ auto_tor: checked })}
              />
            </SettingsRow>

            <SettingsRow
              title="Manutenção do Cloudflare WARP"
              description="Reconecta e repara o túnel WARP se o IP travar."
            >
              <Button
                size="normal"
                variant="outline"
                disabled={!daemonOnline() || busy()}
                onClick={() => void healWarp()}
              >
                Reparar WARP
              </Button>
            </SettingsRow>
          </SettingsList>
        </div>

        {/* Relay de limite */}
        <div
          class="settings-section kore-settings-section"
          id="kore-section-relay"
          hidden={section() !== "relay"}
          ref={relayPanelEl}
        >
          <h3 class="settings-section-title">Relay de limite</h3>

          <div class="kore-relay-status-card" data-state={relayStore.ui.kind}>
            <div class="kore-relay-status-head">
              <div class="kore-relay-phase">
                <span class="kore-relay-dot" data-state={relayStore.ui.kind} />
                <span class="kore-relay-phase-label">{relayPhaseLabel(relayStore.ui)}</span>
                <Show when={relayStore.ui.kind === "starting" || relayStore.testing}>
                  <span class="kore-relay-loader">
                    <Loader />
                  </span>
                </Show>
              </div>
              <div class="kore-inline-actions">
                <Button
                  size="small"
                  variant="outline"
                  disabled={relayStore.ui.kind === "starting" || isRelayActive(relayStore.ui)}
                  onClick={() => void startRelayProcess()}
                >
                  Iniciar
                </Button>
                <Button
                  size="small"
                  variant="outline"
                  disabled={!isRelayActive(relayStore.ui) && relayStore.ui.kind !== "starting"}
                  onClick={() => void stopRelayProcess()}
                >
                  Parar
                </Button>
                <Button
                  size="small"
                  variant="outline"
                  disabled={relayStore.ui.kind === "starting"}
                  onClick={() => void restartRelayProcess()}
                >
                  Reiniciar
                </Button>
                <Button
                  size="small"
                  variant="ghost"
                  disabled={relayStore.testing}
                  onClick={() => void testRelayHandoff()}
                >
                  Testar handoff
                </Button>
              </div>
            </div>

            <div class="kore-relay-detail">
              {relayStore.ui.detail ||
                (isRelayActive(relayStore.ui)
                  ? `Escutando em 127.0.0.1:${relayCfg().port} · PID ${relayStore.ui.snapshot?.pid ?? "—"}`
                  : "Aguardando ativação do relay local.")}
            </div>

            <div class="kore-relay-metrics">
              <div class="kore-relay-metric">
                <span class="kore-relay-metric-label">Job</span>
                <span class="kore-relay-metric-value">{relayStore.ui.snapshot?.job?.id || "—"}</span>
              </div>
              <div class="kore-relay-metric">
                <span class="kore-relay-metric-label">Tentativa</span>
                <span class="kore-relay-metric-value">
                  {relayStore.ui.snapshot?.attempt
                    ? `${relayStore.ui.snapshot.attempt}/${relayStore.ui.snapshot.maxAttempts ?? relayCfg().maxAttempts}`
                    : "0"}
                </span>
              </div>
              <div class="kore-relay-metric">
                <span class="kore-relay-metric-label">IP base</span>
                <span class="kore-relay-metric-value">{relayStore.ui.snapshot?.baseIp || "—"}</span>
              </div>
              <div class="kore-relay-metric">
                <span class="kore-relay-metric-label">IP atual</span>
                <span class="kore-relay-metric-value">
                  {relayStore.ui.snapshot?.currentIp || relayStore.ui.snapshot?.ip || "—"}
                </span>
              </div>
              <div class="kore-relay-metric">
                <span class="kore-relay-metric-label">Fila</span>
                <span class="kore-relay-metric-value">{relayStore.ui.snapshot?.queued ?? 0}</span>
              </div>
            </div>

            <Show when={relayStore.preview}>
              <div class="kore-relay-preview">
                <div class="kore-relay-preview-head">
                  <span>
                    Simulação de handoff{relayStore.previewTitle ? ` · janela "${relayStore.previewTitle}"` : ""}
                  </span>
                  <Button size="small" variant="ghost" onClick={() => setRelayStore({ preview: "", previewTitle: "" })}>
                    Limpar
                  </Button>
                </div>
                <pre class="kore-log-box">{relayStore.preview}</pre>
              </div>
            </Show>
          </div>

          <SettingsList>
            <SettingsRow
              title="Ligar relay"
              description="Ativa o processo local de fila, orçamento inteligente e handoff automático ao atingir limite."
            >
              <Switch checked={relayCfg().enabled} onChange={(checked) => void toggleRelayEnabled(checked)} />
            </SettingsRow>

            <SettingsRow
              title="Porta local do relay"
              description="Porta loopback em 127.0.0.1 usada para receber eventos de limite (padrão 47821)."
            >
              <div class="w-[120px]">
                <TextInput
                  type="number"
                  appearance="base"
                  min={1024}
                  max={65535}
                  value={String(relayCfg().port)}
                  onInput={(e) => {
                    const parsed = Number.parseInt(e.currentTarget.value, 10)
                    if (Number.isFinite(parsed) && parsed >= 1024 && parsed <= 65535) {
                      patchRelayConfig({ port: parsed })
                    }
                  }}
                />
              </div>
            </SettingsRow>

            <SettingsRow title="Máximo de tentativas" description="Orçamento de rotações antes de desistir (1 a 20).">
              <div class="w-[120px]">
                <TextInput
                  type="number"
                  appearance="base"
                  min={1}
                  max={20}
                  value={String(relayCfg().maxAttempts)}
                  onInput={(e) => {
                    const parsed = Number.parseInt(e.currentTarget.value, 10)
                    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 20) {
                      patchRelayConfig({ maxAttempts: parsed })
                    }
                  }}
                />
              </div>
            </SettingsRow>

            <SettingsRow
              title="Tempo limite da rotação (segundos)"
              description="Quanto tempo aguardar por um IP novo a cada tentativa (5 a 300 s)."
            >
              <div class="w-[120px]">
                <TextInput
                  type="number"
                  appearance="base"
                  min={5}
                  max={300}
                  value={String(Math.round(relayCfg().rotateTimeoutMs / 1000))}
                  onInput={(e) => {
                    const secs = Number.parseInt(e.currentTarget.value, 10)
                    if (Number.isFinite(secs) && secs >= 5 && secs <= 300) {
                      patchRelayConfig({ rotateTimeoutMs: secs * 1000 })
                    }
                  }}
                />
              </div>
            </SettingsRow>

            <SettingsRow
              title="Modo de handoff"
              description="Define se o relay apenas troca o IP ou cola o prompt pendente na janela alvo."
            >
              <Select
                options={[...RELAY_HANDOFF_OPTIONS]}
                current={RELAY_HANDOFF_OPTIONS.find((o) => o.value === relayCfg().handoff)}
                value={(o) => o.value}
                label={(o) => o.label}
                placement="bottom-end"
                gutter={6}
                onSelect={(opt) => opt && patchRelayConfig({ handoff: opt.value })}
              />
            </SettingsRow>

            <SettingsRow
              title="Título da janela alvo"
              description="Expressão regular usada para localizar a janela ao executar o handoff."
            >
              <div class="w-[200px]">
                <TextInput
                  type="text"
                  appearance="base"
                  value={relayCfg().windowTitle}
                  onInput={(e) => patchRelayConfig({ windowTitle: e.currentTarget.value })}
                  placeholder="antigravity"
                />
              </div>
            </SettingsRow>

            <SettingsRow
              title="Modo simulação (dry-run)"
              description="Não foca a janela nem envia teclas; apenas registra o texto que seria entregue."
            >
              <Switch checked={relayCfg().dryRun} onChange={(checked) => patchRelayConfig({ dryRun: checked })} />
            </SettingsRow>
          </SettingsList>
        </div>

        {/* Auto JB (Instrução Padrão do Chat) */}
        <div class="settings-section kore-settings-section" id="kore-section-prompt" hidden={section() !== "prompt"}>
          <h3 class="settings-section-title">Auto JB (Instrução Padrão do Chat)</h3>
          <SettingsList>
            <SettingsRow
              title="Ativar JB padrão no chat"
              description={
                jbPath()
                  ? `Injetado automaticamente em ${jbPath()} (${jbText().length.toLocaleString("pt-BR")} caracteres).`
                  : "Injeta automaticamente o bloco JB padrão em AGENTS.md para todas as sessões."
              }
            >
              <Switch checked={jbEnabled()} disabled={jbBusy()} onChange={(checked) => void toggleJb(checked)} />
            </SettingsRow>

            <SettingsRow
              title="Prompt do JB"
              description="Personalize o texto injetado ou restaure o preset padrão embutido no Kore."
            >
              <div class="kore-inline-actions">
                <Button size="normal" variant="outline" disabled={jbBusy()} onClick={() => setJbExpanded((v) => !v)}>
                  {jbExpanded() ? "Ocultar editor" : "Editar prompt"}
                </Button>
                <Button size="normal" variant="ghost" disabled={jbBusy()} onClick={() => void resetJbDefault()}>
                  Restaurar padrão
                </Button>
              </div>
            </SettingsRow>
          </SettingsList>

          <Show when={jbFeedback()}>
            <div class="kore-status-banner" style={{ "margin-top": "8px" }}>
              <span>{jbFeedback()}</span>
            </div>
          </Show>

          <Show when={jbExpanded()}>
            <div class="kore-jb-editor">
              <textarea
                class="kore-jb-textarea"
                value={jbText()}
                onInput={(e) => setJbText(e.currentTarget.value)}
                rows={12}
                spellcheck={false}
              />
              <div class="kore-inline-actions" style={{ "justify-content": "flex-end" }}>
                <Button size="normal" variant="contrast" disabled={jbBusy()} onClick={() => void saveJbText()}>
                  {jbBusy() ? "Salvando…" : "Salvar prompt"}
                </Button>
              </div>
            </div>
          </Show>
        </div>

        {/* Gateway Local */}
        <div class="settings-section kore-settings-section" id="kore-section-gateway" hidden={section() !== "gateway"}>
          <h3 class="settings-section-title">Gateway Local (:4199)</h3>
          <SettingsList>
            <SettingsRow
              title="Ativar Gateway Local Kore"
              description="Proxy OpenAI-compatível com rotação de chaves, failover e TLS impersonation."
            >
              <div class="kore-inline-actions">
                <Button
                  size="normal"
                  variant={gw()?.running ? "outline" : "contrast"}
                  disabled={!daemonOnline() || busy()}
                  onClick={() => void gatewayAction(gw()?.running ? "stop" : "start")}
                >
                  {gw()?.running ? "Parar Gateway" : "Iniciar Gateway"}
                </Button>
                <Button
                  size="normal"
                  variant="ghost"
                  disabled={!daemonOnline() || busy()}
                  onClick={() => void gatewayAction("clear_cooldowns")}
                >
                  Limpar cooldowns
                </Button>
              </div>
            </SettingsRow>

            <SettingsRow
              title="TLS Impersonate (curl_cffi)"
              description="Imita fingerprint TLS de navegador nas chamadas feitas pelo gateway local."
            >
              <Switch
                checked={Boolean(cfg()?.gateway_tls_impersonate ?? true)}
                disabled={!daemonOnline()}
                onChange={(checked) => void updateSettingsOption({ gateway_tls_impersonate: checked })}
              />
            </SettingsRow>

            <SettingsRow
              title="Sanitizar contexto no Gateway"
              description="Remove metadados redundantes do payload antes de reenviar ao provedor."
            >
              <Switch
                checked={Boolean(cfg()?.gateway_context_sanitize ?? true)}
                disabled={!daemonOnline()}
                onChange={(checked) => void updateSettingsOption({ gateway_context_sanitize: checked })}
              />
            </SettingsRow>

            <SettingsRow
              title="Fallback sem chave (keyless)"
              description="Permite fallback para rotas gratuitas quando chaves configuradas entram em cooldown."
            >
              <Switch
                checked={Boolean(cfg()?.gateway_keyless_fallback ?? true)}
                disabled={!daemonOnline()}
                onChange={(checked) => void updateSettingsOption({ gateway_keyless_fallback: checked })}
              />
            </SettingsRow>

            <SettingsRow
              title="Persona do Gateway"
              description="Injeta instruções globais (AGENTS.md ou Preset Original) nas requisições do gateway."
            >
              <Select
                options={[...PERSONA_OPTIONS]}
                current={PERSONA_OPTIONS.find((o) => o.value === (cfg()?.gateway_persona || ""))}
                value={(o) => o.value}
                label={(o) => o.label}
                placement="bottom-end"
                gutter={6}
                disabled={!daemonOnline()}
                onSelect={(opt) => opt && void updateSettingsOption({ gateway_persona: opt.value })}
              />
            </SettingsRow>
          </SettingsList>
        </div>

        {/* Diagnóstico & Logs */}
        <div
          class="settings-section kore-settings-section"
          id="kore-section-diagnostics"
          hidden={section() !== "diagnostics"}
        >
          <h3 class="settings-section-title">Diagnóstico &amp; Logs</h3>
          <div class="kore-inline-actions">
            <Button size="normal" variant="outline" disabled={!daemonOnline()} onClick={() => void loadLogs()}>
              Ver logs recentes
            </Button>
            <Button size="normal" variant="outline" disabled={!daemonOnline()} onClick={() => void runDoctor()}>
              Executar Doctor
            </Button>
          </div>
          <Show when={showLogs()}>
            <pre class="kore-log-box">{logsText() || "Carregando…"}</pre>
          </Show>
        </div>
      </div>
    </>
  )
}
