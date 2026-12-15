import { For, Show, createSignal, onMount } from "solid-js"
import { createStore } from "solid-js/store"
import { getKoreBridge, emitKoreToast } from "./api"
import { DotCloud } from "./dot-cloud"
import { DotDashboard } from "./dot-dashboard"
import "./dot.css"

const colors = ["#f4f5ff", "#82efd5", "#ffbd99", "#c3b2ff"]
const names = ["Nuvem", "Menta", "Pêssego", "Lilás"]
const [profile, setProfile] = createSignal({ name: "Dot", avatar: 0 })
function loadProfile() {
  const old = profile()
  void getKoreBridge()
    ?.dotProfile?.()
    .then((value) => {
      if (profile() === old) setProfile(value)
    })
    .catch(() => {})
}

function Avatar(props: { index: number }) {
  return (
    <span aria-hidden="true" class="dot-face" style={{ "--dot-color": colors[props.index] }} data-avatar={props.index}>
      <i />
      <i />
    </span>
  )
}

export function DotTyping() {
  return (
    <span class="dot-typing" role="status" aria-label={profile().name + " está digitando"}>
      <i />
      <i />
      <i />
    </span>
  )
}

export function DotButton(props: { side?: boolean; open: () => void }) {
  onMount(loadProfile)
  return (
    <button
      type="button"
      data-titlebar-tab-action
      data-action="kore-dot"
      title={profile().name}
      aria-label={"Abrir " + profile().name}
      class="dot-launch"
      classList={{ "dot-side": props.side }}
      onClick={props.open}
    >
      <Avatar index={profile().avatar} />
      <Show when={props.side}>
        <span>{profile().name}</span>
      </Show>
    </button>
  )
}

export function DotWelcome(props:{compact?:boolean}) {
  onMount(loadProfile)
  let dialog!: HTMLDialogElement
  const [edit, setEdit] = createStore({ ...profile() })
  const [companionOn, setCompanionOn] = createSignal(false)
  const [visualOn, setVisualOn] = createSignal(false)

  onMount(() => {
    void getKoreBridge()
      ?.dotPersonal?.({ action: "state" })
      .then((res) => {
        if (!res?.ok) return
        setCompanionOn(Boolean(res.companion?.enabled))
        setVisualOn(Boolean(res.visualMemory?.config?.enabled))
      })
      .catch(() => {})
  })

  async function toggleCompanion(next?: boolean) {
    const want = typeof next === "boolean" ? next : !companionOn()
    const res = await getKoreBridge()?.dotPersonal?.({ action: "companion.toggle", enabled: want }).catch(() => null)
    if (res?.ok) {
      setCompanionOn(Boolean(res.companion?.enabled))
      emitKoreToast(want ? `${profile().name} solto na área de trabalho!` : `${profile().name} recolhido.`)
    }
  }

  async function toggleVisualMemory(next: boolean) {
    const res = await getKoreBridge()?.dotPersonal?.({ action: "visual.toggle", enabled: next }).catch(() => null)
    if (res?.ok) {
      setVisualOn(Boolean(res.visualMemory?.config?.enabled))
      emitKoreToast(next ? "Memória visual ativada (senhas e bancos são ignorados)." : "Memória visual desativada.")
    }
  }

  function customize() {
    setEdit(profile())
    dialog.showModal()
  }
  async function save(e: SubmitEvent) {
    e.preventDefault()
    try {
      const next = await getKoreBridge()?.dotProfile?.({ ...edit })
      if (!next) throw Error()
      setProfile(next)
      dialog.close()
    } catch {
      emitKoreToast("Não foi possível salvar. Use letras, números, espaços, ponto ou traço.")
    }
  }
  return (
    <section class="dot-welcome" aria-label="Assistente pessoal">
      <div class="dot-hero-wrap">
        <button class="dot-hero" onClick={customize} title="Personalizar assistente">
          <Avatar index={profile().avatar} />
          <strong>{profile().name}</strong>
        </button>
        <Show when={getKoreBridge()?.dotPersonal}>
          <button
            type="button"
            class="dot-release-btn"
            classList={{ active: companionOn() }}
            onClick={() => void toggleCompanion()}
            title="Soltar mascote flutuante andando na área de trabalho"
          >
            <svg width="13" height="13" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7">
              <circle cx="10" cy="7.5" r="4.5" />
              <path d="M5.5 16.5c1.2-2.4 3-3.5 4.5-3.5s3.3 1.1 4.5 3.5" stroke-linecap="round" />
            </svg>
            <span>{companionOn() ? `${profile().name} solto na tela` : `Solte o seu ${profile().name}`}</span>
          </button>
        </Show>
      </div>
      <div class="dot-thread">
        <p>
          Oi! Sou {profile().name}, seu assistente pessoal no Kore. Posso organizar sua agenda, lembrar suas
          preferências e acompanhar o mercado.
        </p>
        <div class="dot-card">
          <Avatar index={profile().avatar} />
          <div>
            <b>{profile().name}</b>
            <small>Meu nome e visual</small>
          </div>
          <button type="button" onClick={customize}>
            Personalizar
          </button>
        </div>
        <p>O que você quer resolver hoje?</p>
      </div>
      <DotCloud />
      <DotDashboard compact={props.compact} accent={colors[profile().avatar]} />
      <dialog ref={dialog} class="dot-edit">
        <form onSubmit={save}>
          <h2>Personalizar assistente</h2>
          <div class="dot-choices">
            <For each={colors}>
              {(_, i) => (
                <button
                  type="button"
                  aria-label={names[i()]}
                  aria-pressed={edit.avatar === i()}
                  onClick={() => setEdit("avatar", i())}
                >
                  <Avatar index={i()} />
                </button>
              )}
            </For>
          </div>
          <label>
            Nome
            <input required maxlength={28} value={edit.name} onInput={(e) => setEdit("name", e.currentTarget.value)} />
          </label>
          <Show when={getKoreBridge()?.dotPersonal}>
            <div class="dot-edit-opts">
              <label class="dot-edit-opt">
                <span>
                  <b>Solte o seu {edit.name || "Dot"}</b>
                  <small>Mascote flutuante andando na área de trabalho</small>
                </span>
                <input
                  type="checkbox"
                  checked={companionOn()}
                  onChange={(e) => void toggleCompanion(e.currentTarget.checked)}
                />
              </label>
              <label class="dot-edit-opt">
                <span>
                  <b>Memória visual</b>
                  <small>Lembra telas e documentos anteriores (ignora senhas/bancos)</small>
                </span>
                <input
                  type="checkbox"
                  checked={visualOn()}
                  onChange={(e) => void toggleVisualMemory(e.currentTarget.checked)}
                />
              </label>
            </div>
          </Show>
          <div class="dot-buttons">
            <button type="button" onClick={() => dialog.close()}>
              Cancelar
            </button>
            <button disabled={!edit.name.trim()} type="submit">
              Salvar
            </button>
          </div>
        </form>
      </dialog>
    </section>
  )
}
