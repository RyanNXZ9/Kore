import { createSignal, onCleanup, onMount, Show } from "solid-js"
import { emitKoreToast, getKoreBridge } from "./api"

const [workflowActive, setActive] = createSignal(false)
export { workflowActive }

export function WorkflowPanel() {
  const [title, setTitle] = createSignal("")
  let generation = 0

  function back() {
    if (!workflowActive()) return
    generation++
    delete document.documentElement.dataset.workflowOpen
    setActive(false)
    void getKoreBridge()?.workflowClose?.()
  }

  async function toggle() {
    if (workflowActive()) return back()
    const id = ++generation
    setTitle("")
    window.dispatchEvent(new CustomEvent("kore:dock-exclusive", {detail:{owner:"workflows"}}))
    document.documentElement.dataset.workflowOpen = "1"
    setActive(true)
    try {
      const result = await getKoreBridge()?.workflowOpen?.()
      if (id !== generation) return
      if (!result?.title) throw Error(result?.error || "Falha ao abrir o n8n.")
      setTitle(result.title)
    } catch (error) {
      if (id !== generation) return
      back()
      emitKoreToast(error instanceof Error ? error.message : "Falha ao abrir o n8n.")
    }
  }

  function track(element: HTMLDivElement) {
    const canvas = document.createElement("canvas")
    canvas.width = canvas.height = 1
    const ctx = canvas.getContext("2d", { willReadFrequently: true })
    let previous = ""
    function syncTheme() {
      if (!ctx || !element.isConnected) return
      const style = getComputedStyle(element)
      const tokens = ["--background-base", "--background-strong", "--surface-base", "--surface-raised-strong",
        "--text-strong", "--text-weak", "--border-base", "--border-focus"]
      const values = tokens.map(token => style.getPropertyValue(token).trim())
      const key = values.join("|")
      if (previous === key) return
      previous = key
      // Flatten translucent surfaces against the workspace before crossing into the native view.
      const colors = values.map((value, i) => {
        ctx.fillStyle = "#121719"
        ctx.fillRect(0, 0, 1, 1)
        ctx.fillStyle = values[0]
        ctx.fillRect(0, 0, 1, 1)
        ctx.fillStyle = ["#121719", values[0], values[0], values[2], "#eeeeee", "#aeb8ba", "#475256", "#70e8bf"][i]
        if (value && CSS.supports("color", value)) ctx.fillStyle = value
        ctx.fillRect(0, 0, 1, 1)
        return "#" + Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3), byte => byte.toString(16).padStart(2, "0")).join("")
      })
      getKoreBridge()?.workflowTheme?.(colors)
    }
    const theme = new MutationObserver(syncTheme)
    for (const root of [document.documentElement, document.body]) theme.observe(root, { attributes: true })
    theme.observe(document.head, { childList: true, subtree: true, characterData: true })
    const measure = () => {
      syncTheme()
      const { x, y, width, height } = element.getBoundingClientRect()
      getKoreBridge()?.workflowBounds?.({ x, y, width, height })
    }
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    window.addEventListener("resize", measure)
    onCleanup(() => {
      theme.disconnect()
      observer.disconnect()
      window.removeEventListener("resize", measure)
    })
  }

  function outside(event: Event) {
    if (event.target instanceof Element && !event.target.closest("[data-workflow-panel],[data-workflow-toggle],.ksb-rail")) back()
  }
  function key(event: KeyboardEvent) {
    if (workflowActive() && event.altKey && event.key === "ArrowLeft") {
      event.preventDefault()
      event.stopImmediatePropagation()
      back()
    }
  }
  onMount(() => {
    window.addEventListener("kore:workflows", toggle)
    window.addEventListener("kore:workflow-back", back)
    window.addEventListener("click", outside, true)
    window.addEventListener("keydown", key, true)
    onCleanup(() => {
      window.removeEventListener("kore:workflows", toggle)
      window.removeEventListener("kore:workflow-back", back)
      window.removeEventListener("click", outside, true)
      window.removeEventListener("keydown", key, true)
      back()
    })
  })

  return (
    <Show when={workflowActive()}>
      <section data-workflow-panel aria-label="Automações" class="absolute inset-0 z-50 flex flex-col bg-background-base text-text-strong"
        style={{ "-webkit-app-region": "no-drag", background: "var(--background-base)" }}>
        <div class="flex h-11 shrink-0 items-center gap-3 px-3 border-b border-border-weak-base text-sm">
          <button type="button" class="flex items-center gap-2 rounded-md px-3 h-8 bg-surface-base-hover hover:bg-surface-base-active"
            title="Voltar ao Kore (Alt + ←)" onClick={back}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M7 3 2 8l5 5M2 8h12"/></svg>
            Voltar ao Kore
          </button>
          <strong>Automações</strong>
          <span class="truncate text-text-weak">{title() || "n8n"}</span>
        </div>
        <div ref={track} class="flex-1 min-h-0 grid place-items-center">
          <Show when={!title()}><span role="status">Abrindo o n8n… A primeira abertura pode levar alguns minutos.</span></Show>
        </div>
      </section>
    </Show>
  )
}
