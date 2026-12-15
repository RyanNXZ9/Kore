import { createSignal, For, Show, onCleanup, onMount } from "solid-js"
import { createStore } from "solid-js/store"
import { getKoreBridge } from "@/kore/api"
import { useServerSDK } from "@/runtime/server/client"
import { busy, transition, type State, type Event } from "./kore-ai-machine"
import { Offers } from "./offers"
import { KoreLocalModelsInstaller } from "./kore-local-models"
import "./kore-ai.css"

const presets = [
  { name: "Ollama", url: "http://localhost:11434/v1", hint: "Ex. llama3.2", local: true },
  { name: "LM Studio", url: "http://localhost:1234/v1", hint: "ID do modelo carregado", local: true },
  { name: "NVIDIA", url: "https://integrate.api.nvidia.com/v1", hint: "Ex. openai/gpt-oss-120b", local: false },
  { name: "Outra API", url: "", hint: "ID do modelo na API", local: false },
]
export function KoreAI(props: { directory?: string; refresh: () => Promise<void> }) {
  const sdk = useServerSDK()
  const bridge = getKoreBridge()
  const [skyBusy, setSkyBusy] = createSignal(false)
  const [connected, setConnected] = createSignal(false)
  const [skyStatus, setSkyStatus] = createSignal("")
  async function connectSky(action: "login" | "register" | "disconnect" | "status") {
    if (!bridge?.sky || skyBusy()) return
    setSkyBusy(true)
    if (action === "login" || action === "register")
      setSkyStatus("Conclua o acesso na janela do Skynet. Guarde seu código pessoal.")
    try {
      const result = await bridge.sky(action)
      setConnected(result.connected)
      setSkyStatus(
        result.error ||
          (result.connected ? "Selecione SKYNETchat 4.6 em Free. Ferramentas experimentais. " : "") +
            (result.temporary ? "Sessão temporária. Guarde seu código." : ""),
      )
      if (action !== "status") {
        const location = props.directory ? { directory: props.directory } : undefined
        const signal = AbortSignal.timeout(10000)
        for (let i = 0; i < 20; i++) {
          const list = await sdk.api.integration.list({ location }, { signal })
          if (list.data.some((entry) => entry.id === "kore-skynet") === result.connected) break
          if (i === 19) setSkyStatus("O catálogo de modelos ainda não confirmou a alteração.")
          await new Promise((resolve) => setTimeout(resolve, 300))
        }
        await props.refresh()
      }
    } catch {
      setSkyStatus("Não foi possível atualizar o provedor. Confira a conexão.")
    } finally {
      setSkyBusy(false)
    }
  }
  onMount(() => {
    if (sdk.server.type === "sidecar") void connectSky("status")
  })
  const [state, setState] = createSignal<State>({ type: "ready" })
  const dispatch = (event: Event) => setState((current) => transition(current, event))
  const [form, set] = createStore({
    index: 0,
    name: presets[0].name,
    url: presets[0].url,
    model: "",
    models: [] as string[],
  })
  const preset = () => presets[form.index]
  let password!: HTMLInputElement
  const send = (text: string, error = false) => dispatch({ type: "result", text, error })
  onCleanup(() => dispatch({ type: "dispose" }))
  const change = (index: number) => {
    const p = presets[index]
    set({ index, name: index === 3 ? "" : p.name, url: p.url, model: "", models: [] })
    password.value = ""
    dispatch({ type: "edit" })
  }
  async function discover() {
    if (busy(state())) return
    dispatch({ type: "load" })
    try {
      const models = await bridge!.aiModels!(form.url)
      if (!models.length) throw Error()
      set({ models, model: models.includes(form.model) ? form.model : models[0] })
      send(models.length + " modelos disponíveis.")
    } catch {
      send("Não consegui listar os modelos. Confira o servidor ou digite o ID manualmente.", true)
    }
  }
  async function save(e: SubmitEvent) {
    e.preventDefault()
    if (busy(state())) return
    dispatch({ type: "save" })
    const key = password.value.trim()
    const location = props.directory ? { directory: props.directory } : undefined
    let registered = false
    try {
      if (!preset().local && !key) return send("Informe a chave da API.", true)
      const id = await bridge!.aiProvider!({
        name: form.name,
        url: form.url,
        model: form.model,
        local: preset().local && !key,
      })
      registered = true
      const signal = AbortSignal.timeout(12000)
      for (let i = 0; i < 20; i++) {
        const list = await sdk.api.integration.list({ location }, { signal })
        if (list.data.some((entry) => entry.id === id)) break
        if (i === 19) throw Error()
        await new Promise((resolve) => setTimeout(resolve, 300))
      }
      if (key) await sdk.api.integration.connect.key({ integrationID: id, location, key }, { signal })
      password.value = ""
      await props.refresh().catch(() => undefined)
      send(form.model + " salvo. Selecione o modelo na caixa de mensagem.")
    } catch {
      send(
        registered
          ? "Modelo cadastrado. A conexão ainda não foi confirmada. Tente conectar em Provedores."
          : "Confira os campos e a configuração local. Use HTTPS para APIs externas.",
        true,
      )
    }
  }
  return (
    <Show when={bridge?.aiProvider && sdk.server.type === "sidecar"}>
      <section class="settings-section">
        <h3 class="settings-section-title">IA local e APIs</h3>
        <Show when={bridge?.sky}>
          <section class="kore-ai" style={{ "margin-bottom": "12px" }}>
            <strong>SKYNETchat 4.6 · Free</strong>
            <p>{skyStatus() || "Entre uma vez para usar o modelo no Dot e nos agentes. A sessão fica neste perfil."}</p>
            <div class="kore-field">
              <button disabled={skyBusy()} type="button" onClick={() => connectSky("login")}>
                {connected() ? "Renovar acesso" : "Entrar com código"}
              </button>
              <Show
                when={!connected()}
                fallback={
                  <button disabled={skyBusy()} type="button" onClick={() => connectSky("disconnect")}>
                    Desconectar
                  </button>
                }
              >
                <button disabled={skyBusy()} type="button" onClick={() => connectSky("register")}>
                  Criar conta
                </button>
              </Show>
            </div>
          </section>
        </Show>
        <Offers
          choose={(name) => {
            change(name === "NVIDIA NIM" ? 2 : 3)
            if (form.index === 3) set("name", name)
            password.form?.scrollIntoView({ block: "nearest" })
            password.form?.querySelector<HTMLInputElement>("input[type=url]:not([readonly]),input[list]")?.focus()
          }}
        />
        <form class="kore-ai" onSubmit={save}>
          <fieldset disabled={busy(state())} onInput={() => dispatch({ type: "edit" })}>
            <div class="kore-options">
              <For each={presets}>
                {(item, i) => (
                  <button type="button" aria-pressed={form.index === i()} onClick={() => change(i())}>
                    {item.name}
                  </button>
                )}
              </For>
            </div>
            <p>
              {preset().local
                ? "Inicie o servidor local com um modelo carregado. A chave é opcional."
                : form.index === 2
                  ? "Use uma chave da NVIDIA e o ID de um modelo do catálogo NIM."
                  : "Conecte um serviço compatível com Chat Completions da OpenAI."}
            </p>
            <Show when={form.index === 3}>
              <label>
                Nome do provedor
                <input
                  required
                  maxlength={60}
                  placeholder="Minha IA"
                  value={form.name}
                  onInput={(e) => set("name", e.currentTarget.value)}
                />
              </label>
            </Show>
            <label>
              URL base
              <input
                required
                type="url"
                placeholder="https://api.exemplo.com/v1"
                readOnly={form.index === 2}
                value={form.url}
                onInput={(e) => set({ url: e.currentTarget.value, models: [] })}
              />
            </label>
            <label>
              Modelo
              <div class="kore-field">
                <input
                  list="kore-ai-models"
                  required
                  placeholder={preset().hint}
                  value={form.model}
                  onInput={(e) => set("model", e.currentTarget.value)}
                />
                <Show when={form.index !== 3}>
                  <button type="button" onClick={discover}>
                    {state().type === "loading" ? "Buscando…" : "Buscar modelos"}
                  </button>
                </Show>
              </div>
            </label>
            <datalist id="kore-ai-models">
              <For each={form.models}>{(id) => <option value={id} />}</For>
            </datalist>
            <label>
              Chave da API{preset().local ? " (opcional)" : ""}
              <input
                type="password"
                required={!preset().local}
                ref={password}
                autocomplete="new-password"
                placeholder="Cole sua chave"
              />
            </label>
            <div class="kore-field">
              <p>A chave é salva pelo gerenciador de credenciais do Kore.</p>
              <button type="submit">{state().type === "saving" ? "Salvando…" : "Salvar modelo"}</button>
            </div>
          </fieldset>
          <Show when={state().type === "notice" && state()} keyed>
            {(value) =>
              value.type === "notice" && (
                <p role="status" data-error={value.error}>
                  {value.text}
                </p>
              )
            }
          </Show>
        </form>
        <KoreLocalModelsInstaller refresh={props.refresh} />
      </section>
    </Show>
  )
}
