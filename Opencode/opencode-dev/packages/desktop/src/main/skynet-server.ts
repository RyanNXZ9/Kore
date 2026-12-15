import { createServer } from "node:http"
import { randomBytes } from "node:crypto"
import { modelID, relayChat } from "./skynet-chat"

export async function serveSkynet(post: (body: string, signal: AbortSignal) => Promise<Response>) {
  const token = randomBytes(32).toString("hex")
  const server = createServer(async (req, res) => {
    if (
      req.method !== "POST" ||
      req.url !== "/v1/chat/completions" ||
      req.headers.origin ||
      req.headers.host !== "127.0.0.1:" + req.socket.localPort ||
      req.headers.authorization !== "Bearer " + token
    ) {
      res.writeHead(403).end()
      return
    }
    const stop = new AbortController()
    res.once("close", () => stop.abort())
    try {
      const parts: Buffer[] = []
      let size = 0
      for await (const data of req) {
        if ((size += data.length) > 4_000_000) {
          res.writeHead(413).end()
          return
        }
        parts.push(data)
      }
      const input = JSON.parse(Buffer.concat(parts).toString("utf8"))
      res.setHeader("Content-Type", input.stream ? "text/event-stream" : "application/json")
      res.setHeader("Cache-Control", "no-store")
      await relayChat(
        input,
        (body) => post(body, AbortSignal.any([stop.signal, AbortSignal.timeout(180000)])),
        (s) => {
          res.write(s)
        },
      )
      res.end()
    } catch (error) {
      if (res.headersSent) {
        res.destroy()
        return
      }
      const message =
        error instanceof Error && !(error instanceof SyntaxError) && !(error instanceof TypeError)
          ? error.message
          : "Não foi possível processar a conversa do Skynet."
      res
        .writeHead(400, { "Content-Type": "application/json" })
        .end(JSON.stringify({ error: { message, type: "skynet_error" } }))
    }
  })
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", resolve)
  })
  const address = server.address()
  if (!address || typeof address === "string") {
    server.close()
    throw Error("Erro de conexão local.")
  }
  return {
    config: {
      name: "SKYNETchat",
      package: "@opencode/ai/providers/openai-compatible",
      settings: { baseURL: "http://127.0.0.1:" + address.port + "/v1", apiKey: token },
      models: {
        [modelID]: { name: "SKYNETchat 4.6 Free", capabilities: { tools: true, input: ["text"], output: ["text"] } },
      },
    },
    close() {
      server.close()
      server.closeAllConnections()
    },
  }
}
