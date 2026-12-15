import { createHash } from "node:crypto"
import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { dirname } from "node:path"
import { mkdir } from "node:fs/promises"
import { randomUUID } from "node:crypto"
import { open, readdir, writeFile, readFile, rename, rm } from "node:fs/promises"
import { join, posix, resolve, toNamespacedPath } from "node:path"

const excluded = new Set([
  "node_modules",
  "dist",
  "build",
  "vendor",
  "target",
  "out",
  "coverage",
  "__pycache__",
  "venv",
  "generated-cache",
  "obj",
])
const ext =
  /\.(?:[cm]?[jt]sx?|py|rs|go|css|html|vue|svelte|java|cs|cpp|hpp|h|c|cc|cxx|hh|hxx|md|lua|luau|php|rb|kt|swift|scala|dart|sql|sh|ps1|xml|csproj|sln|toml|yaml|yml|json|graphql|proto|gradle|zig|ex|exs)$/i

export async function projectFiles(root: string, folders: string[] = [""]) {
  const queue = [...folders]
  const files: string[] = []
  root = toNamespacedPath(resolve(root))
  const skipped: string[] = []
  const packages = new Map<string, { dir: string; entry: string }[]>()
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const dir = queue[cursor]!
    const entries = await readdir(join(root, dir), { withFileTypes: true }).catch(() => {
      skipped.push(dir + " · pasta inacessível")
      return []
    })
    for (const entry of entries) {
      if (entry.name.startsWith(".") || entry.isSymbolicLink()) continue
      const path = posix.join(dir, entry.name)
      if (entry.isDirectory() && !excluded.has(entry.name)) queue.push(path)
      if (
        entry.isFile() &&
        ext.test(path) &&
        !/\.min\.|(?:package-lock|credentials|client_secret[^/]*|secrets?)\.json$|(?:pnpm-lock|yarn\.lock)\.yaml$/i.test(
          path,
        )
      )
        files.push(path)
    }
  }
  const index = new Map<string, number>()
  files.forEach((file, i) => {
    index.set(file, i)
    index.set(file.replace(ext, ""), i)
  })
  const manifests = files.filter((f) => posix.basename(f) === "package.json")
  for (let i = 0; i < manifests.length; i += 16)
    await Promise.all(
      manifests.slice(i, i + 16).map(async (path) => {
        try {
          const pkg = JSON.parse(await readFile(join(root, path), "utf8"))
          if (typeof pkg.name !== "string") return
          const dir = posix.dirname(path)
          const list = packages.get(pkg.name) ?? []
          list.push({
            dir,
            entry:
              [pkg.source, pkg.exports?.["."], pkg.module, pkg.main].find((v) => typeof v === "string") || "src/index",
          })
          packages.set(pkg.name, list)
        } catch {
          skipped.push(path + " · manifesto inválido")
        }
      }),
    )
  const external = new Set<string>()
  const links: number[][] = []
  const entries = new Set<number>()
  const symbols: Record<number, string[]> = {}
  const calls: Record<number, Array<{ name: string; line: number; uses: string[] }>> = {}
  for (let start = 0; start < files.length; start += 16) {
    await Promise.all(
      files.slice(start, start + 16).map(async (file, j) => {
        const handle = await open(join(root, file), "r").catch(() => null)
        if (!handle) {
          skipped.push(file + " · sem acesso")
          return
        }
        try {
          const size = (await handle.stat()).size
          if (size > 8 * 1024 * 1024) {
            skipped.push(file + " · acima de 8 MB")
            return
          }
          const source = await handle.readFile("utf8")
          if (source.includes("\0\0") || source.slice(0, 512).split("\0").length > 12) {
            skipped.push(file + " · conteúdo binário")
            return
          }
          const current = start + j
          if (
            /(?:^|\/)(?:main|app|server|index|bootstrap|__main__|entry|program)\.[^.]+$/i.test(file) ||
            /\b(?:WinMain|wmain|main)\s*\([^)]*\)\s*\{|if __name__\s*==\s*["']__main__/.test(source)
          )
            entries.add(current)
          if (!/\.(?:md|json|toml|yaml|yml|html|css|xml|sql)$/i.test(file)) {
            const methods = extractMethods(source)
            if (methods.length) calls[current] = methods
            const names = new Set(methods.map((m) => m.name))
            for (const m of source.matchAll(/\b(?:class|struct|interface|enum|trait)\s+(\w+)/g)) names.add(m[1]!)
            if (names.size) symbols[current] = [...names]
          }
          const refs = new Set<number>()
          const add = (path: string) => {
            const id =
              index.get(path) ??
              index.get(path.replace(ext, "")) ??
              index.get(path + "/index") ??
              index.get(path + "/__init__") ??
              index.get(path + "/mod")
            if (id !== undefined && id !== current) refs.add(id)
          }
          if (file.endsWith(".py"))
            for (const m of source.matchAll(/^\s*(?:from|import)\s+([\w.]+)/gm)) {
              const path = m[1]!.replace(/^\./, "").replaceAll(".", "/")
              if (index.has(path)) add(path)
              else add(posix.join(posix.dirname(file), path))
            }
          if (file.endsWith(".rs"))
            for (const m of source.matchAll(/\bmod\s+(\w+)\s*;/g)) add(posix.join(posix.dirname(file), m[1]!))

          for (const part of source.matchAll(
            /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*|#include\s*)["']([^"'\n]+)["']/g,
          )) {
            const spec = part[1]!
            if (spec.startsWith("@/")) {
              const base = file.lastIndexOf("src/")
              add((base < 0 ? "src/" : file.slice(0, base + 4)) + spec.slice(2))
              continue
            }
            if (!spec.startsWith(".") && !part[0].startsWith("#include")) {
              const key = spec
                .split("/")
                .slice(0, spec.startsWith("@") ? 2 : 1)
                .join("/")
              const matches = packages.get(key)
              if (!matches) external.add(key)
              if (matches?.length === 1) {
                const pkg = matches[0]!
                const sub = spec.slice(key.length + 1)
                for (const rel of sub ? [sub, "src/" + sub] : [pkg.entry, "src/index", "index", "package.json"]) {
                  const before = refs.size
                  add(posix.join(pkg.dir, rel))
                  if (refs.size !== before) break
                }
              }
              continue
            }
            const path = posix.join(posix.dirname(file), spec)
            if (path.startsWith("../")) external.add(path)
            add(path)
          }
          if (file.endsWith(".csproj"))
            for (const m of source.matchAll(/<ProjectReference\s+Include="([^"]+)"/gi))
              add(posix.join(posix.dirname(file), m[1]!.replaceAll("\\", "/")))
          for (const id of refs) links.push([start + j, id])
        } catch {
          skipped.push(file + " · falha na leitura")
        } finally {
          await handle.close()
        }
      }),
    )
  }
  const python = files.flatMap((file, i) => (file.endsWith(".py") ? [i] : []))
  if (python.length) {
    const binary = join(
      (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath || dirname(process.execPath),
      "flow-ast.exe",
    )
    if (existsSync(binary)) {
      const result = await parsePython(
        binary,
        python.map((i) => join(root, files[i]!)),
      )
      python.forEach((id, i) => {
        const methods = result[i]
        if (!methods) return
        calls[id] = methods
        symbols[id] = [...new Set(methods.map((m) => m.name))]
      })
    }
  }
  return {
    files,
    links,
    calls,
    entries: [...entries].sort((a, b) => a - b),
    symbols,
    updated: Date.now(),
    limited: skipped.length > 0,
    skipped,
    version: 6,
    external: [...external],
    paths: resolveCalls(calls, links),
  }
}

type Index = Awaited<ReturnType<typeof projectFiles>>
const scans = new Map<string, Promise<Index>>()
export async function savedIndex(folder: string) {
  const cached = await readFile(join(folder, "map-index.json"), "utf8")
    .then((s) => JSON.parse(s) as Index)
    .catch(() => null)
  return cached?.version === 6 && Array.isArray(cached.files) && Array.isArray(cached.links) ? cached : null
}

export function indexProject(root: string, folder: string, force = false) {
  const previous = scans.get(folder)
  if (previous) return previous
  const work = (async () => {
    const file = join(folder, "map-index.json")
    if (!force) {
      const cached = await savedIndex(folder)
      if (cached && cached.updated > Date.now() - 90000)
        return cached
    }
    const data = await projectFiles(root)
    await writeSummaries(data, folder)
    const temp = file + "." + randomUUID()
    try {
      await writeFile(temp, JSON.stringify(data), { mode: 0o600 })
      await rename(temp, file)
    } finally {
      await rm(temp, { force: true })
    }
    return data
  })().finally(() => scans.delete(folder))
  scans.set(folder, work)
  return work
}

export function projectContext(map: Index, query: string) {
  if (!map.files.length) return ""
  const tokens = new Set(query.toLowerCase().match(/[\p{L}\d_]{3,}/gu) ?? [])
  const names = map.files.map((name, i) => ({
    i,
    name,
    score: [...tokens].filter((t) => (name + " " + (map.symbols[i] ?? []).join(" ")).toLowerCase().includes(t)).length,
  }))
  const best = names
    .filter((n) => n.score)
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
  const ids = new Set([...best.map((n) => n.i), ...map.entries.slice(0, 4)])
  const lines = [
    `Índice estático${map.limited ? " parcial" : ""} · ${map.files.length} arquivos · ${map.links.length} dependências. Entradas prováveis, não execução confirmada.`,
  ]
  for (const [a, i, b, j] of map.paths) {
    const source = map.calls[a!]![i!]!,
      target = map.calls[b!]![j!]!
    if ([...tokens].some((t) => target.name.toLowerCase().includes(t) || source.name.toLowerCase().includes(t))) {
      lines.push(
        map.files[a!] +
          ":" +
          source.line +
          " " +
          source.name +
          " → " +
          map.files[b!] +
          ":" +
          target.line +
          " " +
          target.name,
      )
      if (lines.length >= 9) break
    }
  }
  for (const id of ids) {
    const deps = map.links
      .filter(([i]) => i === id)
      .slice(0, 5)
      .map(([, j]) => map.files[j!])
    for (const method of map.calls?.[id] ?? []) {
      if ([...tokens].some((t) => method.name.toLowerCase().includes(t)))
        lines.push(map.files[id] + ":" + method.line + " " + method.name + " → " + method.uses.join(", "))
    }
    lines.push(
      (map.entries.includes(id) ? "Entrada possível · " : "") +
        map.files[id] +
        " " +
        (map.symbols[id] ?? []).slice(0, 6).join(", ") +
        (deps.length ? " → " + deps.join(", ") : ""),
    )
  }
  return lines.join("\n").slice(0, 5000)
}

type Method = { name: string; line: number; uses: string[] }
export function extractMethods(source: string): Method[] {
  const clean = source.replace(
    /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\\n])*'|\x60(?:\\.|[^\x60\\])*\x60/g,
    (s) => s.replace(/[^\n]/g, " "),
  )
  const methods: Method[] = []
  let current: Method | undefined
  let depth = 0,
    opened = false,
    indent = 0,
    base = 0
  const lines = clean.split("\n")
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (!line.trim() || line.trimStart().startsWith("#")) continue
    const m =
      /^([ \t]*)(?:(?:export|public|protected|private|static|async|default|pub|virtual|inline|extern|override|local|final|internal|abstract)\s+)*(?:(?:function|def|fn|func|fun|void|int|bool|double|string|Task|auto|long|float|char|[A-Z]\w*(?:<[^>]+>)?)\s+(?:\w+::)*([\w$]+)\s*\(|(?:const|let|var)\s+([\w$]+)\s*=\s*(?:async\s*)?(?=\([^)]*\)\s*(?::[^=]+)?=>|\w+\s*=>)|([\w$]+)\s*\((?=[^)]*\)\s*(?::[^{]+)?\{))/.exec(
        line,
      )
    const name = m?.[2] || m?.[3] || m?.[4]
    let tail = line
    if (
      m &&
      name &&
      !/^(if|else|while|for|switch|catch|with|return|try)$/.test(name) &&
      (!line.trimEnd().endsWith(");") || m[3])
    ) {
      current = { name: name!, line: i + 1, uses: [] }
      methods.push(current)
      indent = m![1]!.length
      base = depth
      opened = false
      tail = line.slice(m![0].length)
    } else if (current && !opened && line.search(/\S/) <= indent && !line.trimStart().startsWith("{"))
      current = undefined
    if (current)
      for (const hit of tail.matchAll(/\b([A-Za-z_]\w{0,100})\s*\(/g)) {
        const fn = hit[1]!
        if (
          !/^(if|while|for|switch|catch|return|sizeof|typeof|function|print|log|map|filter|then)$/.test(fn) &&
          !current.uses.includes(fn)
        )
          current.uses.push(fn)
      }
    for (const c of line.match(/[{}]/g) ?? []) {
      if (c === "{") {
        depth++
        opened = true
      } else depth--
    }
    if (opened && depth <= base) current = undefined
  }
  const module: Method = { line: 1, name: "<módulo>", uses: [] }
  let nesting = 0
  const declared = new Set(methods.map((m) => m.line))
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i]!
    if (!nesting && !declared.has(i + 1) && !/^\s*(?:import|from|#)/.test(text)) {
      for (const match of text.matchAll(/\b([A-Za-z_]\w*)\s*\(/g)) {
        if (/^(if|switch|while|for|require|catch|function|return|def|class)$/.test(match[1]!)) continue
        if (!module.uses.length) module.line = i + 1
        if (!module.uses.includes(match[1]!)) module.uses.push(match[1]!)
      }
    }
    for (const token of text.match(/[{}]/g) ?? []) nesting = Math.max(0, nesting + (token === "{" ? 1 : -1))
  }
  if (module.uses.length) methods.push(module)
  return methods
}

