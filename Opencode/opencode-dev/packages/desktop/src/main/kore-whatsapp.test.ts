import { test, expect, mock } from "bun:test"
import { EventEmitter } from "node:events"

let decision = 0
let sent = 0
let saved: string | null = null
let bus: EventEmitter
const { mkdtempSync, rmSync } = await import("node:fs")
const { tmpdir } = await import("node:os")
const { join } = await import("node:path")
const folder = mkdtempSync(join(tmpdir(),"kore-wa-"))
const actual = await import("baileys")
mock.module("electron", () => ({ dialog: { showMessageBox: async () => ({ response: decision }) } }))
const real = {...actual}
mock.module("baileys", () => ({
  ...real,
  makeWASocket: () => ({
    ev: bus = new EventEmitter(),
    logout: async () => {},
    end: () => {},
    sendMessage: async () => { sent++; return { key: {id:"test"} } },
  }),
}))
const accounts = await import("@opencode/util/kore-connectors")
const saveForTest=accounts.saveAccount
mock.module("@opencode/util/kore-connectors", () => ({
  ...accounts, saveAccount: (provider, rows) => saveForTest(provider,rows,folder)
}))
const { startWhatsApp, whatsappStatus, pairWhatsApp, unlinkWhatsApp, whatsappQuery } = await import("./kore-whatsapp")
test("QR, session reuse, recent direct text only, confirmation and unlink", async () => {
  const vault={read:()=>saved ?? undefined,write:value=>{saved=value}}
  const shutdown = startWhatsApp(vault)
  try {
    const paired=pairWhatsApp()
    await Bun.sleep(40)
    bus.emit("connection.update",{qr:"FAKE-QR-DATA"})
    await Bun.sleep(250)
    expect(whatsappStatus().qr).toStartWith("data:image/png;base64,")
    bus.emit("connection.update",{connection:"open"})
    await paired
    expect(whatsappStatus().qr).toBe("")
    expect(saved).toBeTruthy()
    shutdown()
    startWhatsApp(vault)
    await Bun.sleep(40)
    bus.emit("connection.update",{connection:"open"})
    const id="123456789@lid"
    bus.emit("messages.upsert",{messages:[id,"123456789@g.us"].map(remoteJid=>({key:{remoteJid,id:"example"},message:{conversation:"Teste privado"}}))})
    const result=await whatsappQuery({provider:"whatsapp",action:"messages"})
    expect(result.items).toHaveLength(1)
    const request={provider:"whatsapp",action:"send",id,text:"Simulação"}
    await expect(whatsappQuery(request)).rejects.toThrow("cancelado")
    expect(sent).toBe(0)
    decision=1
    await whatsappQuery(request)
    expect(sent).toBe(1)
    await unlinkWhatsApp()
    expect(saved).toBeNull()
    await expect(whatsappQuery(request)).rejects.toThrow("desconectado")
  } finally {
    await unlinkWhatsApp()
    rmSync(folder,{recursive:true,force:true})
  }
})

