import { DotWorker } from "./dot-worker"
import { createSignal, onMount, onCleanup, Show, For } from "solid-js"
import { getKoreBridge } from "./api"

export function DotCloud() {
  const bridge = getKoreBridge()
  const cloud = bridge?.dotCloud
  type Status = Awaited<ReturnType<NonNullable<typeof cloud>>>
  const [status, setStatus] = createSignal<Status>({ enabled: false })
  const [busy, setBusy] = createSignal(false)
  const [include, setInclude] = createSignal(false)
  const [draft, setDraft] = createSignal("")
  const [edit, setEdit] = createSignal("")
  const [filter, setFilter] = createSignal("")
  const [remove, setRemove] = createSignal("")
  const clear = () => {
    setEdit("")
    setDraft("")
    setRemove("")
  }
  let panel!: HTMLDetailsElement
  async function run(action: Parameters<NonNullable<typeof cloud>>[0] | "login", id?: string) {
    if (!cloud || busy()) return
    setBusy(true)
    try {
      if (action === "login") await bridge?.siteProfileLogin?.()
      const account = status().account
      const next = await cloud(
        action === "login" ? "status" : action,
        account ? { account, id, text: action === "save" ? draft().trim() : undefined } : undefined,
      )
      if (next.saved || next.account !== account || !next.enabled) clear()
      if (!next.canImport || next.account !== account) setInclude(false)
      setStatus(next)
    } catch (e) {
      const msg = e instanceof Error ? e.message.split("Error: ").at(-1) : ""
      setStatus((old) => ({ ...old, error: msg || "Não foi possível atualizar. Confira a conta." }))
    } finally {
      setBusy(false)
    }
  }
  onMount(() => {
    void run("status")
    const timer = setInterval(() => {
      if (panel?.open) void run("status")
    }, 30000)
    onCleanup(() => clearInterval(timer))
  })
  const records = () =>
    status().memories?.filter((m) => m.text.toLowerCase().includes(filter().trim().toLowerCase())) ?? []
  return (
    <Show when={cloud}>
      <details
        ref={panel}
        class="dot-cloud"
        onToggle={(e) => {
          if (e.currentTarget.open) void run("status")
        }}
      >
        <summary>
          <span>Dot Cloud</span>
          <small>
            {busy()
              ? "Atualizando…"
              : !status().account
                ? "Conectar"
                : status().error
                  ? "Verificar sincronização"
                  : status().enabled
                    ? "Sincronização ativa"
                    : "Sincronização pausada"}
          </small>
        </summary>
        <div class="dc-body">
          <Show
            when={status().account}
            fallback={
              <>
                <p>Entre para acessar suas memórias neste computador.</p>
                <button type="button" disabled={busy()} onClick={() => run("login")}>
                  Entrar no Kore com Discord
                </button>
              </>
            }
          >
            <div class="dc-controls">
              <strong>{status().name}</strong>
              <Show when={status().enabled}>
                <span>
                  {status().total} registros ·{" "}
                  {status().synced
                    ? new Date(status().synced!).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })
                    : "Pendente"}
                </span>
                <button disabled={busy()} onClick={() => run("sync")}>
                  Sincronizar agora
                </button>
                <button disabled={busy()} onClick={() => run("pause")}>
                  Pausar
                </button>
              </Show>
            </div>
            <Show
              when={status().enabled}
              fallback={
                <>
                  <p>
                    Sincronize memórias, notas, agenda, tarefas e ativos. O servidor criptografa os dados em um canal
                    privado do Discord.
                  </p>
                  <Show when={status().canImport}>
                    <label>
                      <input
                        type="checkbox"
                        checked={include()}
                        onChange={(e) => setInclude(e.currentTarget.checked)}
                      />{" "}
                      Incluir os registros locais deste PC
                    </label>
                  </Show>
                  <button disabled={busy()} onClick={() => run(include() ? "import" : "enable")}>
                    Ativar sincronização
                  </button>
                </>
              }
            >
              <Show when={status().account} keyed>
                {(id) => <DotWorker account={id} />}
              </Show>
              <form
                class="dc-controls"
                onSubmit={(e) => {
                  e.preventDefault()
                  void run("save", edit() || undefined)
                }}
              >
                <input
                  aria-label="Memória do Dot"
                  placeholder="O que o Dot deve lembrar?"
                  maxlength={1500}
                  value={draft()}
                  disabled={busy()}
                  onInput={(e) => setDraft(e.currentTarget.value)}
                />
                <button disabled={!draft().trim() || busy()}>{edit() ? "Salvar alteração" : "Guardar"}</button>
                <Show when={edit()}>
                  <button type="button" onClick={clear}>
                    Cancelar
                  </button>
                </Show>
              </form>
              <Show when={(status().memories?.length ?? 0) > 4}>
                <input
                  aria-label="Buscar memórias"
                  placeholder="Buscar memórias"
                  value={filter()}
                  onInput={(e) => setFilter(e.currentTarget.value)}
                />
              </Show>
              <div class="dc-records">
                <For each={records()} fallback={<p>{filter() ? "Nenhum resultado." : "Nenhuma memória salva."}</p>}>
                  {(m) => (
                    <div class="dc-controls">
                      <span>{m.text}</span>
                      <button
                        disabled={busy()}
                        onClick={() => {
                          setEdit(m.id)
                          setDraft(m.text)
                          setRemove("")
                        }}
                      >
                        Editar
                      </button>
                      <button
                        disabled={busy()}
                        onClick={() => (remove() === m.id ? run("remove", m.id) : setRemove(m.id))}
                      >
                        {remove() === m.id ? "Confirmar remoção" : "Remover"}
                      </button>
                      <Show when={remove() === m.id}>
                        <button onClick={() => setRemove("")}>Cancelar</button>
                      </Show>
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </Show>
          <Show when={status().error && status().account}>
            <p role="alert">{status().error}</p>
          </Show>
        </div>
      </details>
    </Show>
  )
}
