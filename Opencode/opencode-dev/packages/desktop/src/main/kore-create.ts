import {lab} from "./studio-lab"
import {studioView} from "./studio-view"
import {whisper,comfy} from "./studio-native"
import {clipboard} from "electron"
import { encodeFilm, professionalDeck } from "./studio-production"
import { execFile } from "node:child_process"
import { randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdir, readFile, rm, writeFile, readdir } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, dirname, extname, join } from "node:path"
import { promisify } from "node:util"
import { app, BrowserWindow, dialog, ipcMain, shell } from "electron"
import {
  buildDocx,

  buildPresentationHtml,
  buildPrintableHtml,
  buildXlsx,
  parseTableInput,
  type PresentationDeck,
  type TimeSegment,
} from "@opencode/util/kore-office"

const execFileAsync = promisify(execFile)

function studioOutDir(): string {
  return join(app.getPath("documents"), "Kore Studio")
}

function safeName(name: string, fallback: string, ext: string): string {
  const clean = name
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "-")
    .replace(/\s+/g, "-")
    .slice(0, 80)
  const base = clean || fallback
  return base.toLowerCase().endsWith(ext.toLowerCase()) ? base : base + ext
}

async function pickSavePath(
  defaultFileName: string,
  filterName: string,
  extNoDot: string,
  silent = false,
): Promise<string | null> {
  const dir = studioOutDir()
  await mkdir(dir, { recursive: true })
  const suggested = join(dir, defaultFileName)
  if (silent) return suggested
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  const res = await dialog.showSaveDialog(win ?? (undefined as any), {
    title: "Salvar arquivo do Kore Studio",
    defaultPath: suggested,
    filters: [{ name: filterName, extensions: [extNoDot] }],
  })
  return res.canceled || !res.filePath ? null : res.filePath
}

async function renderHtmlToPdf(html: string, landscape = false): Promise<Buffer> {
  const win = new BrowserWindow({
    show: false,
    width: landscape ? 1280 : 900,
    height: landscape ? 720 : 1200,
    webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true },
  })
  const tempHtml = join(tmpdir(), `kore-pdf-${randomUUID().slice(0, 8)}.html`)
  try {
    await writeFile(tempHtml, html, "utf8")
    await win.loadFile(tempHtml)
    await new Promise((r) => setTimeout(r, 120))
    const pdf = await win.webContents.printToPDF({
      printBackground: true,
      landscape,
      pageSize: "A4",
      preferCSSPageSize: true,
    })
    return pdf
  } finally {
    if (!win.isDestroyed()) win.destroy()
    await rm(tempHtml, { force: true }).catch(() => {})
  }
}

async function extractDocxText(filePath: string): Promise<string> {
  if (process.platform === "win32") {
    const escaped = filePath.replace(/'/g, "''")
    const ps = `
      Add-Type -AssemblyName System.IO.Compression.FileSystem
      $z = [System.IO.Compression.ZipFile]::OpenRead('${escaped}')
      try {
        $e = $z.GetEntry('word/document.xml')
        if ($e) {
          $sr = New-Object System.IO.StreamReader($e.Open(), [System.Text.Encoding]::UTF8)
          $sr.ReadToEnd()
        }
      } finally { $z.Dispose() }
    `
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(ps, "utf16le").toString("base64")],
      { windowsHide: true, timeout: 15000, maxBuffer: 8 * 1024 * 1024 },
    )
    return stdout
      .replace(/<\/w:p>/g, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+\n/g, "\n")
      .replace(/[ \t]{2,}/g, " ")
      .trim()
  }
  const { stdout } = await execFileAsync("unzip", ["-p", filePath, "word/document.xml"], {
    timeout: 15000,
    maxBuffer: 8 * 1024 * 1024,
  })
  return stdout
    .replace(/<\/w:p>/g, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/[ \t]{2,}/g, " ")
    .trim()
}

async function findFfmpeg(): Promise<string | null> {
  const candidates = process.platform === "win32" ? ["ffmpeg.exe", "ffmpeg"] : ["ffmpeg"]
  for (const bin of candidates) {
    try {
      await execFileAsync(bin, ["-version"], { windowsHide: true, timeout: 4000 })
      return bin
    } catch {
      // Try next
    }
  }
  return null
}

