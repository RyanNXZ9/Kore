import { createEffect, createSignal, onCleanup, onMount, Show } from "solid-js"
import { Portal } from "solid-js/web"
import { arena } from "./signal-vault"
import "./signal-vault.css"

function GameWindow(props: { working: boolean; close: () => void }) {
  let dialog!: HTMLDialogElement
  let canvas!: HTMLCanvasElement
  let game: ReturnType<typeof arena> | undefined
  onMount(() => {
    dialog.showModal()
    canvas.focus()
    game = arena(canvas)
  })
  createEffect(() => {
    if (!props.working) game?.pause()
  })
  onCleanup(() => {
    game?.dispose()
    dialog.close()
  })
  return (
    <dialog
      ref={dialog}
      class="kore-arcade"
      aria-label="Signal Vault"
      onCancel={props.close}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div class="vault-bar">
        <strong>Signal Vault</strong>
        <span role="status">{props.working ? "Modelo trabalhando…" : "O modelo terminou"}</span>
        <button type="button" onClick={props.close}>
          Voltar ao chat · Esc
        </button>
      </div>
      <canvas ref={canvas} tabIndex={0} aria-label="Arena de drones" width={360} height={204} />
      <p>WASD para mover · ← → para girar · Espaço para disparar · P para pausar</p>
    </dialog>
  )
}

export function WaitingGame(props: { working: boolean }) {
  const [open, setOpen] = createSignal(false)
  return (
    <>
      <Show when={props.working}>
        <button
          type="button"
          data-composer-pill=""
          title="Jogar Signal Vault enquanto o modelo trabalha"
          onClick={() => setOpen(true)}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.7"
            stroke-linecap="round"
          >
            <path d="M8 5h8c3 0 4 3 5 8s0 8-3 6l-4-4h-4l-4 4c-3 2-4-1-3-6S5 5 8 5Z M6 10h4 M8 8v4 M15 11h.2 M18 9h.2" />
          </svg>
          Jogar
        </button>
      </Show>
      <Show when={open()}>
        <Portal>
          <GameWindow working={props.working} close={() => setOpen(false)} />
        </Portal>
      </Show>
    </>
  )
}
