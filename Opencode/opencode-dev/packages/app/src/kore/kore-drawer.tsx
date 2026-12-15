import { For, Show, createSignal, onCleanup, onMount } from "solid-js"
import { Portal } from "solid-js/web"
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { Tooltip } from "@opencode/ui/tooltip"
import { emitKoreToast, getKoreBridge } from "./api"
import "./kore-drawer.css"

type DrawerTab = "connectors" | "automation" | "memory"

interface ConnectorsData {
  agenda: { enabled: boolean; icsUrl: string }
  email: { enabled: boolean; provider: string; address: string; accessToken: string }
  github: { enabled: boolean; defaultOwner: string; token: string; useGhCli: boolean }
  mcpServers: Array<{
    id: string
    name: string
    description: string
    builtin: boolean
    enabled: boolean
    transport: string
  }>
}

interface AutomationData {
  rules: Array<{ id: string; name: string; trigger: string; condition: { contains: string }; runCount: number }>
  macros: Array<{ id: string; name: string; description: string; steps: Array<{ id: string; label: string }> }>
  watchedFolders: Array<{ id: string; path: string; mode: string; processedCount: number }>
  schedules: Array<{ id: string; name: string; frequency: string; time: string; targetType: string; runCount: number }>
  appTriggers: Array<{ id: string; name: string; processName: string; action: string; runCount: number }>
  queue: Array<{
    id: string
    title: string
    status: string
    progress: number
    detail: string
    source: string
    result?: string
  }>
  approvals: Array<{
    id: string
    title: string
    status: string
    steps: Array<{ id: string; title: string; status: string }>
  }>
}

interface MemoryItem {
  id: string
  source: "dot" | "network"
  kind: string
  detail: string
  title: string
  date: string
}

