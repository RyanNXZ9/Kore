import { createMemo, createSignal, For, onCleanup, onMount, Show, type Component } from "solid-js"
import { Button } from "@opencode/ui/button"
import { SettingsList } from "@/settings/list"
import { SettingsRow } from "@/settings/row"
import {
  emitKoreToast,
  formatKoreTokens,
  getKoreBridge,
  koreApi,
  readKoreUsage,
  type KoreStatusResponse,
  type KoreUsageHeatCell,
  type KoreUsageStats,
  type KoreUsageView,
} from "./api"
import "@/settings/settings.css"
import "./settings-kore.css"
import { openKoreTutorial } from "./tutorial"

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
            <p class="kore-usage-empty">
              {props.view.note || "Sem histórico de tokens ainda — as métricas aparecem assim que você enviar mensagens."}
            </p>
          }
        >
          <div class="kore-usage-head">
            <div class="kore-usage-hero">
              <span class="kore-usage-hero-val">{formatKoreTokens(totals().total)}</span>
              <span class="kore-usage-hero-lbl">tokens processados</span>
            </div>
            <div class="kore-usage-streak">
              <span class="kore-usage-pill">Streak {props.view.streak.current} dia(s)</span>
              <span class="kore-usage-streak-meta">
                Recorde {props.view.streak.best} · {props.view.streak.active_days} dia(s) ativos
              </span>
            </div>
          </div>

          <div class="kore-usage-tiles">
            <For each={tiles()}>
              {(tile) => (
                <div class="kore-usage-tile">
                  <span class="kore-usage-tile-lbl">{tile.label}</span>
                  <span class="kore-usage-tile-val">{tile.value}</span>
                </div>
              )}
            </For>
          </div>

          <div class="kore-usage-meters">
            <For each={meters()}>
              {(meter) => (
                <div class="kore-usage-meter">
                  <span class="kore-usage-meter-lbl">{meter.label}</span>
                  <strong class="kore-usage-meter-val">{meter.value}</strong>
                  <span class="kore-usage-meter-hint">{meter.hint}</span>
                </div>
              )}
            </For>
          </div>

          <Show when={models().length > 0}>
            <div class="kore-usage-block">
              <span class="kore-usage-sub">Modelos mais usados</span>
              <div class="kore-usage-models">
                <For each={models()}>
                  {(m) => (
                    <div class="kore-usage-model">
                      <span class="kore-usage-model-name" title={`${m.provider}/${m.id}`}>
                        {m.id}
                      </span>
                      <div class="kore-usage-bar">
                        <div class="kore-usage-bar-fill" style={{ width: `${Math.max(4, Math.min(100, m.pct))}%` }} />
                      </div>
                      <span class="kore-usage-model-val">{formatKoreTokens(m.total)}</span>
                    </div>
                  )}
                </For>
              </div>
            </div>
          </Show>

          <Show when={weeks().length > 0}>
            <div class="kore-usage-block">
              <span class="kore-usage-sub">Últimas 12 semanas</span>
              <div class="kore-usage-heat-wrap">
                <div class="kore-usage-days">
                  <For each={USAGE_DAYS}>{(day) => <span>{day}</span>}</For>
                </div>
                <div class="kore-usage-heat">
                  <For each={weeks()}>
                    {(week) => (
                      <div class="kore-usage-col">
                        <For each={week}>
                          {(cell) => {
                            const lvl = cell ? Math.min(4, Math.max(cell.tokens > 0 ? 1 : 0, Math.round((cell.tokens / maxDay()) * 4))) : 0
                            return (
                              <i
                                class="kore-usage-cell"
                                data-level={lvl}
                                title={
                                  cell
                                    ? `${cell.date} · ${formatKoreTokens(cell.tokens)} tokens · ${cell.messages} msgs`
                                    : "Sem atividade"
                                }
                              />
                            )
                          }}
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
  const [status, setStatus] = createSignal<KoreStatusResponse | null>(null)
  const [usage, setUsage] = createSignal<KoreUsageStats | null>(null)
  const [busy, setBusy] = createSignal(false)
  const [islandEnabled, setIslandEnabled] = createSignal(false)
  const [islandBusy, setIslandBusy] = createSignal(false)

  const usageView = createMemo(() => readKoreUsage(usage()))

  const refresh = async (forceUsage = false) => {
    setBusy(true)
    try {
      const [st, us, isl] = await Promise.all([
        koreApi<KoreStatusResponse>("/api/status").catch(() => null),
        koreApi<KoreUsageStats>(`/usage/stats${forceUsage ? "?force=1" : ""}`).catch(() => null),
        getKoreBridge()?.islandStatus?.().catch(() => null),
      ])
      if (st) setStatus(st)
      if (us) setUsage(us)
      if (isl) setIslandEnabled(Boolean(isl.enabled))
    } finally {
      setBusy(false)
    }
  }

  const toggleIsland = async () => {
    const bridge = getKoreBridge()
    if (!bridge?.islandToggle) {
      emitKoreToast("Dynamic Island disponível no Kore Desktop.")
      return
    }
    setIslandBusy(true)
    try {
      const res = await bridge.islandToggle(!islandEnabled())
      setIslandEnabled(Boolean(res.enabled))
      emitKoreToast(res.enabled ? "Dynamic Island ativada no topo da tela." : "Dynamic Island desativada.")
    } catch {
      emitKoreToast("Não foi possível alternar a Dynamic Island.")
    } finally {
      setIslandBusy(false)
    }
  }

  onMount(() => {
    void refresh(false)
    const timer = setInterval(() => {
      if (!document.hidden) void refresh(false)
    }, 30_000)
    onCleanup(() => clearInterval(timer))
  })

  return (
    <div class="settings-panel kore-settings">
      <div class="settings-header">
        <div>
          <h2 class="settings-title">Kore</h2>
          <p class="settings-description">
            Métricas locais de tokens, tour interativo e recursos nativos do aplicativo.
          </p>
        </div>
        <div class="kore-header-actions">
          <Button size="normal" variant="outline" disabled={busy()} onClick={() => void refresh(true)}>
            {busy() ? "Atualizando…" : "Atualizar"}
          </Button>
        </div>
      </div>

      <KoreUsagePanel view={usageView()} />

      <div class="settings-section">
        <h3 class="settings-section-title">Geral</h3>
        <SettingsList>
          <SettingsRow
            title="Dynamic Island com leitura de tela (opcional)"
            description="Pílula flutuante no topo da tela que tira print sob demanda, entende o que está acontecendo e responde suas perguntas ali mesmo ou no chat."
          >
            <Button
              size="normal"
              variant={islandEnabled() ? "contrast" : "outline"}
              disabled={islandBusy()}
              onClick={() => void toggleIsland()}
            >
              {islandBusy() ? "Aplicando…" : islandEnabled() ? "Ativada (Desativar)" : "Ativar Dynamic Island"}
            </Button>
          </SettingsRow>

          <SettingsRow
            title="Dashboard, Conectores e Automação integrados no Dot"
            description="Abra o Dot pela barra superior para acessar o dashboard com cards arrastáveis, conectores nativos (Agenda, E-mail, GitHub + MCP), automações e linha do tempo da memória dentro do próprio app."
          >
            <span class="kore-badge" data-ok={true}>
              Integrado no Dot
            </span>
          </SettingsRow>

          <SettingsRow
            title="Tutorial interativo do Kore"
            description="Reabra o guia passo a passo para conhecer temas, plugins, skills e badges da comunidade."
          >
            <Button size="normal" variant="outline" onClick={() => openKoreTutorial()}>
              Iniciar tutorial
            </Button>
          </SettingsRow>

          <SettingsRow
            title="Serviço local de métricas e plugins"
            description={
              status()?.ok
                ? `Conectado (v${status()?.version || "1.0"}) para leitura de tokens e catálogo de plugins.`
                : "Offline no momento — as métricas e plugins sincronizam automaticamente quando disponível."
            }
          >
            <span class="kore-badge" data-ok={Boolean(status()?.ok)}>
              {status()?.ok ? "Online" : "Offline"}
            </span>
          </SettingsRow>
        </SettingsList>
      </div>
    </div>
  )
}
