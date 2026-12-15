import { createSignal, For, onCleanup, onMount, Show, type Component } from "solid-js"
import {
  formatKoreTokens,
  koreApi,
  readKoreUsage,
  useKoreVisual,
  type KoreUsageStats,
} from "./api"
import { KORE_PETS, KorePetMascot, type KorePetId } from "./mascots"
import "./prism-widgets.css"

const PET_IDS = new Set<string>(KORE_PETS.map(pet=>pet.id))

const [sharedUsage, setSharedUsage] = createSignal<KoreUsageStats | null>(null)
let usageSubscribers = 0
let usageTimer: ReturnType<typeof setInterval> | undefined

async function refreshSharedUsage(force = false): Promise<void> {
  try {
    const data = await koreApi<KoreUsageStats>(`/usage/stats${force ? "?force=1" : ""}`)
    setSharedUsage(data)
  } catch {
    // Daemon offline: keep last known stats
  }
}

function useSharedUsage() {
  onMount(() => {
    usageSubscribers++
    if (usageSubscribers === 1) {
      void refreshSharedUsage(false)
      usageTimer = setInterval(() => {
        if (!document.hidden) void refreshSharedUsage(false)
      }, 45_000)
    }
    onCleanup(() => {
      usageSubscribers = Math.max(0, usageSubscribers - 1)
      if (usageSubscribers === 0 && usageTimer) {
        clearInterval(usageTimer)
        usageTimer = undefined
      }
    })
  })
  return sharedUsage
}

/** Activity heatmap + per-model usage card displayed above the composer on the new-session screen. */
export const KoreHomeUsageCard: Component = () => {
  const usage = useSharedUsage()
  const view = () => readKoreUsage(usage())
  const hasData = () => view().available && view().totals.total > 0
  const topModels = () => [...view().models].sort((a, b) => b.total - a.total).slice(0, 3)

  return (
    <Show when={hasData()}>
      <div class="kore-prism-home-card" data-slot="kore-home-usage">
        <div class="kore-prism-col">
          <div class="kore-prism-sec-head">
            <span>Atividade (12 semanas)</span>
            <span class="kore-prism-sec-meta">
              {view().streak.active_days} dias · streak {view().streak.current}d
            </span>
          </div>
          <div class="kore-prism-heat">
            <For each={view().heatmap}>
              {(cell) => (
                <i
                  class="kore-prism-cell"
                  data-level={cell.level}
                  title={`${cell.date} · ${formatKoreTokens(cell.tokens)} tokens · ${cell.messages} msgs`}
                />
              )}
            </For>
          </div>
          <div class="kore-prism-books">
            Equivalente a <strong>{view().totals.books.toFixed(1)} livros</strong> ·{" "}
            {formatKoreTokens(view().totals.total)} tokens · Cache {Math.round(view().totals.cache_hit_pct)}%
          </div>
        </div>

        <div class="kore-prism-col">
          <div class="kore-prism-sec-head">
            <span>Uso por modelo</span>
            <span class="kore-prism-sec-meta">{Math.round(view().totals.avg_tps)} tok/s</span>
          </div>
          <div class="kore-prism-models">
            <For each={topModels()}>
              {(m) => (
                <div class="kore-prism-model">
                  <div class="kore-prism-model-top">
                    <span class="kore-prism-model-name" title={`${m.provider}/${m.id}`}>
                      {m.id}
                    </span>
                    <span class="kore-prism-model-meta">
                      {formatKoreTokens(m.total)} ({m.pct.toFixed(1)}%) · {m.avg_tps.toFixed(1)} tok/s
                    </span>
                  </div>
                  <div class="kore-prism-track">
                    <div
                      class="kore-prism-fill"
                      style={{ width: `${Math.max(3, Math.min(100, m.pct))}%` }}
                    />
                  </div>
                </div>
              )}
            </For>
          </div>
        </div>
      </div>
    </Show>
  )
}

/** Pixel-art mascots perched directly on top of the composer's top-right edge, plus subtle prism rim. */
export const KoreComposerMascots: Component = () => {
  const visual = useKoreVisual()
  const pets = () =>
    [visual().mascot, visual().mascotSecondary].filter(
      (id): id is KorePetId => id !== "none" && PET_IDS.has(id),
    )

  return (
    <>
      <div class="kore-prism-rim" aria-hidden="true" />
      <Show when={pets().length > 0}>
        <div class="kore-composer-pets" aria-hidden="true">
          <For each={pets()}>
            {(id) => (
              <KorePetMascot kind={id} scale={visual().mascotScale} glow={visual().mascotGlow} />
            )}
          </For>
        </div>
      </Show>
    </>
  )
}