const services = [
  ["whatsapp", "WhatsApp", "Aparelho vinculado · Conversas individuais e envio com confirmação"],
  ["google", "Gmail", "Gmail API · Busca e leitura integral"],
  ["calendar", "Google Agenda", "Calendar API · Agenda principal"],
  ["outlook", "Outlook", "Microsoft Graph · E-mails completos · Softeria MCP"],
  ["youtube", "YouTube", "YouTube Data API · Seu canal, vídeos, estatísticas e playlists"],
  ["shopify", "Shopify", "Admin GraphQL · Loja, pedidos e catálogo · mgcrea MCP"],
  ["github", "GitHub", "GitHub CLI · Repositórios, issues e PRs. O código de login será copiado."],
] as const
export function KoreWorkspaceMenu(props: { openMcp?: () => void; openExternal?: (url: string) => void; headless?: boolean }) {
  const openWorkflow = () => {
    setOpen(false)
    window.dispatchEvent(new Event("kore:workflows"))
  }
  const [open, setOpen] = createSignal(false)
  const [tab, setTab] = createSignal<DrawerTab>("connectors")
  const [islandOn, setIslandOn] = createSignal(false)
  const [connectors, setConnectors] = createSignal<ConnectorsData | null>(null)
  const [auto, setAuto] = createSignal<AutomationData | null>(null)
  const [memories, setMemories] = createSignal<MemoryItem[]>([])
  const [accounts, setAccounts] = createSignal<
    Array<{ provider: string; count: number; updated: string; error?: string }>
  >([])
  const [searched, setSearched] = createSignal(false)
  let revision = 0
  async function searchMemory() {
    const q = searchQuery().trim()
    const seq = ++revision
    if (!q) return
    const hits = await getKoreBridge()?.globalSemanticSearch?.(q, 25)
    if (seq !== revision) return
    setSearchHits(hits ?? [])
    setSearched(true)
  }
  const [connecting, setConnecting] = createSignal<string | null>(null)

  // Formulários recolhidos por padrão (interface limpa)
  const [showAddMcp, setShowAddMcp] = createSignal(false)
  const [showAddRule, setShowAddRule] = createSignal(false)
  const [showAddWatch, setShowAddWatch] = createSignal(false)
  const [showAddMacro, setShowAddMacro] = createSignal(false)
  const [showAddSched, setShowAddSched] = createSignal(false)
  const [showAddApp, setShowAddApp] = createSignal(false)
  const [syncingAccounts, setSyncingAccounts] = createSignal(false)

  const [mcpName, setMcpName] = createSignal("")
  const [mcpTarget, setMcpTarget] = createSignal("")
  const [ruleAction, setRuleAction] = createSignal("summarize_and_notify")
  const [ruleName, setRuleName] = createSignal("")
  const [ruleWord, setRuleWord] = createSignal("banco")
  const [watchPath, setWatchPath] = createSignal("")
  const [watchMode, setWatchMode] = createSignal("summarize")
  const [macroName, setMacroName] = createSignal("")
  const [macroStep, setMacroStep] = createSignal("")
  const [macroSteps, setMacroSteps] = createSignal<Array<{ type: string; label: string; payload: string }>>([])
  const [schedName, setSchedName] = createSignal("")
  const [schedFreq, setSchedFreq] = createSignal("daily")
  const [schedTime, setSchedTime] = createSignal("08:00")
  const [schedTarget, setSchedTarget] = createSignal("sync_embed")
  const [appTrigName, setAppTrigName] = createSignal("")
  const [appTrigProc, setAppTrigProc] = createSignal("Code")
  const [appTrigAction, setAppTrigAction] = createSignal("pomodoro")
  const [searchQuery, setSearchQuery] = createSignal("")
  const [searchHits, setSearchHits] = createSignal<
    Array<{ source: "dot" | "network"; project: string; kind: string; title: string; detail: string; date: string }>
  >([])

  const bridge = () => getKoreBridge()

  const refresh = async () => {
    const b = bridge()
    if (!b) return
    const [c, a, m, isl] = await Promise.all([
      b.connectorsGet?.().catch(() => null),
      b.automationState?.().catch(() => null),
      b.memoryTimeline?.().catch(() => []),
      b.islandStatus?.().catch(() => null),
    ])
    if (c) setConnectors(c as unknown as ConnectorsData)
    if (a) setAuto(a as unknown as AutomationData)
    if (Array.isArray(m)) setMemories(m as unknown as MemoryItem[])
    if (isl) setIslandOn(Boolean(isl.enabled))

    setAccounts((await b.accountList?.().catch(() => [])) ?? [])
  }

  const toggleOpen = () => {
    const next = !open()
    setOpen(next)
    if (next) void refresh()
  }

  const [shopOpen, setShopOpen] = createSignal(false)
  const [shop, setShop] = createSignal({ domain: "", clientId: "", secret: "" })
  const [qr, setQr] = createSignal("")
  const [loginError, setLoginError] = createSignal("")
  const loginAccount = async (provider: (typeof services)[number][0], label: string) => {
    const b = bridge()
    if (!b?.connectAccount) return
    setLoginError("")
    if (provider === "shopify" && !shopOpen()) {
      setShopOpen(true)
      return
    }
    setConnecting(provider)
    try {
      const res = await b.connectAccount(provider, provider === "shopify" ? shop() : undefined)
      if (res.connected) {
        if (provider === "shopify") {
          setShopOpen(false)
          setShop({ domain: "", clientId: "", secret: "" })
        }
        emitKoreToast(`${label} conectado ao Kore!`)
      } else {
        setLoginError(res.error || "Confira as permissões da conta.")
      }
      void refresh()
    } catch {
      emitKoreToast(`Não foi possível abrir o login de ${label}.`)
    } finally {
      setQr("")
      setConnecting(null)
    }
  }

  onMount(() => {
    const qrTimer = setInterval(async () => {
      if (connecting() !== "whatsapp") return
      const status = await bridge()?.whatsappStatus?.().catch(() => null)
      if (status && connecting() === "whatsapp") setQr(status.qr)
    }, 650)
    onCleanup(() => clearInterval(qrTimer))
    const timer = setInterval(() => {
      if (open() && tab() === "connectors" && !connecting())
        void bridge()?.accountList?.().then(setAccounts).catch(() => {})
      if (open() && tab() === "automation")
        void bridge()
          ?.automationState?.()
          .then((data) => setAuto(data as unknown as AutomationData))
          .catch(() => {})
    }, 2500)
    onCleanup(() => clearInterval(timer))
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && open()) setOpen(false)
    }
    const onOpenEvt = () => {
      setOpen(true)
      void refresh()
    }
    window.addEventListener("keydown", onKey)
    window.addEventListener("kore:workspace-open", onOpenEvt)
    onCleanup(() => {
      window.removeEventListener("keydown", onKey)
      window.removeEventListener("kore:workspace-open", onOpenEvt)
    })
  })

  return (
    <>
      <Show when={!props.headless}>
        <Tooltip placement="bottom" value="Conectores, MCP, Automação e Island" class="shrink-0">
          <IconButton
            type="button"
            variant="ghost-muted"
            size="large"
            class="!w-9 shrink-0"
            icon={<Icon name="sliders" />}
            onClick={toggleOpen}
            aria-label="Ferramentas do Kore"
          />
        </Tooltip>
      </Show>

      <Show when={open()}>
        <Portal>
          <div class="kore-drawer-backdrop" onClick={() => setOpen(false)}>
            <aside
              class="kore-drawer"
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-label="Ferramentas do Kore"
            >
              <header class="kore-drawer-head">
                <div class="kore-drawer-title">
                  <h2>Kore</h2>
                  <button
                    type="button"
                    class="kore-switch"
                    data-on={islandOn()}
                    onClick={async (e) => {
                      e.stopPropagation()
                      const b = bridge()
                      if (!b?.islandToggle) {
                        emitKoreToast("Bridge da Dynamic Island indisponível.")
                        return
                      }
                      try {
                        const res = await b.islandToggle(!islandOn())
                        if (!res) return
                        setIslandOn(Boolean(res.enabled))
                        if (!res.ok && (res as { error?: string }).error) {
                          emitKoreToast(`Dynamic Island: ${(res as { error?: string }).error}`)
                          return
                        }
                        emitKoreToast(res.enabled ? "Dynamic Island ativada." : "Dynamic Island desativada.")
                      } catch (err) {
                        emitKoreToast(`Erro na Dynamic Island: ${err instanceof Error ? err.message : String(err)}`)
                      }
                    }}
                  >
                    <span class="kore-switch-dot" />
                    Dynamic Island
                  </button>
                </div>
                <button type="button" class="kore-close" onClick={() => setOpen(false)} aria-label="Fechar">
                  ×
                </button>
              </header>

              <nav class="kore-drawer-tabs">
                <button type="button" data-active={tab() === "connectors"} onClick={() => setTab("connectors")}>
                  Contas &amp; MCP
                </button>
                <button type="button" data-active={tab() === "automation"} onClick={() => setTab("automation")}>
                  Automação
                </button>
                <button type="button" data-active={tab() === "memory"} onClick={() => setTab("memory")}>
                  Memória ({memories().length})
                </button>
              </nav>

              <div class="kore-drawer-body">
                {/* CONTAS & MCP COM LOGIN 1-CLIQUE */}
                <Show when={tab() === "connectors"}>
                  <div class="kore-section-row">
                    <span class="kore-section-label">Contas conectadas</span>
                    <button
                      type="button"
                      class="kore-link-btn"
                      disabled={syncingAccounts()}
                      onClick={async () => {
                        setSyncingAccounts(true)
                        try {
                          const res = await bridge()?.syncAccounts?.()
                          if (!res?.ok) {
                            emitKoreToast(res?.error || "Conecte uma conta primeiro.")
                          } else {
                            emitKoreToast(
                              `Contas atualizadas · ${res.emailsSynced} e-mails · ${res.eventsSynced} eventos · ${res.rulesTriggered} regras.`,
                            )
                            void refresh()
                          }
                        } finally {
                          setSyncingAccounts(false)
                        }
                      }}
                    >
                      {syncingAccounts() ? "Sincronizando…" : "Sincronizar agora"}
                    </button>
                  </div>
                  <p class="kore-muted">
                    O Dot consulta as APIs ao responder. Os dados solicitados, inclusive mensagens completas, podem ser
                    enviados ao modelo ativo. Alertas e agenda atualizam a cada 15 minutos.
                  </p>
                  <details class="kore-muted">
                    <summary>Primeira conexão</summary>
                    WhatsApp usa o Baileys, um cliente comunitário. No celular, abra Aparelhos conectados e escolha Conectar um aparelho.
                    Para Gmail, Agenda e YouTube, escolha a conta no navegador e autorize o serviço solicitado.
                    Outlook e Shopify usam Node.js 22+ e npm. GitHub usa o GitHub CLI.
                  </details>
                  <Show when={loginError()}>
                    <p role="alert" class="kore-muted">
                      {loginError()}
                    </p>
                  </Show>
                  <div class="kore-connect-list">
                    <For each={services}>
                      {([id, label, scope]) => {
                        const account = () => accounts().find((a) => a.provider === id)
                        return (
                          <div class="kore-connect-item" data-ready={!!account() && !account()?.error}>
                            <div>
                              <strong>{label}</strong>
                              <small>{scope}</small>
                              <Show when={id === "whatsapp" && connecting() === id}>
                                <div class="kore-wa-qr">
                                  <small>No WhatsApp, abra Aparelhos conectados → Conectar um aparelho.</small>
                                  <Show when={qr()} fallback={<small role="status">Preparando conexão…</small>}>
                                    <img src={qr()} width="232" height="232" alt="QR de vinculação do WhatsApp" />
                                  </Show>
                                  <button class="kore-link-btn" type="button" onClick={() => bridge()?.accountRemove?.("whatsapp")}>Cancelar</button>
                                </div>
                              </Show>
                              <Show when={id === "whatsapp" && account() && !account()?.error}>
                                <small>Peça ao Dot para consultar mensagens recentes ou selecione WhatsApp no nó Kore Conectores do n8n.</small>
                              </Show>
                              <Show when={id === "shopify" && shopOpen()}>
                                <small>
                                  Instale o app da mesma organização no Dev Dashboard com leitura de produtos e pedidos.
                                  Salvo no cofre deste PC.
                                </small>
                                <For each={["domain", "clientId", "secret"] as const}>
                                  {(field) => (
                                    <input
                                      type={field === "secret" ? "password" : "text"}
                                      autocomplete="off"
                                      style={{
                                        width: "100%",
                                        padding: "6px",
                                        border: "1px solid var(--border-weak-base)",
                                        "border-radius": "6px",
                                        "margin-top": "5px",
                                      }}
                                      placeholder={
                                        {
                                          domain: "loja.myshopify.com",
                                          clientId: "Client ID",
                                          secret: "Client secret",
                                        }[field]
                                      }
                                      value={shop()[field]}
                                      onInput={(e) => setShop({ ...shop(), [field]: e.currentTarget.value })}
                                    />
                                  )}
                                </For>
                                <button
                                  type="button"
                                  class="kore-link-btn"
                                  onClick={() => {
                                    setShopOpen(false)
                                    setShop({ domain: "", clientId: "", secret: "" })
                                  }}
                                >
                                  Cancelar
                                </button>
                              </Show>
                              <Show when={account()}>
                                {(a) => (
                                  <small>
                                    {a().error || "Conexão verificada"} ·{" "}
                                    {new Date(a().updated).toLocaleString("pt-BR")}
                                  </small>
                                )}
                              </Show>
                            </div>
                            <div class="account-actions">
                              <button
                                type="button"
                                class={account() ? "kore-btn" : "kore-btn-primary"}
                                hidden={id === "whatsapp" && (connecting() === id || (!!account() && !account()?.error))}
                                disabled={!!connecting() || syncingAccounts()}
                                onClick={() => loginAccount(id, label)}
                              >
                                {connecting() === id
                                  ? "Aguardando…"
                                  : id === "whatsapp" ? "Vincular por QR"
                                  : ["google", "calendar", "youtube"].includes(id) && !account() ? "Entrar com Google"
                                  : id === "shopify" && shopOpen()
                                    ? "Validar"
                                    : account()
                                      ? "Reconectar"
                                      : "Conectar"}
                              </button>
                              <Show when={account()}>
                                <button
                                  type="button"
                                  class="kore-link-btn"
                                  disabled={!!connecting() || syncingAccounts()}
                                  onClick={async () => {
                                    try {
                                      await bridge()?.accountRemove?.(id)
                                      await refresh()
                                      emitKoreToast(label + " desconectado.")
                                    } catch {
                                      emitKoreToast("Aguarde a atualização da conta e tente novamente.")
                                    }
                                  }}
                                >
                                  Desconectar
                                </button>
                              </Show>
                            </div>
                          </div>
                        )
                      }}
                    </For>
                  </div>

                  <div class="kore-section-row">
                    <span class="kore-section-label">MCP integrado</span>
                    <button
                      type="button"
                      class="kore-link-btn"
                      onClick={() => {
                        setOpen(false)
                        props.openMcp?.()
                      }}
                    >
                      Acessos MCP
                    </button>
                    <button type="button" class="kore-link-btn" onClick={() => setShowAddMcp((v) => !v)}>
                      {showAddMcp() ? "Cancelar" : "+ Adicionar"}
                    </button>
                  </div>

                  <button class="kore-btn-primary" type="button" onClick={()=>{
                    setOpen(false)
                    window.dispatchEvent(new CustomEvent("kore:studio",{detail:{page:"Conectores"}}))
                  }}>Biblioteca MCP · Conectar serviços</button>
                  <p class="kore-muted">Escolha um serviço para iniciar a conexão ou adicione seu próprio endereço.</p>
                  <Show when={showAddMcp()}>
                    <div class="kore-inline-panel">
                      <input
                        value={mcpName()}
                        onInput={(e) => setMcpName(e.currentTarget.value)}
                        placeholder="Nome (opcional para links)"
                      />
                      <input
                        value={mcpTarget()}
                        onInput={(e) => setMcpTarget(e.currentTarget.value)}
                        placeholder="Comando (npx ...) ou URL (https://...)"
                      />
                      <button
                        type="button"
                        class="kore-btn-primary"
                        onClick={async () => {
                          const c = connectors()
                          if (!c || !mcpTarget().trim()) return
                          const raw = mcpTarget().trim()
                          if (!mcpName().trim() && /^https?:\/\//.test(raw) && URL.canParse(raw)) setMcpName(new URL(raw).hostname)
                          if (!mcpName().trim()) return emitKoreToast("Informe um nome para o servidor local.")
                          if (
                            c.mcpServers.some(
                              (s) =>
                                s.id ===
                                "mcp-" +
                                  mcpName()
                                    .toLowerCase()
                                    .replace(/[^a-z0-9]+/g, "-"),
                            )
                          )
                            return emitKoreToast("Já existe um servidor com esse nome.")
                          const isHttp = raw.startsWith("http://") || raw.startsWith("https://")
                          if (isHttp && (!URL.canParse(raw) || new URL(raw).username || new URL(raw).password))
                            return emitKoreToast("Informe uma URL válida sem credenciais.")
                          const parts = raw.split(/\s+/)
                          try {
                            await bridge()?.connectorsSave?.({
                              mcpServers: [
                                ...c.mcpServers,
                                {
                                  id:
                                    "mcp-" +
                                    mcpName()
                                      .toLowerCase()
                                      .replace(/[^a-z0-9]+/g, "-"),
                                  name: mcpName().trim(),
                                  description: raw,
                                  builtin: false,
                                  enabled: true,
                                  transport: isHttp ? "http" : "stdio",
                                  ...(isHttp ? { url: raw } : { command: parts[0], args: parts.slice(1) }),
                                  category: "custom",
                                },
                              ],
                            })
                          } catch {
                            return emitKoreToast("Não foi possível salvar o servidor MCP. Confira os dados e tente novamente.")
                          }
                          const savedName=mcpName()
                          setMcpName("")
                          setMcpTarget("")
                          setShowAddMcp(false)
                          await refresh()
                          setOpen(false)
                          window.dispatchEvent(new CustomEvent("kore:studio",{detail:{page:"Conectores",connect:"mcp-"+savedName.toLowerCase().replace(/[^a-z0-9]+/g,"-")}}))
                        }}
                      >
                        Salvar MCP
                      </button>
                    </div>
                  </Show>

                  <div class="kore-list">
                    <For each={connectors()?.mcpServers ?? []}>
                      {(srv) => (
                        <div class="kore-list-row">
                          <div>
                            <b>{srv.name}</b>
                            <small>{srv.builtin ? srv.description : srv.transport}</small>
                          </div>
                          <button
                            type="button"
                            class="kore-switch"
                            data-on={srv.enabled}
                            onClick={async () => {
                              const c = connectors()
                              if (!c) return
                              if(!srv.builtin) {
                                setOpen(false)
                                window.dispatchEvent(new CustomEvent("kore:studio",{detail:{page:"Conectores",connect:srv.id,disable:srv.enabled}}))
                                return
                              }
                              const next = c.mcpServers.map((s) =>
                                s.id === srv.id ? { ...s, enabled: !s.enabled } : s,
                              )
                              await bridge()?.connectorsSave?.({ mcpServers: next })
                              void refresh()
                            }}
                          >
                            <span class="kore-switch-dot" />
                            {srv.enabled ? "On" : "Off"}
                          </button>
                        </div>
                      )}
                    </For>
                  </div>
                </Show>

                {/* AUTOMAÇÃO LIMPA */}
                <Show when={tab() === "automation"}>
                  <section class="kore-inline-panel">
                    <strong>Editor de fluxos · n8n</strong>
                    <p class="kore-muted">
                      Use Kore Conectores para consultar as contas de Contas & MCP e Kore Dot para criar tarefas, notas e eventos. O editor compartilha a sessão local do Dot.
                    </p>
                    <button class="kore-btn-primary" onClick={openWorkflow}>Abrir n8n</button>

                  </section>
                  <div class="kore-section-row">
                    <span class="kore-section-label">Fluxos Se-Então</span>
                    <button type="button" class="kore-link-btn" onClick={() => setShowAddRule((v) => !v)}>
                      {showAddRule() ? "Cancelar" : "+ Novo fluxo"}
                    </button>
                  </div>
                  <Show when={showAddRule()}>
                    <div class="kore-inline-panel">
                      <input
                        value={ruleName()}
                        onInput={(e) => setRuleName(e.currentTarget.value)}
                        placeholder="Ex: Se chegar e-mail do banco, resumir e avisar"
                      />
                      <div class="kore-field-row">
                        <For each={["summarize_and_notify", "dot_task"]}>
                          {(action) => (
                            <button
                              type="button"
                              class={ruleAction() === action ? "kore-btn-primary" : "kore-btn"}
                              onClick={() => setRuleAction(action)}
                            >
                              {action === "dot_task" ? "Criar tarefa" : "Avisar com prévia"}
                            </button>
                          )}
                        </For>
                      </div>
                      <input
                        value={ruleWord()}
                        onInput={(e) => setRuleWord(e.currentTarget.value)}
                        placeholder="Palavra-chave (ex: banco)"
                      />
                      <button
                        type="button"
                        class="kore-btn-primary"
                        onClick={async () => {
                          if (!ruleName().trim()) return
                          await bridge()?.automationRuleSave?.({
                            name: ruleName().trim(),
                            enabled: true,
                            trigger: "email_received",
                            condition: { field: "any", contains: ruleWord().trim() },
                            action: ruleAction(),
                          })
                          setRuleName("")
                          setShowAddRule(false)
                          void refresh()
                        }}
                      >
                        Criar fluxo
                      </button>
                    </div>
                  </Show>
                  <div class="kore-list">
                    <For each={auto()?.rules ?? []}>
                      {(r) => (
                        <div class="kore-list-row">
                          <div>
                            <b>{r.name}</b>
                            <small>
                              "{r.condition.contains}" · {r.runCount}x
                            </small>
                          </div>
                          <button
                            type="button"
                            class="kore-link-btn"
                            onClick={async () => {
                              await bridge()?.automationRuleDelete?.(r.id)
                              void refresh()
                            }}
                          >
                            Remover
                          </button>
                        </div>
                      )}
                    </For>
                  </div>

                  <div class="kore-section-row">
                    <span class="kore-section-label">Pastas Observadas</span>
                    <button type="button" class="kore-link-btn" onClick={() => setShowAddWatch((v) => !v)}>
                      {showAddWatch() ? "Cancelar" : "+ Observar pasta"}
                    </button>
                  </div>
                  <Show when={showAddWatch()}>
                    <div class="kore-inline-panel">
                      <div class="kore-field-row">
                        <input
                          value={watchPath()}
                          onInput={(e) => setWatchPath(e.currentTarget.value)}
                          placeholder="Caminho da pasta..."
                        />
                        <button
                          type="button"
                          class="kore-btn"
                          onClick={async () => {
                            const p = await bridge()?.automationFolderPick?.()
                            if (p?.ok && p.path) setWatchPath(p.path)
                          }}
                        >
                          Escolher
                        </button>
                      </div>
                      <select value={watchMode()} onChange={(e) => setWatchMode(e.currentTarget.value)}>
                        <option value="summarize">Resumir arquivos (.resumo.md)</option>
                        <option value="rename">Renomear por data + categoria</option>
                        <option value="classify">Classificar em subpastas</option>
                        <option value="invoice">Ler fatura/PDF → jogar na Agenda do Dot</option>
                      </select>
                      <button
                        type="button"
                        class="kore-btn-primary"
                        onClick={async () => {
                          if (!watchPath().trim()) return
                          await bridge()?.automationFolderAdd?.({ path: watchPath().trim(), mode: watchMode() })
                          setWatchPath("")
                          setShowAddWatch(false)
                          emitKoreToast("Pasta adicionada ao observador.")
                          void refresh()
                        }}
                      >
                        Ativar observador
                      </button>
                    </div>
                  </Show>
                  <div class="kore-list">
                    <For
                      each={auto()?.watchedFolders ?? []}
                      fallback={<small class="kore-muted">Nenhuma pasta observada ainda.</small>}
                    >
                      {(f) => (
                        <div class="kore-list-row">
                          <div>
                            <b>{f.path}</b>
                            <small>
                              {f.mode} · {f.processedCount} arquivos
                            </small>
                          </div>
                          <button
                            type="button"
                            class="kore-link-btn"
                            onClick={async () => {
                              await bridge()?.automationFolderRemove?.(f.id)
                              void refresh()
                            }}
                          >
                            Parar
                          </button>
                        </div>
                      )}
                    </For>
                  </div>

                  <div class="kore-section-row">
                    <span class="kore-section-label">Roteiros &amp; Fila</span>
                    <button type="button" class="kore-link-btn" onClick={() => setShowAddMacro((v) => !v)}>
                      {showAddMacro() ? "Cancelar" : "+ Gravar roteiro"}
                    </button>
                  </div>
                  <Show when={showAddMacro()}>
                    <div class="kore-inline-panel">
                      <input
                        value={macroName()}
                        onInput={(e) => setMacroName(e.currentTarget.value)}
                        placeholder="Nome do roteiro"
                      />
                      <div class="kore-field-row">
                        <input
                          value={macroStep()}
                          onInput={(e) => setMacroStep(e.currentTarget.value)}
                          placeholder="Adicionar passo..."
                        />
                        <button
                          type="button"
                          class="kore-btn"
                          onClick={() => {
                            if (!macroStep().trim()) return
                            setMacroSteps((p) => [
                              ...p,
                              { type: "prompt", label: macroStep().trim(), payload: macroStep().trim() },
                            ])
                            setMacroStep("")
                          }}
                        >
                          +
                        </button>
                      </div>
                      <Show when={macroSteps().length > 0}>
                        <button
                          type="button"
                          class="kore-btn-primary"
                          onClick={async () => {
                            if (!macroName().trim()) return
                            await bridge()?.automationMacroSave?.({
                              name: macroName().trim(),
                              description: `${macroSteps().length} passos`,
                              steps: macroSteps(),
                            })
                            setMacroName("")
                            setMacroSteps([])
                            setShowAddMacro(false)
                            void refresh()
                          }}
                        >
                          Salvar roteiro ({macroSteps().length} passos)
                        </button>
                      </Show>
                    </div>
                  </Show>
                  <div class="kore-list">
                    <For each={auto()?.macros ?? []}>
                      {(m) => (
                        <div class="kore-list-row">
                          <div>
                            <b>{m.name}</b>
                            <small>{m.steps.length} passos</small>
                          </div>
                          <button
                            type="button"
                            class="kore-btn-primary"
                            onClick={async () => {
                              await bridge()?.automationMacroRun?.(m.id)
                              emitKoreToast(`Roteiro "${m.name}" iniciado.`)
                              setTimeout(() => void refresh(), 500)
                            }}
                          >
                            Repetir
                          </button>
                        </div>
                      )}
                    </For>
                    <For each={(auto()?.queue ?? []).slice(0, 20)}>
                      {(t) => (
                        <div class="kore-list-row kore-list-col">
                          <small>{t.detail}</small>
                          <Show when={t.source === "agent" && t.status === "queued"}>
                            <div class="kore-field-row">
                              <For each={[true, false]}>
                                {(approve) => (
                                  <button
                                    type="button"
                                    class="kore-btn"
                                    onClick={async () => {
                                      await bridge()?.reviewJob?.(t.id, approve)
                                      void refresh()
                                    }}
                                  >
                                    {approve ? "Executar" : "Recusar"}
                                  </button>
                                )}
                              </For>
                            </div>
                          </Show>
                          <Show when={t.result}>
                            <details>
                              <summary>Ver resultado</summary>
                              <p style={{ "white-space": "pre-wrap", "overflow-wrap": "anywhere" }}>{t.result}</p>
                            </details>
                          </Show>
                          <div class="kore-list-top">
                            <b>{t.title}</b>
                            <small>
                              {t.status} · {t.progress}%
                            </small>
                          </div>
                          <div class="kore-bar">
                            <i style={{ width: `${t.progress}%` }} />
                          </div>
                        </div>
                      )}
                    </For>
                  </div>

                  <div class="kore-section-row">
                    <span class="kore-section-label">Agendador por Horário (Cron)</span>
                    <button type="button" class="kore-link-btn" onClick={() => setShowAddSched((v) => !v)}>
                      {showAddSched() ? "Cancelar" : "+ Novo horário"}
                    </button>
                  </div>
                  <Show when={showAddSched()}>
                    <div class="kore-inline-panel">
                      <input
                        value={schedName()}
                        onInput={(e) => setSchedName(e.currentTarget.value)}
                        placeholder="Ex: Sincronizar e-mails todo dia às 8h"
                      />
                      <div class="kore-field-row">
                        <select value={schedFreq()} onChange={(e) => setSchedFreq(e.currentTarget.value)}>
                          <option value="daily">Todo dia</option>
                          <option value="weekly">Toda semana</option>
                          <option value="interval">A cada 30 min</option>
                        </select>
                        <input
                          type="time"
                          value={schedTime()}
                          onInput={(e) => setSchedTime(e.currentTarget.value)}
                          style={{ "max-width": "110px" }}
                        />
                      </div>
                      <select value={schedTarget()} onChange={(e) => setSchedTarget(e.currentTarget.value)}>
                        <option value="sync_embed">Sincronizar contas conectadas</option>
                        <option value="dot_reminder">Lembrete com notificação</option>
                      </select>
                      <button
                        type="button"
                        class="kore-btn-primary"
                        onClick={async () => {
                          if (!schedName().trim()) return
                          await bridge()?.automationScheduleSave?.({
                            name: schedName().trim(),
                            enabled: true,
                            frequency: schedFreq(),
                            time: schedTime(),
                            intervalMinutes: 30,
                            targetType: schedTarget(),
                          })
                          setSchedName("")
                          setShowAddSched(false)
                          emitKoreToast("Horário agendado.")
                          void refresh()
                        }}
                      >
                        Salvar agendamento
                      </button>
                    </div>
                  </Show>
                  <div class="kore-list">
                    <For
                      each={auto()?.schedules ?? []}
                      fallback={<small class="kore-muted">Nenhum agendamento criado.</small>}
                    >
                      {(s) => (
                        <div class="kore-list-row">
                          <div>
                            <b>{s.name}</b>
                            <small>
                              {s.frequency} às {s.time} · {s.runCount}x
                            </small>
                          </div>
                          <button
                            type="button"
                            class="kore-link-btn"
                            onClick={async () => {
                              await bridge()?.automationScheduleDelete?.(s.id)
                              void refresh()
                            }}
                          >
                            Remover
                          </button>
                        </div>
                      )}
                    </For>
                  </div>

                  <div class="kore-section-row">
                    <span class="kore-section-label">Triggers de Janela / App</span>
                    <button type="button" class="kore-link-btn" onClick={() => setShowAddApp((v) => !v)}>
                      {showAddApp() ? "Cancelar" : "+ Novo trigger"}
                    </button>
                  </div>
                  <Show when={showAddApp()}>
                    <div class="kore-inline-panel">
                      <input
                        value={appTrigName()}
                        onInput={(e) => setAppTrigName(e.currentTarget.value)}
                        placeholder="Ex: Abrir VS Code → Modo Foco"
                      />
                      <div class="kore-field-row">
                        <input
                          value={appTrigProc()}
                          onInput={(e) => setAppTrigProc(e.currentTarget.value)}
                          placeholder="Processo (ex: Code, chrome)"
                        />
                        <select value={appTrigAction()} onChange={(e) => setAppTrigAction(e.currentTarget.value)}>
                          <option value="pomodoro">Ativar Pomodoro</option>
                          <option value="pause_notifications">Pausar notificações</option>
                          <option value="notify">Avisar</option>
                        </select>
                      </div>
                      <button
                        type="button"
                        class="kore-btn-primary"
                        onClick={async () => {
                          if (!appTrigName().trim() || !appTrigProc().trim()) return
                          await bridge()?.automationAppTriggerSave?.({
                            name: appTrigName().trim(),
                            enabled: true,
                            processName: appTrigProc().trim(),
                            action: appTrigAction(),
                          })
                          setAppTrigName("")
                          setShowAddApp(false)
                          emitKoreToast("Trigger de app ativado.")
                          void refresh()
                        }}
                      >
                        Salvar trigger
                      </button>
                    </div>
                  </Show>
                  <div class="kore-list">
                    <For
                      each={auto()?.appTriggers ?? []}
                      fallback={<small class="kore-muted">Nenhum trigger de app ativo.</small>}
                    >
                      {(t) => (
                        <div class="kore-list-row">
                          <div>
                            <b>{t.name}</b>
                            <small>
                              App: {t.processName} · {t.action} · {t.runCount}x
                            </small>
                          </div>
                          <button
                            type="button"
                            class="kore-link-btn"
                            onClick={async () => {
                              await bridge()?.automationAppTriggerDelete?.(t.id)
                              void refresh()
                            }}
                          >
                            Remover
                          </button>
                        </div>
                      )}
                    </For>
                  </div>

                  <div class="kore-section-row">
                    <span class="kore-section-label">Aprovação por Etapa</span>
                  </div>
                  <div class="kore-list">
                    <For
                      each={auto()?.approvals ?? []}
                      fallback={
                        <small class="kore-muted">Quando o agente propuser um plano guiado, ele aparece aqui.</small>
                      }
                    >
                      {(p) => (
                        <div class="kore-inline-panel">
                          <b>{p.title}</b>
                          <For each={p.steps}>
                            {(s) => (
                              <div class="kore-list-row">
                                <span>{s.title}</span>
                                <Show when={s.status === "pending"} fallback={<small>{s.status}</small>}>
                                  <div class="kore-row-actions">
                                    <button
                                      type="button"
                                      class="kore-btn-primary"
                                      onClick={async () => {
                                        await bridge()?.automationApprovalDecide?.({
                                          planId: p.id,
                                          stepId: s.id,
                                          decision: "approved",
                                        })
                                        void refresh()
                                      }}
                                    >
                                      Aprovar
                                    </button>
                                    <button
                                      type="button"
                                      class="kore-btn"
                                      onClick={async () => {
                                        await bridge()?.automationApprovalDecide?.({
                                          planId: p.id,
                                          stepId: s.id,
                                          decision: "rejected",
                                        })
                                        void refresh()
                                      }}
                                    >
                                      Recusar
                                    </button>
                                  </div>
                                </Show>
                              </div>
                            )}
                          </For>
                        </div>
                      )}
                    </For>
                  </div>
                </Show>

                {/* MEMÓRIA & BUSCA SEMÂNTICA GLOBAL */}
                <Show when={tab() === "memory"}>
                  <div class="kore-section-label">Buscar nas memórias do Dot e dos projetos</div>
                  <div class="kore-inline-panel">
                    <div class="kore-field-row">
                      <input
                        value={searchQuery()}
                        onInput={(e) => {
                          revision++
                          setSearchQuery(e.currentTarget.value)
                          setSearched(false)
                          setSearchHits([])
                        }}
                        onKeyDown={async (e) => {
                          if (e.key !== "Enter" || !searchQuery().trim()) return
                          await searchMemory()
                        }}
                        placeholder="Ex: o que eu decidi semana passada sobre..."
                      />
                      <button
                        type="button"
                        class="kore-btn-primary"
                        onClick={async () => {
                          if (!searchQuery().trim()) return
                          await searchMemory()
                        }}
                      >
                        Buscar
                      </button>
                    </div>
                    <Show when={searched() && !searchHits().length}>
                      <small>Nenhum registro encontrado.</small>
                    </Show>
                    <Show when={searchHits().length > 0}>
                      <div class="kore-list">
                        <For each={searchHits()}>
                          {(h) => (
                            <div class="kore-list-row kore-list-col">
                              <details>
                                <summary>{h.title}</summary>
                                <p style={{ "white-space": "pre-wrap", "overflow-wrap": "anywhere" }}>{h.detail}</p>
                              </details>
                              <small>
                                {h.project} · {h.kind} · {h.date.slice(0, 10)}
                              </small>
                            </div>
                          )}
                        </For>
                      </div>
                    </Show>
                  </div>

                  <div class="kore-section-label">Histórico de memórias</div>
                  <div class="kore-list">
                    <For
                      each={memories()}
                      fallback={<small class="kore-muted">Nenhuma memória registrada ainda.</small>}
                    >
                      {(m) => (
                        <div class="kore-list-row kore-list-col">
                          <details>
                            <summary>{m.title}</summary>
                            <p style={{ "white-space": "pre-wrap", "overflow-wrap": "anywhere" }}>{m.detail}</p>
                          </details>
                          <small>
                            {m.date.slice(0, 16).replace("T", " ")} · {m.source === "dot" ? "Dot" : "Rede Neural"} ·{" "}
                            {m.kind}
                          </small>
                        </div>
                      )}
                    </For>
                  </div>
                </Show>
              </div>
            </aside>
          </div>
        </Portal>
      </Show>
    </>
  )
}