function resolveCalls(calls: Record<number, Method[]>, links: number[][]) {
  const imports = new Map<number, Set<number>>()
  for (const [a, b] of links) {
    if (!imports.has(a!)) imports.set(a!, new Set())
    imports.get(a!)!.add(b!)
  }
  const defs = new Map<string, number[][]>()
  for (const [id, methods] of Object.entries(calls))
    methods.forEach((m, i) => {
      if (!defs.has(m.name)) defs.set(m.name, [])
      defs.get(m.name)!.push([+id, i])
    })
  const paths: number[][] = []
  for (const [id, methods] of Object.entries(calls))
    methods.forEach((m, i) => {
      for (const use of m.uses) {
        const candidates = defs.get(use)
        if (!candidates) continue
        const local = candidates.filter(([file]) => file === +id)
        const matches = local.length ? local : candidates.filter(([file]) => imports.get(+id)?.has(file!))
        if (matches.length === 1) paths.push([+id, i, ...matches[0]!])
      }
    })
  return paths
}

export function mapPage(map: Index, query = "", offset = 0) {
  const search = query.trim().toLowerCase()
  const matches = map.files.flatMap((f, i) =>
    !search || f.toLowerCase().includes(search) || map.symbols[i]?.some((s) => s.toLowerCase().includes(search))
      ? [i]
      : [],
  )
  const ids = matches.slice(offset, offset + 20)
  const selected = new Set(ids)
  const connections = map.paths.filter(([a, , b]) => selected.has(a!) || selected.has(b!))
  const method = (file: number, n: number) => {
    const m = map.calls[file]![n]!
    return map.files[file] + ":" + m.line + " " + m.name
  }
  return {
    total: map.files.length,
    partial: map.limited,
    matches: matches.length,
    nextOffset: offset + 20 < matches.length ? offset + 20 : undefined,
    files: ids.map((i) => ({
      file: map.files[i],
      entry: map.entries.includes(i),
      symbols: map.symbols[i]?.slice(0, 40),
      imports: map.links
        .filter(([a]) => a === i)
        .slice(0, 20)
        .map(([, b]) => map.files[b!]),
    })),
    calls: connections.slice(0, 80).map(([a, i, b, j]) => [method(a!, i!), method(b!, j!)]),
    moreCalls: connections.length > 80,
  }
}

