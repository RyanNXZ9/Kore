import { BrowserWindow, WebContentsView, type WebContents } from "electron"
import { tools } from "@opencode/util/kore-tools"

type Frame = { x: number; y: number; width: number; height: number }
type Action = { key: string; command: "open" | "resize" | "close" | "back" | "reload"; name?: string; frame?: Frame }
let active: { key: string; view: WebContentsView; close: () => void } | undefined

export function toolView(sender: WebContents, input: Action) {
  const win = BrowserWindow.fromWebContents(sender)
  if (!win || !input.key) return
  function layout(view: WebContentsView) {
    const f = input.frame
    if (!f || ![f.x, f.y, f.width, f.height].every(Number.isFinite)) return
    const z = sender.getZoomFactor(),
      bounds = win!.getContentBounds()
    const x = Math.max(0, Math.ceil(f.x * z)),
      y = Math.max(80, Math.ceil(f.y * z))
    const width = Math.min(bounds.width - x, Math.floor(f.width * z)),
      height = Math.min(bounds.height - y, Math.floor(f.height * z))
    view.setVisible(width > 0 && height > 0)
    if (width > 0 && height > 0) view.setBounds({ x, y, width, height })
  }
  if (input.command !== "open") {
    if (!active || input.key !== active.key) return
    const { view } = active
    if (input.command === "close") active.close()
    if (input.command === "resize") layout(view)
    if (input.command === "back" && view.webContents.navigationHistory.canGoBack())
      view.webContents.navigationHistory.goBack()
    if (input.command === "reload") view.webContents.reload()
    return
  }
  const tool = tools.find((t) => t.name === input.name)
  if (!tool) throw Error("Ferramenta desconhecida")
  active?.close()
  const preferences = {
    sandbox: true,
    nodeIntegration: false,
    contextIsolation: true,
    webSecurity: true,
    partition: "persist:kore-service-" + encodeURIComponent(tool.name).replace(/%/g, "_"),
  }
  const view = new WebContentsView({ webPreferences: preferences })
  const wc = view.webContents
  wc.session.setPermissionRequestHandler((_w, _permission, done) => done(false))
  wc.session.setPermissionCheckHandler(() => false)
  const secure = (url: string) => url.startsWith("https://")
  function restrict(child: WebContents) {
    child.on("will-navigate", (e, url) => {
      if (!secure(url)) e.preventDefault()
    })
    child.on("will-redirect", (e, url) => {
      if (!secure(url)) e.preventDefault()
    })
    child.setWindowOpenHandler(({ url }) =>
      secure(url)
        ? { action: "allow", overrideBrowserWindowOptions: { webPreferences: preferences } }
        : { action: "deny" },
    )
    child.on("did-create-window", (popup) => restrict(popup.webContents))
  }
  restrict(wc)
  const close = () => {
    if (active?.view !== view) return
    active = undefined
    sender.removeListener("destroyed", close)
    sender.removeListener("did-start-navigation", onNavigate)
    sender.removeListener("render-process-gone", close)
    if (!win!.isDestroyed()) win!.contentView.removeChildView(view)
    if (!wc.isDestroyed()) wc.close({ waitForBeforeUnload: false })
  }
  const onNavigate = (_e: unknown, _url: string, inPlace: boolean, main: boolean) => {
    if (main && !inPlace) close()
  }
  active = { key: input.key, view, close }
  sender.once("destroyed", close)
  sender.on("did-start-navigation", onNavigate)
  sender.once("render-process-gone", close)
  win.contentView.addChildView(view)
  layout(view)
  return wc.loadURL(tool.url).catch((e) => {
    if (active?.view !== view || e.code === "ERR_ABORTED") return
    close()
    throw Error("O serviço recusou a abertura interna. Use o navegador externo.")
  })
}
