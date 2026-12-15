import { For, Show, createMemo, createSignal, onCleanup, onMount } from "solid-js"
import { emitKoreToast, getKoreBridge } from "@/kore/api"

interface CatalogItem {
  id: string
  name: string
  repo: string
  badge: string
  description: string
  recommendedQuant: string
  categories?: string[]
}

const MODEL_FILTERS = [
  { id: "all", label: "Todos" },
  { id: "code", label: "Melhores p/ Codar" },
  { id: "fast", label: "Rápidos / Leves" },
  { id: "uncensored", label: "Sem censura" },
  { id: "reasoning", label: "Raciocínio / Grandes" },
] as const

interface HardwareProfile {
  ramTotalGB: number
  ramFreeGB: number
  vramTotalGB: number
  gpuName: string
  cpuName: string
  cpuThreads: number
  diskFreeGB: number
}

interface FitAssessment {
  tier: "smooth" | "good" | "slow" | "wont_fit"
  label: string
  detail: string
  enoughDisk: boolean
}

interface QuantOption {
  id: string
  files: Array<{ path: string; size: number }>
  totalBytes: number
  totalGB: number
  fit?: FitAssessment
}

interface InstalledModel {
  id: string
  repo: string
  quant: string
  modelAlias: string
  totalBytes: number
  installedAt: string
}

interface InstallProgress {
  active: boolean
  modelId: string
  phase: string
  detail: string
  percent: number
  speedMBs: number
  error?: string
}