/** Bottom-left Kore quick pill + bottom-right live token HUD pill and expandable usage drawer. */
export const KoreBottomHud: Component = () => {
  const usage = useSharedUsage()
  const [drawerOpen, setDrawerOpen] = createSignal(false)
  const [refreshing, setRefreshing] = createSignal(false)

  const [baseline,setBaseline]=createSignal(Number(localStorage.getItem("kore.local.price"))||0)
  const freeUsage=()=> (usage()?.models||[]).filter(m=>/free|gratis|grátis|ollama|llama.cpp|kore-local|lmstudio/i.test(m.provider+" "+m.id)).reduce((sum,m)=>sum+m.total,0)+Number(localStorage.getItem("kore.local.tokens")||0)
  const view = () => readKoreUsage(usage())
  const hasStats = () => view().available && view().totals.total > 0
  const drawerModels = () => [...view().models].sort((a, b) => b.total - a.total).slice(0, 8)

  const openKoreSettings = () => {
    window.history.pushState({}, "", "/settings?tab=kore")
    window.dispatchEvent(new PopStateEvent("popstate"))
  }

  const onRefresh = async () => {
    setRefreshing(true)
    try {
      await refreshSharedUsage(true)
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <>
      <button
        type="button"
        class="kore-brand-pill"
        title="Abrir Configurações do Kore (Ctrl+Shift+K)"
        onClick={openKoreSettings}
      >
        <span class="kore-brand-pill-dot" />
        <span>Kore</span>
      </button>

      <Show when={hasStats()}>
        <button
          type="button"
          class="kore-hud-pill"
          title="Uso de tokens, modelos e atividade (Kore)"
          onClick={() => setDrawerOpen((prev) => !prev)}
        >
          <span class="kore-hud-dot" />
          <span>{Math.round(view().totals.avg_tps)} tok/s</span>
          <span class="kore-hud-sep">·</span>
          <span>Cache {Math.round(view().totals.cache_hit_pct)}%</span>
          <span class="kore-hud-sep">·</span>
          <span>Hoje {formatKoreTokens(view().totals.today_tokens)}</span>
        </button>
      </Show>

      <Show when={drawerOpen() && hasStats()}>
        <div class="kore-hud-drawer" role="dialog" aria-label="Uso de Tokens e Atividade">
          <div class="kore-hud-drawer-head">
            <h3>Uso de Tokens &amp; Atividade</h3>
            <div class="kore-hud-drawer-actions">
              <button type="button" disabled={refreshing()} onClick={() => void onRefresh()}>
                {refreshing() ? "Atualizando…" : "Atualizar"}
              </button>
              <button type="button" onClick={() => setDrawerOpen(false)}>
                Fechar
              </button>
            </div>
          </div>

          <div class="kore-hud-kpis">
            <div class="kore-hud-kpi">
              <b>{formatKoreTokens(view().totals.total)}</b>
              <small>Total tokens</small>
            </div>
            <div class="kore-hud-kpi">
              <b>{view().streak.current}d</b>
              <small>Streak ({view().streak.active_days} ativos)</small>
            </div>
            <div class="kore-hud-kpi">
              <b>{Math.round(view().totals.avg_tps)}</b>
              <small>TPS médio</small>
            </div>
            <div class="kore-hud-kpi">
              <b>{Math.round(view().totals.cache_hit_pct)}%</b>
              <small>Cache hit</small>
            </div>
          </div>

          <details>
            <summary>Economia estimada · {formatKoreTokens(freeUsage())} tokens gratuitos e locais{baseline()>0?" · US$ "+(freeUsage()*baseline()/1e6).toFixed(2):""}</summary>
            <label>Preço de referência em US$ por milhão de tokens <input type="number" min="0" step="0.01" value={baseline()} onChange={e=>{setBaseline(Math.max(0,Number(e.currentTarget.value)));localStorage.setItem("kore.local.price",String(baseline()))}}/></label>
            <p>Inclui modelos identificados pelo nome como gratuitos ou locais e consultas privadas do Spotlight. Estimativa sem custos de hardware.</p>
          </details>
          <div class="kore-prism-sec-head">
            <span>Heatmap diário (84 dias)</span>
            <span class="kore-prism-sec-meta">Hoje: {formatKoreTokens(view().totals.today_tokens)}</span>
          </div>
          <div class="kore-prism-heat">
            <For each={view().heatmap}>
              {(cell) => (
                <i
                  class="kore-prism-cell"
                  data-level={cell.level}
                  title={`${cell.date} · ${formatKoreTokens(cell.tokens)} tokens · ${cell.messages} msgs`}
                />
              )}
            </For>
          </div>
          <div class="kore-prism-books">
            Equivalente a <strong>{view().totals.books.toFixed(1)} livros escritos</strong> ·{" "}
            {view().totals.messages} respostas em {view().totals.sessions} sessões · TTFT{" "}
            {Math.round(view().totals.avg_ttft_ms)}ms
          </div>

          <div class="kore-prism-sec-head" style={{ "margin-top": "12px" }}>
            <span>Tokens por modelo</span>
            <span class="kore-prism-sec-meta">
              In {formatKoreTokens(view().totals.input)} · Out {formatKoreTokens(view().totals.output)}
            </span>
          </div>
          <div class="kore-prism-models">
            <For each={drawerModels()}>
              {(m) => (
                <div class="kore-prism-model">
                  <div class="kore-prism-model-top">
                    <span class="kore-prism-model-name">{m.id}</span>
                    <span class="kore-prism-model-meta">
                      {formatKoreTokens(m.total)} ({m.pct.toFixed(1)}%) · {m.avg_tps.toFixed(1)} tok/s
                    </span>
                  </div>
                  <div class="kore-prism-track">
                    <div
                      class="kore-prism-fill"
                      style={{ width: `${Math.max(3, Math.min(100, m.pct))}%` }}
                    />
                  </div>
                </div>
              )}
            </For>
          </div>
        </div>
      </Show>
    </>
  )
}
