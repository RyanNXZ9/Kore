import { useDotHistory } from "./dot-history"
import { onCleanup, onMount } from "solid-js"
import { Session } from "@opencode/schema/session"
import { SessionMessage } from "@opencode/schema/session-message"
import type { Tab } from "@/shell/tabs/tabs"
import { useGlobal } from "@/runtime/server/runtime"
import { ServerConnection, useServers } from "@/runtime/server/registry"
import { useTabs } from "@/shell/tabs/tabs"
import { emitKoreToast, getKoreBridge } from "./api"

/**
 * Executa perguntas vindas da Dynamic Island usando SEMPRE o servidor e o modelo ativo do usuário.
 * Funciona tanto para perguntas de texto puro quanto com captura de tela anexada.
 */
export function KoreIslandRelay(props: { current: () => Tab | undefined }) {
  useDotHistory()
  const global = useGlobal()
  const servers = useServers()
  const tabs = useTabs()

  onMount(() => {
    const bridge = getKoreBridge()
    if (!bridge) return

    let last: { prompt: string; imageDataUrl?: string; server: ServerConnection.Key; sessionId: string } | undefined
    const run = async (
      { requestId, prompt, imageDataUrl }: { requestId: string; prompt: string; imageDataUrl?: string },
      open = false,
    ) => {
      try {
        const tab = props.current()
        const activeTab = tab?.type === "session" || tab?.type === "draft" ? tab : undefined
        const conn = servers.visible.find((c) => c.type === "sidecar")
        if (activeTab && conn && activeTab.server !== ServerConnection.key(conn)) {
          throw Error("Selecione uma aba local para usar a Island.")
        }
        if (!conn) {
          await bridge.islandQueryResult?.({
            requestId,
            ok: false,
            error: "Nenhum servidor do Kore conectado no momento.",
          })
          return
        }
        const ctx = global.serverCtx(ServerConnection.key(conn))
        if (!ctx) {
          await bridge.islandQueryResult?.({
            requestId,
            ok: false,
            error: "Servidor do Kore ainda carregando.",
          })
          return
        }

        // Resolve diretório e modelo ativo da sessão atual (ou da sessão mais recente)

        let directory = (await bridge.dotDirectory?.().catch(() => "")) || ""
        let model: { id: string; providerID: string } | undefined

        if (activeTab?.type === "session") {
          const activeSession = await ctx.sdk.api.session.get({ sessionID: activeTab.sessionId }).catch(() => null)
          if (activeSession?.location?.directory) directory = activeSession.location.directory
          if (activeSession?.model?.id && activeSession?.model?.providerID) {
            model = { id: activeSession.model.id, providerID: activeSession.model.providerID }
          }
        } else if (activeTab?.type === "draft" && activeTab.directory) {
          directory = activeTab.directory
        }

        const chip = Array.from(
          document.querySelectorAll<HTMLElement>('[data-action="composer-model"][data-kore-model]'),
        ).find((el) => el.getClientRects().length && el.checkVisibility())
        if (chip?.dataset.koreModel && chip.dataset.koreProvider)
          model = { id: chip.dataset.koreModel, providerID: chip.dataset.koreProvider }
        if (!model) {
          const recent = await ctx.sdk.api.session.list({ limit: 8 }).catch(() => ({ data: [] }))
          const found = recent.data?.find((s) => s.model?.id && s.model?.providerID)
          if (found?.model) {
            model = { id: found.model.id, providerID: found.model.providerID }
          }
        }

        if (!directory) {
          const projs = ctx.projects.list()
          directory = projs[0]?.worktree || "."
        }

        const sessionID = Session.ID.create()
        await ctx.sdk.api.session.create({
          id: sessionID,
          title: "Dynamic Island",
          agent: "dots",
          ...(model ? { model } : {}),
          location: { directory },
        })

        const msgID = SessionMessage.ID.create()
        const hasImage = Boolean(imageDataUrl && imageDataUrl.startsWith("data:image/"))
        const files = hasImage ? [{ uri: imageDataUrl!, name: "tela.png" }] : []

        await ctx.sdk.api.session.prompt({
          sessionID,
          id: msgID,
          delivery: "steer",
          text: hasImage
            ? `[Dynamic Island · Leitura de tela] Responda de forma objetiva em português sobre a imagem anexada:\n${prompt}`
            : `[Dynamic Island] Responda de forma direta e curta em português:\n${prompt}`,
          files,
        } as Parameters<typeof ctx.sdk.api.session.prompt>[0])

        last = { prompt, imageDataUrl, server: ServerConnection.key(conn), sessionId: sessionID }
        if (open) {
          tabs.select(tabs.addSessionTab({ server: last.server, sessionId: last.sessionId }))
          return
        }
        let answer = ""
        let usedModel = model ? model.id : "Modelo ativo"
        let completed = false

        for (let i = 0; i < 220; i++) {
          await new Promise((r) => setTimeout(r, 450))
          const list = await ctx.sdk.api.message
            .list({ sessionID, order: "desc", limit: 10 })
            .catch(() => ({ data: [] }))
          const assistant = list.data?.find((m) => m.type === "assistant") as
            | {
                type: "assistant"
                time?: { completed?: number }
                error?: { message?: string }
                model?: { providerID?: string; id?: string }
                content?: Array<{ type: string; text?: string }>
              }
            | undefined
          if (!assistant) continue
          if (assistant.model?.id) usedModel = assistant.model.id
          if (assistant.error?.message) {
            await bridge.islandQueryResult?.({
              requestId,
              ok: false,
              error: assistant.error.message,
              model: usedModel,
            })
            return
          }
          const text = (assistant.content ?? [])
            .filter((p) => p.type === "text" && typeof p.text === "string")
            .map((p) => p.text)
            .join("\n")
            .trim()
          if (text && assistant.time?.completed && assistant.content?.at(-1)?.type !== "tool") {
            answer = text
            completed = true
            break
          }
        }

        await bridge.islandQueryResult?.({
          requestId,
          ok: completed,
          answer: answer || undefined,
          model: usedModel,
          error: answer
            ? undefined
            : "O modelo ativo não respondeu a tempo. Verifique se há um modelo gratuito/ativo selecionado no Kore.",
        })
      } catch (err) {
        if (open) return emitKoreToast(err instanceof Error ? err.message : "Falha ao abrir no Kore.")
        await bridge.islandQueryResult?.({
          requestId,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }
    const offQuery = bridge.onIslandRunQuery?.((payload) => run(payload))
    const offChat = bridge.onIslandToChat?.(({ prompt, imageDataUrl }) => {
      if (last && last.prompt === prompt && (last.imageDataUrl || "") === (imageDataUrl || "")) {
        tabs.select(tabs.addSessionTab({ server: last.server, sessionId: last.sessionId }))
        return
      }
      void run({ requestId: "", prompt, imageDataUrl }, true)
    })

    onCleanup(() => {
      offQuery?.()
      offChat?.()
    })
  })

  return null
}
