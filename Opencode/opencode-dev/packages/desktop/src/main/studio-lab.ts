import { execFile } from "node:child_process"

import { existsSync } from "node:fs"
import { mkdir, writeFile, copyFile, readFile, readdir, cp } from "node:fs/promises"
import { join, dirname } from "node:path"
import { template } from "./studio-templates"
import { packs } from "./studio-packs"

const options = { windowsHide: true, timeout: 900000, maxBuffer: 8000000 }
const bins: Record<string, string> = {
  marp: "@marp-team/marp-cli/marp-cli.js",
  slidev: "@slidev/cli/bin/slidev.mjs",
  motion: "vite/bin/vite.js",
  excalidraw: "vite/bin/vite.js",
  fabric: "vite/bin/vite.js",
  remotion: "@remotion/cli/remotion-cli.js",
}
const jobs = new Set<string>()
export function cleanSlides(source: string) {
  // Slidev compiles Vue. Only pass headings, lists and escaped text through to that compiler.
  return source
    .split(/\r?\n/)
    .map((line) =>
      line.trim() === "---" ? "---" : line.replace(/[&<>{}[\]!\x60\\:$@]/g, (c) => "&#" + c.charCodeAt(0) + ";"),
    )
    .join("\n")
}
export async function lab(root: string, id: string, action: string, source: string, out: string) {
  if (!Object.hasOwn(bins, id) && id !== "manim") throw Error("Ferramenta inválida.")
  const cwd = join(root, id),
    bin = join(cwd, "node_modules", bins[id] || "")
  const python = join(cwd, ".venv", "Scripts", "python.exe")
  const version = id === "manim" ? "0.19.0" : JSON.stringify(packs[id])
  const marker = join(cwd, "installed.version")
  const ready =
    (await readFile(marker, "utf8").catch(() => "")) === version && existsSync(id === "manim" ? python : bin)
  if (action === "status") return { ready }
  if (jobs.has(id)) throw Error("A ferramenta já está em uso.")
  jobs.add(id)
  try {
    await mkdir(cwd, { recursive: true })
    const run = (file: string, args: string[]) =>
      new Promise<{ stdout: string }>((resolve, reject) => {
        const child = execFile(file, args, { ...options, cwd }, (err, stdout, stderr) =>
          err ? reject(Error(stderr || err.message)) : resolve({ stdout }),
        )
        child.stdin?.end()
      })
    if (action === "install") {
      if (id === "manim") {
        await run("python", ["-m", "venv", ".venv"])
        await run(python, ["-m", "pip", "install", "manim==0.19.0"])
      } else {
        const { stdout } = await run("node", ["-p", "process.execPath"])
        const npm = join(dirname(stdout.trim()), "node_modules", "npm", "bin", "npm-cli.js")
        if (!existsSync(npm)) throw Error("Instale o Node.js com npm e reabra o Kore.")
        const dependencies = Object.fromEntries(
          packs[id]!.map((spec) => [spec.slice(0, spec.lastIndexOf("@")), spec.slice(spec.lastIndexOf("@") + 1)]),
        )
        await writeFile(join(cwd, "package.json"), JSON.stringify({ private: true, dependencies }))
        await run("node", [npm, "install", "--ignore-scripts", "--no-audit", "--no-fund", "--legacy-peer-deps"])
      }
      await writeFile(marker, version)
      return { ready: true }
    }
    if (!ready) throw Error("Instale a ferramenta primeiro.")
    if (source.length > 24000) throw Error("Limite de 24 mil caracteres por produção.")
    await mkdir(out, { recursive: true })
    if (id === "marp" || id === "slidev") {
      const doc =
        id === "slidev"
          ? "---\ntheme: default\nfonts:\n  provider: none\nrouterMode: hash\n---\n" + cleanSlides(source)
          : source
      await writeFile(join(cwd, "slides.md"), doc)
      await copyFile(join(cwd, "slides.md"), join(out, "slides.md"))
    } else {
      for (const [file, text] of Object.entries(template(id, source))) {
        for (const base of [cwd, out]) {
          await mkdir(dirname(join(base, file)), { recursive: true })
          await writeFile(join(base, file), text)
        }
      }
    }
    if (id === "marp") {
      await run("node", [bin, "slides.md", "-o", join(out, "index.html")])
    } else if (id === "remotion") {
      const browser = [
        "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
        "C:/Program Files/Google/Chrome/Application/chrome.exe",
      ].find((file) => existsSync(file))
      await run("node", [
        bin,
        "render",
        "index.jsx",
        "Kore",
        join(out, "Kore.mp4"),
        "--concurrency=2",
        ...(browser ? ["--browser-executable=" + browser] : []),
      ])
    } else if (id === "manim") {
      await run(python, ["-m", "manim", "-qm", "--disable_caching", "scene.py", "Kore"])
      await copyFile(join(cwd, "media/videos/scene/720p30/Kore.mp4"), join(out, "Kore.mp4"))
    } else {
      await run("node", [bin, "build", ...(id === "slidev" ? ["slides.md"] : []), "--base", "./"])
      await cp(join(cwd, "dist"), join(out, "web"), { recursive: true })
      if (id === "excalidraw") {
        await cp(join(cwd, "node_modules/@excalidraw/excalidraw/dist/prod/fonts"), join(out, "web/fonts"), {
          recursive: true,
        })
        const file = join(out, "web/index.html")
        await writeFile(
          file,
          (await readFile(file, "utf8")).replace(
            "<!doctype html>",
            '<!doctype html><script>window.EXCALIDRAW_ASSET_PATH=new URL(".",location.href).href</script>',
          ),
        )
      }
      if (id === "motion") {
        const script = (await readdir(join(out, "web/src"))).find((file) => /^project-.*\.js$/.test(file))
        if (!script) throw Error("Projeto Motion Canvas não encontrado.")
        await writeFile(
          join(cwd, "player.mjs"),
          'export default {build:{outDir:"player",lib:{entry:"node_modules/@motion-canvas/player/dist/main.js",formats:["es"],fileName:()=>"player.js"}}}',
        )
        await run("node", [bin, "build", "--config", "player.mjs"])
        await cp(join(cwd, "player"), join(out, "web"), { recursive: true })
        await writeFile(
          join(out, "web/index.html"),
          '<body style="margin:0;background:black"><script type="module" src="./player.js"></script><motion-canvas-player style="width:100vw;height:100vh" src="./src/' +
            script +
            '" auto></motion-canvas-player></body>',
        )
      }
    }
    if (id !== "manim") await copyFile(join(cwd, "package.json"), join(out, "package.json"))
    return {
      ready: true,
      video: id === "manim" || id === "remotion",
      path: join(
        out,
        id === "marp" ? "index.html" : id === "manim" || id === "remotion" ? "Kore.mp4" : "web/index.html",
      ),
    }
  } catch (e: any) {
    throw Error(String(e.stderr || e.message || e).slice(-1400))
  } finally {
    jobs.delete(id)
  }
}