export function registerKoreCreateHandlers(): void {
  ipcMain.handle("kore:create", async (_event, input: Record<string, any>) => {
    const action = String(input?.action || "")

    if(action==="studio.lab"){
      const {tool,mode}=input
      async function preview(path:string){
        const view=await studioView(dirname(path))
        const win=new BrowserWindow({title:"Kore Studio",width:1260,height:820,autoHideMenuBar:true,webPreferences:{partition:"studio-"+randomUUID(),sandbox:true,nodeIntegration:false,contextIsolation:true}})
        win.webContents.setWindowOpenHandler(()=>({action:"deny"}))
        win.webContents.on("will-navigate",(e,url)=>{if(!url.startsWith(view.url))e.preventDefault()})
        win.once("closed",()=>view.close())
        try{await win.loadURL(view.url)}catch(e){win.destroy();throw e}
      }
      const productions=join(studioOutDir(),"Produções")
      if(mode==="list"||mode==="reopen"){
        const dirs=(await readdir(productions,{withFileTypes:true}).catch(()=>[])).filter(d=>d.isDirectory()&&/^\d{13}-[0-9a-f]{6}$/.test(d.name)).map(d=>d.name).sort().reverse().slice(0,60)
        const entries=dirs.flatMap(key=>{
          const file=["web/index.html","index.html","Kore.mp4","Kore.svg","Kore.png","Kore.srt"].find(n=>existsSync(join(productions,key,n)))
          return file?[{key,file,at:Number(key.split("-")[0])}]:[]
        })
        if(mode==="list")return entries
        const selected=entries.find(e=>e.key===input.key)
        if(!selected)throw Error("Produção não encontrada.")
        const path=join(productions,selected.key,selected.file)
        if(selected.file.endsWith(".html"))await preview(path)
        else shell.showItemInFolder(path)
        return
      }
      if(!["install","status","run","model"].includes(mode))throw Error("Operação inválida.")
      const root=join(app.getPath("userData"),"studio-v2")
      const out=join(studioOutDir(),"Produções",Date.now()+"-"+randomUUID().slice(0,6))
      const text=String(input.source||"").trim()
      if(tool==="penpot"){
        if(mode==="status")return {ready:true}
        const svg=text.split("\n").slice(0,10).map((line,i)=>'<text x="90" y="'+(110+i*76)+'" font-size="'+(i?36:58)+'" fill="'+(i?"#ffffff":"#6ceecb")+'">'+line.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;")+'</text>').join("")
        const doc='<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><rect width="1600" height="900" fill="#101b2a"/>'+svg+'</svg>'
        await mkdir(out,{recursive:true})
        await writeFile(join(out,"Kore.svg"),doc)
        clipboard.writeText(doc)
        await shell.openExternal("https://design.penpot.app/")
        return {ready:true,path:join(out,"Kore.svg")}
      }
      if(tool==="whisper"){
        if(mode==="run"||mode==="model"){
          const pick=await dialog.showOpenDialog({properties:["openFile"],filters:[{name:mode==="model"?"ggml-base.bin":"Áudio ou vídeo",extensions:mode==="model"?["bin"]:["mp3","mp4","wav","m4a","webm","mkv","ogg","flac"]}]})
          if(pick.canceled)return {canceled:true}
          return mode==="model"?whisper(root,"install",out,undefined,pick.filePaths[0]):whisper(root,mode,out,pick.filePaths[0],undefined,input.language)
        }
        return whisper(root,mode,out)
      }
      if(tool==="comfy")return comfy(mode,text,input.checkpoint,out)
      const result=await lab(root,tool,mode,text,out)
      if(result.path&&!result.video)await preview(result.path)
      return result
    }

    // 1. Export real PDF (Document or Presentation)
    if (action === "export.pdf") {
      const title = String(input.title || "Documento")
      const isDeck = Boolean(input.deck)
      const html = isDeck
        ? buildPresentationHtml(input.deck as PresentationDeck)
        : buildPrintableHtml(title, String(input.content || ""))
      const target = await pickSavePath(safeName(title, "documento", ".pdf"), "Documento PDF", "pdf", Boolean(input.silent))
      if (!target) return { ok: false, canceled: true }
      const pdf = await renderHtmlToPdf(html, isDeck)
      await writeFile(target, pdf)
      return { ok: true, path: target, bytes: pdf.length }
    }

    // 2. Export real Word (.docx)
    if (action === "export.docx") {
      const title = String(input.title || "Documento")
      const target = await pickSavePath(safeName(title, "documento", ".docx"), "Documento Word", "docx", Boolean(input.silent))
      if (!target) return { ok: false, canceled: true }
      const bytes = buildDocx(title, String(input.content || ""))
      await writeFile(target, bytes)
      return { ok: true, path: target, bytes: bytes.length }
    }

    // 3. Export real PowerPoint (.pptx)
    if (action === "export.pptx") {
      const deck = input.deck as PresentationDeck
      const title = deck?.title || "Apresentacao"
      const target = await pickSavePath(safeName(title, "apresentacao", ".pptx"), "Apresentação PowerPoint", "pptx", Boolean(input.silent))
      if (!target) return { ok: false, canceled: true }
      const bytes = await professionalDeck(deck)
      await writeFile(target, bytes)
      return { ok: true, path: target, bytes: bytes.length }
    }

    // 4. Export real Excel (.xlsx)
    if (action === "export.xlsx") {
      const title = String(input.title || "Planilha")
      const rows = Array.isArray(input.rows) ? (input.rows as string[][]) : parseTableInput(String(input.content || ""))
      const target = await pickSavePath(safeName(title, "planilha", ".xlsx"), "Planilha Excel", "xlsx", Boolean(input.silent))
      if (!target) return { ok: false, canceled: true }
      const bytes = buildXlsx(title, rows)
      await writeFile(target, bytes)
      return { ok: true, path: target, bytes: bytes.length }
    }

    // 5. Generic file save (PNG, WAV, SRT, HTML, WebM)
    if (action === "export.file") {
      const ext = String(input.ext || ".txt").startsWith(".") ? String(input.ext) : `.${String(input.ext)}`
      const extNoDot = ext.slice(1)
      const name = safeName(String(input.name || "arquivo"), "arquivo", ext)
      const target = await pickSavePath(name, String(input.filterName || extNoDot.toUpperCase()), extNoDot, Boolean(input.silent))
      if (!target) return { ok: false, canceled: true }
      if (typeof input.base64 === "string") {
        const clean = input.base64.includes(",") ? input.base64.split(",")[1]! : input.base64
        const buf = Buffer.from(clean, "base64")
        await writeFile(target, buf)
        return { ok: true, path: target, bytes: buf.length }
      }
      const text = String(input.text ?? "")
      await writeFile(target, text, "utf8")
      return { ok: true, path: target, bytes: Buffer.byteLength(text, "utf8") }
    }

    // 6. Pick & read document (for Document-to-Podcast & Office Converter)
    if (action === "doc.pick") {
      const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
      const res = await dialog.showOpenDialog(win ?? (undefined as any), {
        title: "Escolher documento",
        properties: ["openFile"],
        filters: [
          { name: "Documentos", extensions: ["txt", "md", "docx", "csv", "json", "html", "htm"] },
          { name: "Todos os arquivos", extensions: ["*"] },
        ],
      })
      if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true }
      const filePath = res.filePaths[0]
      const ext = extname(filePath).toLowerCase()
      let text = ""
      if (ext === ".docx") {
        text = await extractDocxText(filePath)
      } else {
        const raw = await readFile(filePath, "utf8")
        text = ext === ".html" || ext === ".htm" ? raw.replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() : raw
      }
      return { ok: true, name: basename(filePath), path: filePath, text: text.slice(0, 40000) }
    }

    // 7. Reveal saved file in Windows Explorer / Finder
    if (action === "open.folder") {
      const p = String(input.path || "")
      if (p && existsSync(p)) {
        shell.showItemInFolder(p)
        return { ok: true }
      }
      const dir = studioOutDir()
      await mkdir(dir, { recursive: true })
      await shell.openPath(dir)
      return { ok: true }
    }

    // 8. Optional FFmpeg cut + concat for MP4 video editing
    if (action === "video.deck") {
      const ffmpeg = await findFfmpeg()
      if (!ffmpeg) throw Error("Instale o FFmpeg com libx264 no PATH e reabra o Kore.")
      const target = await pickSavePath(safeName(input.title, "apresentacao", ".mp4"), "Vídeo MP4", "mp4")
      if (!target) return { ok: false, canceled: true }
      await encodeFilm(ffmpeg, input.frames, target, input.seconds)
      return { ok: true, path: target }
    }
    if (action === "video.ffmpeg-cut") {
      const ffmpeg = await findFfmpeg()
      if (!ffmpeg) return { ok: false, noFfmpeg: true }
      const inputPath = String(input.inputPath || "")
      const segments = (input.segments || []) as TimeSegment[]
      if (!inputPath || !existsSync(inputPath) || !segments.length) {
        return { ok: false, error: "Vídeo ou trechos de corte inválidos." }
      }
      const target = await pickSavePath(safeName(basename(inputPath, extname(inputPath)) + "-cortado", "video-cortado", ".mp4"), "Vídeo MP4", "mp4")
      if (!target) return { ok: false, canceled: true }

      const filterParts: string[] = []
      const concatInputs: string[] = []
      segments.slice(0, 60).forEach((seg, i) => {
        filterParts.push(`[0:v]trim=start=${seg.start}:end=${seg.end},setpts=PTS-STARTPTS[v${i}]`)
        filterParts.push(`[0:a]atrim=start=${seg.start}:end=${seg.end},asetpts=PTS-STARTPTS[a${i}]`)
        concatInputs.push(`[v${i}][a${i}]`)
      })
      const filter = `${filterParts.join(";")};${concatInputs.join("")}concat=n=${Math.min(60, segments.length)}:v=1:a=1[outv][outa]`
      await execFileAsync(
        ffmpeg,
        ["-y", "-i", inputPath, "-filter_complex", filter, "-map", "[outv]", "-map", "[outa]", "-c:v", "libx264", "-preset", "veryfast", "-c:a", "aac", target],
        { windowsHide: true, timeout: 180000 },
      )
      return { ok: true, path: target }
    }

    throw Error(`Ação kore:create desconhecida: ${action}`)
  })
}
