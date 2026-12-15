import { getKoreBridge } from "./api"

export function showKoreMap(url: string) {
  const modal = document.createElement("dialog")
  const frame = document.createElement("iframe")
  modal.style.cssText =
    "position:fixed;inset:var(--titlebar-height, 44px) 8px 8px;margin:0;padding:0;background:var(--v2-background-bg-deep);border:1px solid var(--v2-border-border-base);border-radius:14px;max-width:none;max-height:none;width:auto;height:auto;overflow:hidden"
  frame.style.cssText = "display:block;width:100%;height:100%;border:0"
  frame.title = "Mapa do projeto"
  frame.setAttribute("sandbox", "allow-scripts allow-same-origin")
  frame.src = url
  const origin = new URL(url).origin
  // The loopback graph page cannot inherit CSS variables from the desktop renderer.
  const syncTheme = () => {
    const style = getComputedStyle(modal)
    const read = (token: string) => style.getPropertyValue("--v2-" + token).trim()
    frame.contentWindow?.postMessage(
      {
        type: "kore:map-theme",
        colors: {
          accent: read("text-text-accent") || read("background-bg-accent"),
          ink: read("text-text-base"),
          muted: read("text-text-muted"),
          line: read("border-border-base"),
          panel: read("background-bg-layer-01"),
          surface: read("background-bg-base"),
          deep: read("background-bg-deep"),
        },
      },
      origin,
    )
  }
  let pending = 0
  const observer = new MutationObserver(() => {
    cancelAnimationFrame(pending)
    pending = requestAnimationFrame(syncTheme)
  })
  observer.observe(document.documentElement, { attributes: true })
  observer.observe(document.body, { attributes: true })
  observer.observe(document.head, { childList: true, subtree: true, characterData: true })
  frame.onload = syncTheme
  let question = ""
  const receive = (event: MessageEvent) => {
    if (event.source !== frame.contentWindow || event.origin !== origin) return
    if (event.data?.type === "kore:file-question" && typeof event.data.text === "string") {
      question = event.data.text.slice(0, 16000)
      frame.contentWindow?.postMessage("kore:map-close", origin)
      return
    }
    if (event.data !== "kore:map-closed") return
    modal.close()
  }
  window.addEventListener("message", receive)
  modal.oncancel = (event) => {
    event.preventDefault()
    frame.contentWindow?.postMessage("kore:map-close", origin)
  }
  modal.onclose = () => {
    window.removeEventListener("message", receive)
    observer.disconnect()
    cancelAnimationFrame(pending)
    modal.remove()
    if (question) window.dispatchEvent(new CustomEvent("kore:file-question", { detail: question }))
    void getKoreBridge()?.closeGraph?.(url)
  }
  modal.append(frame)
  document.body.append(modal)
  modal.showModal()
  frame.focus()
}
