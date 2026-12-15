import { expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile, readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  startAccountBridge,
  queryAccount,
  accountStatus,
  listEmails,
  saveAccount,
  readAccount,
  listAgendaEvents,
} from "./kore-connectors.js"
import { globalSemanticSearch, projectNetwork } from "./kore-memory.js"
import { graphStore } from "./kore-store.js"
import { openGraph } from "./kore-graph.js"
import { agenda } from "./dots.js"

test("account metadata for automation is isolated and removable", async () => {
  const dir = await mkdtemp(join(tmpdir(), "accounts-"))
  try {
    saveAccount("google", [{ title: "Notas", detail: "billing\nVencimento", unread: true }], dir)
    saveAccount("youtube", [{ title: "Dev", detail: "a" }], dir)
    saveAccount(
      "calendar",
      [
        { title: "Sem data", detail: "" },
        { title: "Reunião", detail: "", date: "2026-12-01" },
      ],
      dir,
    )
    expect(accountStatus(dir)).toHaveLength(3)
    expect((await listEmails({ query: "vencimento" }, dir)).messages[0]?.read).toBe(false)
    expect((await listAgendaEvents({}, dir)).map((row) => row.title)).toEqual(["Reunião"])
    saveAccount("google", null, dir)
    expect((await listEmails({}, dir)).messages).toHaveLength(0)
    expect(readAccount("youtube", "dev", dir)?.rows).toHaveLength(1)
  } finally {
    await rm(dir, { force: true, recursive: true })
  }
})
test("manual project indexing stays manual between reads and sessions", async () => {
  const dir = await mkdtemp(join(tmpdir(), "manual-"))
  const root = join(dir, "Demo")
  await mkdir(root)
  await writeFile(join(root, "main.ts"), 'import {login} from "./auth.js"\nfunction start(){login()}')
  await writeFile(join(root, "auth.ts"), "export function login(){checkUser()}")
  const network = projectNetwork(root, dir)!
  await network.init()
  const folder = join(dir, "redes", network.key)
  const store = graphStore(folder)
  await store.update(({ graph }) => ({ ...graph, autoMap: false }))
  const server = await openGraph("", dir, root, "oc://renderer")
  try {
    expect(await network.overview("login")).toBe("")
    await fetch(server.url + "projects")
    const endpoint = server.url + "files/" + network.key
    expect((await fetch(endpoint)).status).toBe(403)
    expect(await readFile(join(folder, "map-index.json")).catch(() => null)).toBeNull()
    expect(await (await fetch(endpoint + "?saved")).json()).toBeNull()
    const data = (await (await fetch(endpoint + "?manual")).json()) as { links: number[][]; entries: number[] }
    expect(data.links).toHaveLength(1)
    expect(data.entries).toHaveLength(1)
    await writeFile(join(root, "added.ts"), "export const added = true")
    const saved = (await (await fetch(endpoint + "?saved")).json()) as { files: string[]; links: number[][] }
    expect(saved.links).toEqual(data.links)
    expect(saved.files).not.toContain("added.ts")
    expect(await network.overview("login")).toBe("")
    await store.update(({ graph }) => ({ ...graph, autoMap: true }))
    expect(await network.overview("login")).toContain("checkUser")
    await agenda({ action: "add", kind: "note", text: "refatorar o gráfico" }, dir)
    expect(await globalSemanticSearch("xyznaoexiste", {}, dir)).toHaveLength(0)
    expect(await globalSemanticSearch("gráfico hoje", {}, dir)).toHaveLength(1)
    expect(await globalSemanticSearch("gráfico ontem", {}, dir)).toHaveLength(0)
  } finally {
    server.close()
    await rm(dir, { force: true, recursive: true })
  }
})

test("only the authorized local client can read live accounts", async () => {
  const dir = await mkdtemp(join(tmpdir(), "accounts-live-"))
  let requests = 0
  const close = await startAccountBridge(async (q) => {
    requests++
    return { id: q.id, body: "full email content" }
  }, dir)
  try {
    const { port, key } = JSON.parse(await readFile(join(dir, "accounts-api", "bridge.json"), "utf8"))
    const endpoint = "http://127.0.0.1:" + port + "/read"
    const body = JSON.stringify({ provider: "google", id: "abc" })
    expect((await fetch(endpoint, { method: "POST", body })).status).toBe(403)
    const headers = { Authorization: "Bearer " + key }
    expect(
      (await fetch(endpoint, { method: "POST", body, headers: { ...headers, Origin: "https://example.org" } })).status,
    ).toBe(403)
    expect((await fetch(endpoint, { method: "POST", body: '{"provider":"../vault"}', headers })).status).toBe(400)
    expect(requests).toBe(0)
    expect(await queryAccount({ provider: "google", id: "abc" }, dir)).toEqual({
      id: "abc",
      body: "full email content",
    })
    expect(requests).toBe(1)
  } finally {
    close()
    await rm(dir, { recursive: true, force: true })
  }
})

test("manual comparison resolves sibling imports and restricts snippets to indexed files",async()=>{
 const base=await mkdtemp(join(tmpdir(),"kore-comparison-"))
 const left=join(base,"client"),right=join(base,"api"),dir=join(base,"store")
 await mkdir(left);await mkdir(right)
 await writeFile(join(left,"main.ts"),'import {login} from "../api/auth"\nfunction main(){login()}')
 await writeFile(join(right,"auth.ts"),'export function login(){return true}')
 const a=projectNetwork(left,dir)!,b=projectNetwork(right,dir)!
 await a.init();await b.init()
 const server=await openGraph("",dir,left,"oc://renderer")
 try{
  await fetch(server.url+"projects")
  const endpoint=server.url+"files/"+a.key
  expect((await fetch(endpoint+"?compare=../api")).status).toBe(400)
  const automatic=await (await fetch(endpoint)).json() as {token:string;files:string[];links:number[][]}
  expect(automatic.links).toHaveLength(1)
  const markdown=await (await fetch(endpoint+"?summary="+automatic.token+","+automatic.files.indexOf("api/auth.ts"))).json() as {path:string;body:string}
  expect(markdown.path.endsWith(".md")).toBe(true)
  expect(markdown.body).toContain("Define login")
  await writeFile(markdown.path,"Custom documentation")
  const result=await (await fetch(endpoint+"?compare="+b.key)).json() as {token:string;files:string[];links:number[][];paths:number[][]}
  expect(await readFile(markdown.path,"utf8")).toBe("Custom documentation")
  expect(result.files).toHaveLength(2)
  expect(result.links).toHaveLength(1)
  expect(result.paths).toHaveLength(1)
  const url=endpoint+"?snippet="+result.token+","
  expect((await fetch(url+"999,1")).status).toBe(400)
  expect(await (await fetch(url+result.files.indexOf("api/auth.ts")+",1")).text()).toContain("function login")
 }finally{
  server.close()
  await rm(base,{recursive:true,force:true})
 }
})


