import { createSignal, onMount, onCleanup } from "solid-js"
import { getKoreBridge } from "./api"
import { useGlobal } from "@/runtime/server/runtime"
import { ServerConnection, useServers } from "@/runtime/server/registry"

export const [historyNotice, notice] = createSignal("")
const key = (id: string) => "kore.history.v1." + id
export function enabledHistory(account: string) {
  return !!localStorage.getItem(key(account))
}
export function toggleHistory(account: string, enabled: boolean) {
  if (enabled) localStorage.setItem(key(account), "1")
  else localStorage.removeItem(key(account))
  notice("")
  window.dispatchEvent(new Event("kore-history-sync"))
}

export function useDotHistory() {
  const global = useGlobal(),
    servers = useServers()
  onMount(() => {
    let busy = false,
      stopped = false
    const bridge = getKoreBridge()
    async function run() {
      if (stopped || busy || !bridge?.dotWorker || !bridge.dotCloud) return
      busy = true
      try {
        const { account, enabled } = await bridge.dotCloud("status")
        if (!enabled || !account || !enabledHistory(account)) return
        const conn = servers.visible.find((c) => c.type === "sidecar")
        if (!conn) return
        const api = global.serverCtx(ServerConnection.key(conn))?.sdk.api
        if (!api) return
        const directory = await bridge.dotDirectory?.()
        if (!directory) return
        const path = (x: string) => x.replaceAll("\\", "/").toLowerCase().replace(/\/$/, "")
        let cursor: string | undefined,
          count = 0
        let failed = 0
        const active = () => !stopped && enabledHistory(account)
        do {
          const page = await api.session.list({ parentID: null, order: "desc", limit: 100, cursor })
          for (const s of page.data) {
            if (!active()) return
            if (s.agent !== "dots" || path(s.location.directory || "") !== path(directory)) continue
            if (s.time.busy && (!s.time.idle || s.time.idle < s.time.busy)) continue
            const thread = "pc-" + s.id
            const cache = key(account) + "." + s.id
            if (localStorage.getItem(cache) === String(s.time.updated)) {
              count++
              continue
            }
            const messages: { role: string; content: string }[] = []
            let next: string | undefined
            do {
              const rows = await api.message.list({ sessionID: s.id, limit: 200, order: "asc", cursor: next })
              for (const m of rows.data) {
                if (m.type === "user" && m.text?.trim()) messages.push({ role: "user", content: m.text })
                if (m.type === "assistant" && m.agent === "dots" && m.time.completed) {
                  const content = m.content
                    .map((p) => (p.type === "text" ? p.text : ""))
                    .join("")
                    .trim()
                  if (content) messages.push({ role: "assistant", content })
                }
              }
              next = rows.cursor.next || undefined
            } while (next && active())
            if (!active()) return
            if (!messages.length) continue
            notice("Sincronizando conversas…")
            try {
              await bridge.dotWorker({ action: "archive", account, thread, messages })
            } catch {
              failed++
              continue
            }
            localStorage.setItem(cache, String(s.time.updated))
            count++
          }
          cursor = page.cursor.next || undefined
        } while (cursor && active())
        if (active())
          notice(
            (failed ? failed + " pendentes · " : "") +
              count +
              " conversas sincronizadas · " +
              new Date().toLocaleTimeString("pt-BR"),
          )
      } catch (e) {
        notice(e instanceof Error ? e.message.split("Error: ").at(-1) || "Erro" : "Falha ao sincronizar o histórico.")
      } finally {
        busy = false
      }
    }
    const timer = setInterval(() => void run(), 45000)
    window.addEventListener("kore-history-sync", run)
    void run()
    onCleanup(() => {
      stopped = true
      clearInterval(timer)
      window.removeEventListener("kore-history-sync", run)
    })
  })
}