async function parsePython(executable: string, files: string[]): Promise<Array<Method[] | null>> {
  return new Promise((resolve) => {
    const proc = spawn(executable, [], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] })
    let output = ""
    const timer = setTimeout(() => proc.kill(), 120000)
    proc.on("error", () => resolve([]))
    proc.stdout.setEncoding("utf8").on("data", (chunk) => (output += chunk))
    proc.stdin.on("error", () => {})
    proc.on("close", () => {
      clearTimeout(timer)
      try {
        resolve(
          output
            .trim()
            .split("\n")
            .map((line) => JSON.parse(line)),
        )
      } catch {
        resolve([])
      }
    })
    proc.stdin.end(files.map((f) => JSON.stringify(f)).join("\n") + "\n")
  })
}

export function summaryFile(folder: string, file: string) {
  const id = createHash("sha256").update(file).digest("hex").slice(0, 20)
  return join(
    folder,
    "markdown",
    posix
      .basename(file)
      .replace(/[^\p{L}\d._-]/gu, "_")
      .slice(0, 64) +
      "-" +
      id +
      ".md",
  )
}
export async function writeSummaries(map: Index, folder: string) {
  const dir = join(folder, "markdown")
  await mkdir(dir, { recursive: true })
  const current = new Set(await readdir(dir))
  const entry = new Set(map.entries)
  const outgoing = map.files.map(() => [] as number[]),
    incoming = map.files.map(() => [] as number[])
  for (const [a, b] of map.links) {
    outgoing[a!]!.push(b!)
    incoming[b!]!.push(a!)
  }
  const names = map.files.map((file) => posix.basename(summaryFile(folder, file).replaceAll("\\", "/")))
  const references = (ids: number[]) =>
    ids
      .slice(0, 60)
      .map((i) => "- [[" + names[i]!.slice(0, -3) + "|" + map.files[i] + "]]")
      .join("\n")
  for (let i = 0; i < map.files.length; i += 20) {
    await Promise.all(
      map.files.slice(i, i + 20).map(async (file, j) => {
        const id = i + j,
          path = join(dir, names[id]!)
        const defs = map.calls[id] ?? []
        const functions = defs.filter((m) => m.name !== "<módulo>")
        const role = entry.has(id)
          ? "Entrada provável do programa"
          : file.endsWith(".md")
            ? "Documentação"
            : /\.(json|toml|ya?ml)$/.test(file)
              ? "Dados ou configuração"
              : functions.length
                ? "Módulo de código"
                : "Arquivo de projeto"
        const action = defs.find((m) => m.uses.length)
        const text = [
          "# " + file,
          "",
          role +
            ". " +
            (functions.length
              ? "Define " +
                functions
                  .slice(0, 6)
                  .map((m) => m.name)
                  .join(", ") +
                ". "
              : "") +
            (action ? "Em " + action.name + " chama " + action.uses.slice(0, 5).join(", ") + ". " : "") +
            "Recebe referências de " +
            incoming[id]!.length +
            " arquivos e depende de " +
            outgoing[id]!.length +
            ".",
          "",
          "## Estrutura",
          ...defs
            .slice(0, 120)
            .map(
              (m) => "- L" + m.line + " · " + m.name + (m.uses.length ? " → " + m.uses.slice(0, 16).join(", ") : ""),
            ),
          "",
          "## Dependências",
          references(outgoing[id]!),
          "",
          "## Referências",
          references(incoming[id]!),
        ].join("\n")
        const marker = "<!-- kore:" + createHash("sha256").update(text).digest("hex") + " -->\n"
        if (current.has(names[id]!)) {
          const old = await readFile(path, "utf8").catch(() => "")
          if (old.startsWith(marker) || !old.startsWith("<!-- kore:")) return
          const body = old.slice(old.indexOf("\n") + 1)
          if (!old.startsWith("<!-- kore:" + createHash("sha256").update(body).digest("hex") + " -->")) return
          const temp = path + "." + randomUUID()
          await writeFile(temp, marker + text)
          await rename(temp, path)
        } else
          await writeFile(path, marker + text, { flag: "wx" }).catch((e: NodeJS.ErrnoException) => {
            if (e.code !== "EEXIST") throw e
          })
      }),
    )
  }
}
