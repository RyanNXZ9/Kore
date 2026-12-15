import { clipboard, dialog, ipcMain } from "electron"
import { randomUUID } from "node:crypto"
import { readdir, open, lstat, rename } from "node:fs/promises"
import { join, basename } from "node:path"

export function registerExchange() {
  ipcMain.handle("kore:clipboard-sample", async ({ sender, senderFrame }, withImage: boolean) => {
    if (senderFrame !== sender.mainFrame) return
    const items = await clipboard.read()
    const formats = items.flatMap((i) => i.types)
    if (formats.some((f) => /excludeclipboard|concealed|password|confidential|sensitive|transient/i.test(f))) return
    const text = await clipboard.readText()
    if (text) return text.length <= 16000 ? { text } : undefined
    if (!withImage) return
    const item = items.find((i) => i.types.includes("image/png"))
    const blob = await item?.getType("image/png")
    if (!blob || blob.size > 1500000) return
    return {
      text: "Imagem",
      image: "data:image/png;base64," + Buffer.from(await blob.arrayBuffer()).toString("base64"),
    }
  })
  const folders = new Map<number, string>()
  ipcMain.handle("kore:exchange", async ({ sender, senderFrame }, action: string, body?: string) => {
    if (senderFrame !== sender.mainFrame) throw Error("Janela inválida.")
    if (action === "choose") {
      const result = await dialog.showOpenDialog({
        title: "Biblioteca compartilhada do Kore",
        properties: ["openDirectory"],
      })
      if (result.canceled) return
      if (!folders.has(sender.id)) {
        const id = sender.id
        sender.once("destroyed", () => folders.delete(id))
      }
      folders.set(sender.id, result.filePaths[0]!)
    }
    const folder = folders.get(sender.id)
    if (!folder) throw Error("Escolha uma pasta compartilhada.")
    if (action === "publish") {
      if (typeof body !== "string" || !body.length || Buffer.byteLength(body) > 200000)
        throw Error("Limite de 200 KB por publicação.")
      const dest = join(folder, randomUUID() + ".kore.json")
      const file = await open(dest + ".tmp", "wx", 0o600)
      try {
        await file.writeFile(body)
      } finally {
        await file.close()
      }
      await rename(dest + ".tmp", dest)
    }
    const items: string[] = []
    let size = 0
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (!entry.isFile() || !/^[-a-f0-9]{36}\.kore\.json$/i.test(entry.name)) continue
      const path = join(folder, entry.name)
      const stat = await lstat(path).catch(() => null)
      if (!stat?.isFile() || stat.size > 200000) continue
      if ((size += stat.size) > 8000000 || items.length >= 500)
        throw Error("Divida a biblioteca em pastas menores (500 itens ou 8 MB).")
      const file = await open(path, "r")
      try {
        items.push(await file.readFile("utf8"))
      } finally {
        await file.close()
      }
    }
    return { name: basename(folder), items }
  })
}
