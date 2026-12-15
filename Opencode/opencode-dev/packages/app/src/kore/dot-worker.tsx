import { For, Show, createSignal, onCleanup, onMount } from "solid-js"
import { getKoreBridge } from "./api"
import { enabledHistory, historyNotice, toggleHistory } from "./dot-history"

type Job = {
  id: string
  model: string
  provider: string
  state: string
  due: number
  at?: number
  prompt: string
  content?: string
  error?: string
}
type Archive = { id: string; at: number }
type Thread = { id: string; title: string; messages: { role: string; content: string }[] }
type Board = { jobs: Job[]; checked: number; history: Archive[] }
const labels: Record<string, string> = {
  queued: "Na fila",
  running: "Executando",
  late: "Atrasada",
  failed: "Falhou",
  done: "Concluída",
  interrupted: "Interrompida",
  cancelled: "Cancelada",
}
const when = (timestamp: number) => new Date(timestamp).toLocaleString("pt-BR")
const supported = ["nvidia", "deepseek", "openai", "google", "groq", "openrouter", "opencode"]
export function DotWorker(props: { account: string }) {
  const bridge = getKoreBridge()!
  const [board, setBoard] = createSignal<Board>()
  const [model, setModel] = createSignal({ provider: "", model: "", raw: "" })
  const [prompt, setPrompt] = createSignal("")
  const [due, setDue] = createSignal("")
  const [memory, setMemory] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal("")
  const [notice, setNotice] = createSignal("")
  const [failed, setFailed] = createSignal(false)
  const [history, setHistory] = createSignal(enabledHistory(props.account))
  const [thread, setThread] = createSignal<Thread>()
  const [context, setContext] = createSignal(false)
  const free = () => model().provider === "opencode" && model().model.endsWith("-free")
  const available = () => supported.includes(model().provider)
  const jobs = () => board()?.jobs || []
  const running = () => jobs().filter((j) => j.state === "running")
  const pending = () =>
    jobs()
      .filter((j) => j.state === "queued")
      .sort((a, b) => a.due - b.due)
  let token: HTMLInputElement | undefined,
    loading = false,
    disposed = false
  const call = (data: Record<string, unknown>) => bridge.dotWorker!({ ...data, account: props.account })
  const fail = (e: unknown) =>
    setError(e instanceof Error ? e.message.split("Error: ").at(-1) || "Erro" : "Falha na nuvem.")
  function chip() {
    const el = Array.from(
      document.querySelectorAll<HTMLElement>('[data-action="composer-model"][data-kore-model]'),
    ).find((x) => x.getClientRects().length && x.checkVisibility())
    return { raw: el?.dataset.koreProvider || "", model: el?.dataset.koreModel || "" }
  }
  async function updateModel() {
    const selected = chip()
    if (!selected.raw || !selected.model) return
    if (model().model === selected.model && model().raw === selected.raw) return
    if (token) token.value = ""
    const provider = await call({ action: "resolve", provider: selected.raw })
    if (!disposed) setModel({ ...selected, provider })
  }
  async function refresh() {
    if (loading || disposed) return
    loading = true
    try {
      const data: Board = await call({ action: "dashboard" })
      setBoard(data)
      setFailed(false)
    } catch (e) {
      setFailed(true)
      fail(e)
    } finally {
      loading = false
    }
  }
  async function probe() {
    if (busy()) return
    setBusy(true)
    setError("")
    setNotice("")
    try {
      const { id } = await call({ action: "submit", probe: true })
      setNotice("Teste na fila. Aguardando confirmação do Worker…")
      for (let i = 0; i < 8 && !disposed; i++) {
        await new Promise((r) => setTimeout(r, 4500))
        await refresh()
        const job = jobs().find((j) => j.id === id)
        if (job?.state === "done") {
          setNotice("Worker confirmado às " + when(job.at!))
          return
        }
        if (job?.state === "failed") throw Error("Falha no teste do Worker.")
      }
      setNotice("Teste ainda sem confirmação. Consulte Atividade.")
    } catch (e) {
      setNotice("")
      fail(e)
    } finally {
      setBusy(false)
    }
  }
  async function send() {
    if (busy() || !prompt().trim()) return
    setBusy(true)
    setError("")
    setNotice("")
    try {
      const selected = chip()
      if (!available() || selected.raw !== model().raw || selected.model !== model().model)
        throw Error("Confira o modelo selecionado no chat.")
      const data = await call({
        action: "submit",
        provider: model().provider,
        model: model().model,
        key: token?.value.trim(),
        prompt: prompt().trim(),
        memory: memory(),
        zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        due: due() ? new Date(due()).getTime() : undefined,
        thread: context() ? thread()?.id : undefined,
      })
      setNotice("Recebida pela fila · " + when(data.due) + " · Pode desligar o PC.")
      setPrompt("")
      setDue("")
      if (token) token.value = ""
      await refresh()
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }
  onMount(() => {
    const poll = () => void updateModel().catch(fail)
    poll()
    void refresh()
    const t = setInterval(poll, 1500)
    const timer = setInterval(() => {
      if (!document.hidden) void refresh()
    }, 30000)
    onCleanup(() => {
      disposed = true
      clearInterval(t)
      clearInterval(timer)
    })
  })
  return (
    <section class="dot-worker">
      <div class="dc-controls">
        <strong>Worker</strong>
        <span>{failed() ? "Sem conexão" : board() ? "Servidor conectado" : "Verificando servidor…"}</span>
        <button disabled={busy()} onClick={() => void probe()}>
          Testar Worker
        </button>
        <button onClick={() => void refresh()}>Atualizar</button>
      </div>
      <Show when={jobs().find((j) => j.state === "done")}>
        {(job) => (
          <small>
            Última execução confirmada · {when(job().at!)} · {job().model}
          </small>
        )}
      </Show>
      <small>
        {running().length} em execução · {pending().length} na fila ·{" "}
        {pending().length ? "Próxima às " + when(pending()[0].due) : "Sem agendamento"}
      </small>
      <Show when={board()}>
        <small>Última consulta · {when(board()!.checked)}</small>
      </Show>
      <Show when={notice()}>
        <p role="status">{notice()}</p>
      </Show>
      <Show when={error()}>
        <p role="alert">{error()}</p>
      </Show>
      <details>
        <summary>Nova tarefa na nuvem</summary>
        <form
          class="worker-form"
          onSubmit={(e) => {
            e.preventDefault()
            void send()
          }}
        >
          <strong>{model().model ? model().provider + " / " + model().model : "Selecione um modelo no chat"}</strong>
          <Show
            when={available()}
            fallback={
              <p>Este modelo depende do PC ou ainda não tem um conector remoto. Nenhuma tarefa será enviada.</p>
            }
          >
            <p>
              O servidor executa uma solicitação de texto, mesmo com o PC desligado. Sem acesso a arquivos, aplicativos
              ou ferramentas locais.
            </p>
            <textarea
              required
              maxlength={12000}
              disabled={busy()}
              placeholder="Ex. Organize minhas tarefas por prioridade"
              value={prompt()}
              onInput={(e) => setPrompt(e.currentTarget.value)}
            />
            <label>
              Executar agora ou agendar até seis dias{" "}
              <input type="datetime-local" value={due()} onInput={(e) => setDue(e.currentTarget.value)} />
            </label>
            <label>
              <input type="checkbox" checked={memory()} onChange={(e) => setMemory(e.currentTarget.checked)} /> Incluir
              até 50 registros recentes do Dot
            </label>
            <Show when={thread()}>
              <label>
                <input type="checkbox" checked={context()} onChange={(e) => setContext(e.currentTarget.checked)} />{" "}
                Continuar a conversa aberta no histórico (20 mensagens)
              </label>
            </Show>
            <Show when={!free()}>
              <input
                ref={token}
                type="password"
                required
                autocomplete="off"
                placeholder={"Chave de " + model().provider + " para esta execução"}
              />
              <small>Chave criptografada na fila por até 7 dias. O provedor pode cobrar pelo uso.</small>
            </Show>
            <button disabled={busy() || !prompt().trim()}>
              {busy() ? "Enviando…" : due() ? "Agendar tarefa" : "Executar na nuvem"}
            </button>
          </Show>
        </form>
      </details>
      <details>
        <summary>Atividade · {jobs().length}</summary>
        <For each={jobs()} fallback={<p>Nenhuma tarefa na nuvem.</p>}>
          {(j) => (
            <details>
              <summary>
                {labels[j.state]} · {when(j.at || j.due)} · {j.model}
              </summary>
              <p>{j.prompt}</p>
              <p>{j.content || j.error}</p>
              <Show when={["queued", "late"].includes(j.state)}>
                <button onClick={() => void call({ action: "cancel", job: j.id }).then(refresh).catch(fail)}>
                  Cancelar tarefa
                </button>
              </Show>
            </details>
          )}
        </For>
      </details>
      <details>
        <summary>Conversas · {board()?.history.length || 0}</summary>
        <label>
          <input
            type="checkbox"
            checked={history()}
            onChange={(e) => {
              setHistory(e.currentTarget.checked)
              toggleHistory(props.account, history())
            }}
          />{" "}
          Sincronizar o texto de todas as conversas do Dot neste PC, inclusive antigas, com esta conta
        </label>
        <small>{history() ? historyNotice() : "Sincronização de conversas desativada"}</small>
        <div class="dc-records">
          <For each={board()?.history}>
            {(h) => (
              <button
                onClick={() =>
                  void call({ action: "history", thread: h.id })
                    .then((t) => {
                      setContext(false)
                      setThread(t)
                    })
                    .catch(fail)
                }
              >
                {h.id.startsWith("web-") ? "Site" : h.id.startsWith("job-") ? "Worker" : "Kore"} · {when(h.at)}
              </button>
            )}
          </For>
        </div>
        <Show when={thread()}>
          {(t) => (
            <>
              <button
                onClick={() => {
                  setContext(false)
                  setThread(undefined)
                }}
              >
                Fechar conversa
              </button>
              <div class="dc-records">
                <For each={t().messages}>
                  {(m) => (
                    <p>
                      <strong>{m.role === "user" ? "Você" : "Dot"}</strong> {m.content}
                    </p>
                  )}
                </For>
              </div>
            </>
          )}
        </Show>
      </details>
    </section>
  )
}