export function KoreLocalModelsInstaller(props: { refresh: () => Promise<void> }) {
  const bridge = () => getKoreBridge()
  const [catalog, setCatalog] = createSignal<CatalogItem[]>([])
  const [hardware, setHardware] = createSignal<HardwareProfile | null>(null)
  const [installed, setInstalled] = createSignal<InstalledModel[]>([])
  const [runningId, setRunningId] = createSignal<string | null>(null)
  const [progress, setProgress] = createSignal<InstallProgress | null>(null)
  const [repo, setRepo] = createSignal("unsloth/Qwen3-Coder-30B-A3B-Instruct-GGUF")
  const [filter, setFilter] = createSignal<(typeof MODEL_FILTERS)[number]["id"]>("all")
  const [showCustomRepo, setShowCustomRepo] = createSignal(false)
  const [quants, setQuants] = createSignal<QuantOption[]>([])
  const [selectedQuant, setSelectedQuant] = createSignal("")
  const [loadingQuants, setLoadingQuants] = createSignal(false)
  const [quantError, setQuantError] = createSignal("")
  const [actionBusy, setActionBusy] = createSignal<string | null>(null)

  const filteredCatalog = createMemo(() => {
    const f = filter()
    if (f === "all") return catalog()
    return catalog().filter((item) => item.categories?.includes(f))
  })
  const countForFilter = (id: string) =>
    id === "all" ? catalog().length : catalog().filter((item) => item.categories?.includes(id)).length

  const currentQuant = createMemo(() => quants().find((q) => q.id === selectedQuant()) ?? null)

  const syncState = async () => {
    const st = (await bridge()?.localModelsState?.().catch(() => null)) as
      | {
          catalog?: CatalogItem[]
          installed?: InstalledModel[]
          runningModelId?: string | null
          progress?: InstallProgress
          hardware?: HardwareProfile
        }
      | null
    if (!st) return
    if (Array.isArray(st.catalog)) setCatalog(st.catalog)
    if (Array.isArray(st.installed)) setInstalled(st.installed)
    if (st.hardware) setHardware(st.hardware)
    setRunningId(st.runningModelId ?? null)
    if (st.progress) setProgress(st.progress)
  }

  const [cached, setCached] = createSignal(false)
  let generation = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  function invalidate() {
    generation++
    clearTimeout(timer)
    setLoadingQuants(false)
    setQuantError("")
    setCached(false)
    setQuants([])
    setSelectedQuant("")
  }
  onCleanup(() => {
    generation++
    clearTimeout(timer)
  })

  function loadQuants(targetRepo = repo(), preferredQuant?: string, retry = true) {
    invalidate()
    const id = generation
    setLoadingQuants(true)
    timer = setTimeout(() => void requestQuants(id, targetRepo, preferredQuant, retry), 300)
  }

  async function requestQuants(id: number, targetRepo: string, preferredQuant: string | undefined, retry: boolean) {
    const b = bridge()
    if (!b?.localModelsQuants || !targetRepo.trim()) return setLoadingQuants(false)
    try {
      const res = (await b.localModelsQuants(targetRepo.trim())) as {
        ok: boolean
        repo: string
        quants: QuantOption[]
        error?: string
        cached?: boolean
        retryAt?: number
      }
      if (id !== generation) return
      if (res.retryAt) {
        const time = new Date(res.retryAt).toLocaleTimeString("pt-BR")
        const delay = res.retryAt - Date.now()
        const auto = retry && delay < 2_147_483_647
        setQuantError("Limite temporário do Hugging Face. " + (auto ? "Nova consulta automática às " : "Tente novamente às ") + time + ".")
        if (auto) timer = setTimeout(() => loadQuants(targetRepo, preferredQuant, false), Math.max(0, delay))
        return
      }
      if (!res.ok) {
        setQuants([])
        setQuantError(res.error || "Não foi possível carregar as versões deste modelo.")
        return
      }
      setCached(!!res.cached)
      setRepo(res.repo)
      setQuants(res.quants)
      const pick =
        (preferredQuant && res.quants.find((q) => q.id.toLowerCase().includes(preferredQuant.toLowerCase()))?.id) ||
        res.quants.find((q) => q.fit?.tier === "smooth" || q.fit?.tier === "good")?.id ||
        res.quants[0]?.id ||
        ""
      setSelectedQuant(pick)
    } catch {
      if (id === generation) setQuantError("Falha ao consultar as versões. Tente novamente.")
    } finally {
      if (id === generation) setLoadingQuants(false)
    }
  }

  onMount(() => {
    void syncState()
    void loadQuants("unsloth/Qwen3-Coder-30B-A3B-Instruct-GGUF", "Q4_K_M")
    const timer = setInterval(() => {
      if (progress()?.active) void syncState()
    }, 900)
    onCleanup(() => clearInterval(timer))
  })

  const install = async () => {
    const b = bridge()
    if (!b?.localModelsInstall || !repo().trim() || !selectedQuant()) return
    setProgress({
      active: true,
      modelId: `${repo()}:${selectedQuant()}`,
      phase: "runtime",
      detail: "Preparando motor local no Kore...",
      percent: 1,
      speedMBs: 0,
    })
    const res = await b.localModelsInstall({ repo: repo().trim(), quantId: selectedQuant() })
    await syncState()
    if (res.ok) {
      await props.refresh().catch(() => undefined)
      emitKoreToast("Modelo local instalado, iniciado e pronto no chat!")
    } else if (res.error) {
      emitKoreToast(res.error)
    }
  }

  return (
    <Show when={bridge()?.localModelsState}>
      <div class="klm-wrap">
        <div class="klm-header">
          <div>
            <h4>Modelos Locais no Kore</h4>
            <p>Baixe sob demanda e rode direto no Kore, sem programas externos.</p>
          </div>
          <Show when={hardware()}>
            {(hw) => (
              <div class="klm-hw">
                <span class="klm-hw-pill">
                  <b>GPU</b> {hw().gpuName} {hw().vramTotalGB > 0 ? `· ${hw().vramTotalGB} GB` : ""}
                </span>
                <span class="klm-hw-pill">
                  <b>RAM</b> {hw().ramTotalGB} GB
                </span>
                <Show when={hw().diskFreeGB > 0}>
                  <span class="klm-hw-pill">
                    <b>Livre</b> {hw().diskFreeGB} GB
                  </span>
                </Show>
              </div>
            )}
          </Show>
        </div>

        <div class="klm-step-head">
          <span>1. Escolha um modelo</span>
          <button type="button" class="klm-link" onClick={() => setShowCustomRepo((v) => !v)}>
            {showCustomRepo() ? "Fechar link manual" : "+ Outro link do HuggingFace"}
          </button>
        </div>

        <div class="klm-filters">
          <For each={MODEL_FILTERS}>
            {(f) => (
              <button
                type="button"
                class="klm-filter-pill"
                data-active={filter() === f.id}
                onClick={() => setFilter(f.id)}
              >
                <span>{f.label}</span>
                <small>{countForFilter(f.id)}</small>
              </button>
            )}
          </For>
        </div>

        <div class="klm-grid">
          <For each={filteredCatalog()}>
            {(item) => {
              const active = () => repo().toLowerCase() === item.repo.toLowerCase()
              return (
                <button
                  type="button"
                  class="klm-card"
                  data-active={active()}
                  onClick={() => {
                    setRepo(item.repo)
                    setShowCustomRepo(false)
                    void loadQuants(item.repo, item.recommendedQuant)
                  }}
                >
                  <div class="klm-card-top">
                    <strong>{item.name}</strong>
                    <span class="klm-badge">{item.badge}</span>
                  </div>
                  <small>{item.description}</small>
                </button>
              )
            }}
          </For>
        </div>

        <Show when={showCustomRepo()}>
          <div class="klm-row">
            <input
              class="klm-input"
              value={repo()}
              onInput={(e) => { invalidate(); setRepo(e.currentTarget.value) }}
              placeholder="Cole o link ou dono/repo do HuggingFace (GGUF)"
            />
            <button type="button" class="klm-btn" disabled={loadingQuants()} onClick={() => void loadQuants()}>
              {loadingQuants() ? "Buscando…" : "Carregar versões"}
            </button>
          </div>
        </Show>

        <div class="klm-step-head">
          <span>2. Escolha a versão e instale</span>
          <Show when={loadingQuants()}>
            <small class="klm-muted">Consultando HuggingFace…</small>
          </Show>
        </div>

        <Show when={cached()}>
          <small class="klm-muted">Versões do catálogo local enquanto o Hugging Face limita consultas.</small>
        </Show>
        <Show when={quantError()}>
          <div class="klm-fit" data-tier="wont_fit">
            <strong>Erro ao carregar versões</strong>
            <small>{quantError()}</small>
            <button type="button" class="klm-btn" onClick={() => loadQuants()}>Tentar novamente</button>
          </div>
        </Show>

        <Show when={quants().length > 0}>
          <div class="klm-row">
            <select class="klm-select" value={selectedQuant()} onChange={(e) => setSelectedQuant(e.currentTarget.value)}>
              <For each={quants()}>
                {(q) => (
                  <option value={q.id}>
                    {q.id} · {q.totalGB} GB ({q.files.length} {q.files.length === 1 ? "arquivo" : "partes"})
                    {q.fit ? ` — ${q.fit.label}` : ""}
                  </option>
                )}
              </For>
            </select>
            <Show
              when={progress()?.active}
              fallback={
                <button
                  type="button"
                  class="klm-btn-primary"
                  disabled={currentQuant()?.fit?.enoughDisk === false}
                  onClick={() => void install()}
                >
                  Instalar no Kore
                </button>
              }
            >
              <button type="button" class="klm-btn" onClick={() => void bridge()?.localModelsCancel?.()}>
                Cancelar
              </button>
            </Show>
          </div>
        </Show>

        <Show when={currentQuant()?.fit}>
          {(fit) => (
            <div class="klm-fit" data-tier={fit().tier}>
              <div class="klm-fit-top">
                <strong>{fit().label}</strong>
                <span>
                  {currentQuant()!.totalGB} GB · {currentQuant()!.files.length}{" "}
                  {currentQuant()!.files.length === 1 ? "arquivo" : "partes"}
                </span>
              </div>
              <small>{fit().detail}</small>
              <Show when={!fit().enoughDisk}>
                <small style={{ color: "#ff7b89", "font-weight": "600" }}>
                  Espaço livre insuficiente no disco para baixar esta versão.
                </small>
              </Show>
            </div>
          )}
        </Show>

        <Show when={progress() && (progress()!.active || progress()!.phase === "done" || progress()!.phase === "error")}>
          <div class="klm-progress">
            <div class="klm-fit-top">
              <span>{progress()!.detail}</span>
              <strong>{progress()!.percent}%</strong>
            </div>
            <div class="klm-bar">
              <i style={{ width: `${progress()!.percent}%` }} />
            </div>
          </div>
        </Show>

        <Show when={installed().length > 0}>
          <div class="klm-installed">
            <div class="klm-step-head">
              <span>Instalados neste PC</span>
            </div>
            <For each={installed()}>
              {(m) => {
                const isRunning = () => runningId() === m.id
                return (
                  <div class="klm-inst-row">
                    <div>
                      <b>{m.modelAlias}</b>
                      <small>
                        {(m.totalBytes / 1024 ** 3).toFixed(2)} GB · {isRunning() ? "Ativo no Kore" : "Parado"}
                      </small>
                    </div>
                    <div class="klm-inst-actions">
                      <Show
                        when={isRunning()}
                        fallback={
                          <button
                            type="button"
                            class="klm-btn-primary"
                            disabled={actionBusy() === m.id}
                            onClick={async () => {
                              setActionBusy(m.id)
                              try {
                                const res = await bridge()?.localModelsStart?.(m.id)
                                await syncState()
                                if (res?.ok) {
                                  await props.refresh().catch(() => undefined)
                                  emitKoreToast(`${m.modelAlias} pronto para uso no chat!`)
                                } else {
                                  emitKoreToast(res?.error || "Erro ao iniciar modelo local.")
                                }
                              } finally {
                                setActionBusy(null)
                              }
                            }}
                          >
                            {actionBusy() === m.id ? "Iniciando…" : "Usar"}
                          </button>
                        }
                      >
                        <button
                          type="button"
                          class="klm-btn"
                          onClick={async () => {
                            await bridge()?.localModelsStop?.()
                            await syncState()
                            emitKoreToast("Modelo local parado.")
                          }}
                        >
                          Parar
                        </button>
                      </Show>
                      <button
                        type="button"
                        class="klm-btn"
                        onClick={async () => {
                          await bridge()?.localModelsRemove?.(m.id)
                          await syncState()
                          emitKoreToast("Modelo removido e espaço liberado.")
                        }}
                      >
                        Remover
                      </button>
                    </div>
                  </div>
                )
              }}
            </For>
          </div>
        </Show>
      </div>
    </Show>
  )
}
