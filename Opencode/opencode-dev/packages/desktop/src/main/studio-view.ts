import { createServer } from "node:http"
import { readFile } from "node:fs/promises"
import { resolve, sep, extname } from "node:path"
import { randomUUID } from "node:crypto"

export async function studioView(folder: string) {
  const key = "/" + randomUUID() + "/"
  const mime: Record<string, string> = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".css": "text/css",
    ".json": "application/json",
    ".svg": "image/svg+xml",
    ".woff2": "font/woff2",
    ".png": "image/png",
    ".wasm": "application/wasm",
  }
  const server = createServer(async (req, res) => {
    try {
      const path = decodeURIComponent((req.url || "").split("?")[0]!)
      if (path === "/favicon.ico") {
        res.writeHead(204)
        res.end()
        return
      }
      if (!path.startsWith(key)) throw Error()
      const file = resolve(folder, path.slice(key.length) || "index.html")
      if (!file.startsWith(resolve(folder) + sep)) throw Error()
      const data = await readFile(file)
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'",
      )
      res.setHeader("Content-Type", mime[extname(file)] || "application/octet-stream")
      res.end(data)
    } catch {
      res.writeHead(404)
      res.end()
    }
  })
  await new Promise<void>((done, fail) => {
    server.once("error", fail)
    server.listen(0, "127.0.0.1", done)
  })
  const address = server.address()
  if (!address || typeof address === "string") throw Error("Servidor local indisponível")
  return {
    url: "http://127.0.0.1:" + address.port + key,
    close() {
      server.close()
      server.closeAllConnections()
    },
  }
}
