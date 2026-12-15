import { voiceStudio } from "./kore-voice"
import { toolView } from "./kore-tool-view"
import { app, ipcMain, type WebContents } from "electron"
import { execFile, spawn } from "node:child_process"
import { createHash, randomUUID } from "node:crypto"
import { createServer } from "node:http"
import { dirname, basename, join, resolve } from "node:path"
import { mkdir, readFile, rename, writeFile, mkdtemp, rm } from "node:fs/promises"
import { graphRoot } from "@opencode/util/kore-store"
import type { CanvasRequest } from "@opencode/util/kore-connectors"

let owner: WebContents | undefined
const requests = new Map<string, (v: any) => void>()
const copies = new Map<string, { path: string; project: string; patch?: string }>()
const root = () => join(graphRoot(), "studio")
const hooks = new Map<string, () => void>()
export function canvasRequest(input: CanvasRequest) {
  if (!owner || owner.isDestroyed()) throw Error("Abra o Kore Desktop para usar o Canvas.")
  return new Promise((done, fail) => {
    const id = randomUUID()
    const timer = setTimeout(() => {
      requests.delete(id)
      fail(Error("O Canvas não respondeu."))
    }, 60000)
    requests.set(id, (result) => {
      clearTimeout(timer)
      requests.delete(id)
      if (result?.error) fail(Error(result.error))
      else done(result)
    })
    owner!.send("kore:studio-event", { ...input, request: id })
  })
}
function git(cwd: string, args: string[], input?: string) {
  return new Promise<string>((done, fail) => {
    const p = execFile(
      "git",
      ["-c", "core.hooksPath=" + join(root(), "no-hooks"), ...args],
      { cwd, timeout: 90000, windowsHide: true, maxBuffer: 2000000 },
      (err, out, stderr) => {
        if (err) fail(Error(stderr.slice(0, 500) || err.message))
        else done(args[0]==="diff"?out:out.trim())
      },
    )
    p.stdin?.on("error", () => {})
    p.stdin?.end(input)
  })
}
async function cleanup(path: string) {
  const target = resolve(path)
  if (dirname(target) !== resolve(root(), "copies") || !/^run-[a-zA-Z0-9]{6}$/.test(basename(target)))
    throw Error("Cópia inválida.")
  await rm(target, { force: true, recursive: true, maxRetries: 3 })
}
async function clone(directory: string) {
  const project = await git(resolve(directory), ["rev-parse", "--show-toplevel"])
  await mkdir(join(root(), "copies"), { recursive: true })
  const path = await mkdtemp(join(root(), "copies", "run-"))
  try {
    await git(project, ["clone", "--no-local", "--quiet", "--", project, path])
    await git(path, ["remote", "remove", "origin"])
  } catch (err) {
    await cleanup(path)
    throw err
  }
  const id = randomUUID()
  copies.set(id, { path, project })
  return { id, path }
}
async function change(id: string, patch?: string) {
  const copy = copies.get(id)
  if (!copy) throw Error("Cópia expirada. Refaça a etapa de código.")
  if (patch) {
    if (
      copy.patch ||
      patch.length > 800000 ||
      !patch.startsWith("diff --git ") ||
      /^(?:new file mode 120000|new mode 120000|GIT binary patch)/m.test(patch)
    )
      throw Error("A etapa precisa devolver um diff Git de texto válido.")
    await git(copy.path, ["apply", "--check", "-"], patch)
    await git(copy.path, ["apply", "-"], patch)
    copy.patch = patch
    return patch
  }
  if (!copy.patch) throw Error("Nenhum patch revisado.")
  await git(copy.project, ["apply", "--check", "-"], copy.patch)
  await git(copy.project, ["apply", "-"], copy.patch)
  copy.patch = undefined
  return true
}
export async function flightCopies(dir:string, action:string, ids:string[]){
  const project=await git(dir,["rev-parse","--show-toplevel"])
  if(action==="flight.clone"){
    if(resolve(dir)!==resolve(project)||await git(project,["status","--porcelain"]))
      throw Error("A execução isolada requer a raiz de um repositório Git sem alterações pendentes.")
    return clone(project)
  }
  const selected=ids.map(id=>{
    const copy=copies.get(id)
    if(!copy||copy.project!==project)throw Error("Cópia indisponível.")
    return copy
  })
  if(action==="flight.cleanup"){
    for(const [i,copy] of selected.entries()){
      await cleanup(copy.path)
      copies.delete(ids[i]!)
    }
    return
  }
  if(action==="flight.preview"){
    for(const copy of selected){
      await git(copy.path,["add","--all"])
      const base=await git(project,["rev-parse","HEAD"])
      const patch=await git(copy.path,["diff","--cached","--no-ext-diff","--no-textconv",base,"--"])
      if(patch.length>700000||/^(?:new file mode 120000|new mode 120000|Binary files |GIT binary patch)/m.test(patch)) throw Error("Diff incompatível com integração automática.")
      copy.patch=patch
    }
  }
  const patch=selected.map(c=>c.patch).join("")
  if(!patch)throw Error("Os agentes não produziram alterações.")
  if(action==="flight.preview")return patch
  if(action==="flight.apply"){
    if(await git(project,["status","--porcelain"]))throw Error("O projeto mudou durante a execução.")
    await git(project,["apply","--check","-"],patch)
    await git(project,["apply","-"],patch)
  }
}
async function tunnelProgram() {
  if (process.platform !== "win32" || process.arch !== "x64") return "cloudflared"
  const path = join(root(), "cloudflared.exe")
  const res = await fetch("https://api.github.com/repos/cloudflare/cloudflared/releases/latest", {
    signal: AbortSignal.timeout(15000),
  })
  if (!res.ok) throw Error("Não foi possível consultar a versão de cloudflared.")
  const release = (await res.json()) as { assets: { name: string; digest: string; browser_download_url: string }[] }
  const asset = release.assets.find((a) => a.name === "cloudflared-windows-amd64.exe")
  if (
    !asset?.digest?.startsWith("sha256:") ||
    !asset.browser_download_url.startsWith("https://github.com/cloudflare/cloudflared/releases/download/")
  )
    throw Error("Binário oficial sem verificação.")
  const matches = (data: Buffer) => "sha256:" + createHash("sha256").update(data).digest("hex") === asset.digest
  if (
    await readFile(path)
      .then(matches)
      .catch(() => false)
  )
    return path
  const bin = await fetch(asset.browser_download_url, { signal: AbortSignal.timeout(120000) })
  if (!bin.ok) throw Error("Download do túnel indisponível.")
  const data = Buffer.from(await bin.arrayBuffer())
  if (!matches(data)) throw Error("Falha ao verificar cloudflared.")
  await mkdir(root(), { recursive: true })
  const tmp = path + "." + randomUUID()
  await writeFile(tmp, data)
  await rename(tmp, path)
  return path
}
async function listen(id: string, directory: string, isPublic: boolean) {
  const bin = isPublic ? await tunnelProgram() : null
  hooks.get(id)?.()
  const secret = randomUUID()
  let last = 0
  const server = createServer(async (req, res) => {
    if (req.method !== "POST" || req.url !== "/" + secret || req.headers.origin) {
      res.writeHead(403).end()
      return
    }
    if (Date.now() - last < 10000) {
      res.writeHead(429).end()
      return
    }
    last = Date.now()
    try {
      req.setEncoding("utf8")
      let text = ""
      for await (const chunk of req) {
        text += chunk
        if (text.length > 12000) {
          res.writeHead(413).end()
          return
        }
      }
      const reply = await canvasRequest({ id, directory, action: "hook", goal: text })
      res.writeHead(202, { "content-type": "application/json" }).end(JSON.stringify(reply))
    } catch {
      res.writeHead(503).end()
    }
  })
  await new Promise<void>((done, fail) => server.once("error", fail).listen(0, "127.0.0.1", done))
  const address = server.address()
  if (!address || typeof address === "string") throw Error("Porta indisponível.")
  const local = "http://127.0.0.1:" + address.port
  const child = bin
    ? spawn(bin, ["tunnel", "--no-autoupdate", "--url", local], {
        windowsHide: true,
        stdio: ["ignore", "ignore", "pipe"],
      })
    : null
  const stop = () => {
    if (hooks.get(id) !== stop) return
    hooks.delete(id)
    child?.kill()
    server.close()
    server.closeAllConnections()
    owner?.send("kore:studio-event", { action: "offline", id })
  }
  hooks.set(id, stop)
  if (!child) return local + "/" + secret
  return new Promise<string>((done, fail) => {
    const timer = setTimeout(() => {
      stop()
      fail(Error("Túnel sem resposta."))
    }, 40000)
    child.stderr!.on("data", (chunk) => {
      const match = String(chunk).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/)
      if (match) {
        clearTimeout(timer)
        done(match[0] + "/" + secret)
      }
    })
    const closed = () => {
      clearTimeout(timer)
      stop()
      fail(Error("O túnel foi encerrado."))
    }
    child.once("error", closed)
    child.once("exit", closed)
  })
}
export function registerStudio() {
  app.once("before-quit", () => {
    for (const stop of hooks.values()) stop()
  })
  let writes = Promise.resolve()
  ipcMain.handle("kore:studio", async (e, input) => {
    if (
      !e.senderFrame ||
      e.senderFrame !== e.sender.mainFrame ||
      !/^(oc:\/\/renderer(?:\/|$)|https?:\/\/(localhost|127\.0\.0\.1):\d+\/)/.test(e.senderFrame.url)
    )
      throw Error("Janela não autorizada.")
    if (input.action === "voice") return voiceStudio(e.sender, input)
    const path = join(root(), "library.json")
    if (input.action === "load") {
      if (owner && !owner.isDestroyed() && owner !== e.sender)
        throw Error("O Canvas está aberto em outra janela do Kore.")
      owner = e.sender
      await writes
      return readFile(path, "utf8")
        .then((raw) => JSON.parse(raw))
        .catch((err) => {
          if (err.code === "ENOENT") return null
          throw err
        })
    }
    if (owner !== e.sender) throw Error("Reabra o Canvas.")
    switch (input.action) {
      case "tool":
        return toolView(e.sender, input)
      case "reply":
        return requests.get(input.id)?.(input.data)
      case "save": {
        const data = JSON.stringify(input.data)
        writes = writes
          .catch(() => {})
          .then(async () => {
            await mkdir(root(), { recursive: true })
            const tmp = path + "." + randomUUID()
            await writeFile(tmp, data, { mode: 0o600 })
            await rename(tmp, path)
          })
        return writes
      }
      case "clone":
        return clone(input.directory)
      case "patch":
        return change(input.id, input.patch)
      case "discard": {
        const copy = copies.get(input.id)
        if (copy) {
          copies.delete(input.id)
          await cleanup(copy.path)
        }
        return
      }
      case "merge":
        return change(input.id)
      case "listen":
        return listen(input.id, input.directory, input.public)
      case "close":
        return hooks.get(input.id)?.()
    }
    throw Error("Operação inválida.")
  })
}
