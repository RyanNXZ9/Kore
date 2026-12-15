import { createSignal, For, Show } from "solid-js"
import "./flight.css"
const tools = [
  [
    "remotion",
    "Remotion",
    "Vídeo tipográfico Full HD · 3,5 s por linha. Requer Node.js com npm e Edge ou Chrome.",
    "Renderizar MP4",
  ],
  ["motion", "Motion Canvas", "Animação com texto em movimento. Uma cena por linha.", "Abrir animação"],
  [
    "slidev",
    "Slidev",
    "Apresentação interativa. Use # para títulos e --- em uma linha para separar páginas. Apenas texto e listas.",
    "Gerar apresentação",
  ],
  ["marp", "Marp", "Converta Markdown em uma apresentação HTML. Separe as páginas com ---.", "Exportar HTML"],
  ["fabric", "Fabric.js", "Edite texto, imagens e formas. Baixe o resultado em PNG ou SVG.", "Abrir editor"],
  [
    "excalidraw",
    "Excalidraw",
    "Cada linha vira um bloco editável. Salve pelo menu do quadro antes de fechar.",
    "Criar diagrama",
  ],
  [
    "penpot",
    "Penpot",
    "Cria e copia um SVG de até dez linhas. Cole em um arquivo no Penpot ou importe o SVG salvo. O site abre no navegador.",
    "Copiar SVG e abrir Penpot",
  ],
  [
    "manim",
    "Manim",
    "Uma parábola por linha, y = x²/(n + 2), com n a partir de zero. Requer Python 3.12 e FFmpeg.",
    "Renderizar gráfico MP4",
  ],
  [
    "whisper",
    "Whisper.cpp",
    "Escolha um áudio ou vídeo. Gera TXT e SRT localmente com FFmpeg. Modelo base multilíngue de 142 MiB.",
    "Transcrever mídia",
  ],
  [
    "comfy",
    "ComfyUI",
    "Inicie o ComfyUI em 127.0.0.1:8188 e escolha um modelo SD 1.5. Gera PNG 512 × 512 e salva o fluxo.",
    "Gerar imagem",
  ],
] as const

export function StudioLab(p: { call: (data: Record<string, unknown>) => Promise<any>; slides: () => string }) {
  const [language, lang] = createSignal("pt")
  const [idx, select] = createSignal(0),
    [busy, setBusy] = createSignal(""),
    [ready, setReady] = createSignal(false)
  const [error, fail] = createSignal(""),
    [source, edit] = createSignal(""),
    [path, save] = createSignal("")
  const [models, list] = createSignal<string[]>([]),
    [checkpoint, choose] = createSignal("")
  const item = () => tools[idx()]!
  const id = () => item()[0]
  const slides = () => ["slidev", "marp"].includes(id())
  const external = () => ["comfy", "penpot"].includes(id())
  const [entries, setEntries]=createSignal<{key:string,file:string,at:number}[]>([])
  async function recent(){
    const r=await p.call({action:"studio.lab",mode:"list"})
    if(Array.isArray(r))setEntries(r)
  }
  async function invoke(mode: string) {
    if (busy()) return
    fail("")
    setBusy(
      mode === "status" ? "Verificando…" : mode === "install" ? "Instalando dependências…" : "Preparando produção…",
    )
    try {
      const r = await p.call({
        action: "studio.lab",
        mode,
        tool: id(),
        source: source(),
        language: language(),
        checkpoint: checkpoint(),
      })
      if (r.canceled) return
      setReady(r.ready)
      if (r.models) {
        list(r.models)
        choose(r.models[0] || "")
      }
      if (r.path) save(r.path)
      if(mode==="status"||r.path)await recent()
    } catch (e) {
      fail(
        String(e)
          .replace(/^Error: Error invoking remote method.*?Error: /, "")
          .slice(-900),
      )
    } finally {
      setBusy("")
    }
  }
  return (
    <details
      class="k-flight"
      onToggle={(e) => {
        if (e.currentTarget.open) void invoke("status")
      }}
    >
      <summary>
        Studio 2.0 <small>{busy() || "10 ferramentas"}</small>
      </summary>
      <fieldset disabled={!!busy()}>
        <select
          aria-label="Ferramenta de produção"
          value={idx()}
          onChange={(e) => {
            select(+e.currentTarget.value)
            save("")
            setReady(false)
            list([])
            void invoke("status")
          }}
        >
          <For each={tools}>{(t, i) => <option value={i()}>{t[1]}</option>}</For>
        </select>
        <p>{item()[2]}</p>
        <Show when={id() === "whisper"}>
          <select aria-label="Idioma da gravação" value={language()} onChange={(e) => lang(e.currentTarget.value)}>
            <option value="pt">Português</option>
            <option value="en">Inglês</option>
            <option value="es">Espanhol</option>
            <option value="auto">Detectar idioma</option>
          </select>
        </Show>
        <Show when={id() !== "whisper"}>
          <textarea
            rows="6"
            placeholder={
              id() === "comfy"
                ? "Descreva a imagem"
                : slides()
                  ? "# Abertura\n\n---\n\n# Próxima página"
                  : "Digite uma linha por elemento"
            }
            value={source()}
            onInput={(e) => edit(e.currentTarget.value)}
          />
          <Show when={slides()}>
            <button onClick={() => edit(p.slides())}>Usar slides do Studio</button>
          </Show>
          <Show when={!slides() && id() !== "comfy" && id() !== "penpot"}>
            <small>Até 24 linhas por produção.</small>
          </Show>
        </Show>
        <Show when={id() === "comfy"}>
          <button onClick={() => invoke("status")}>Atualizar modelos</button>
          <Show when={models().length}>
            <select aria-label="Checkpoint" value={checkpoint()} onChange={(e) => choose(e.currentTarget.value)}>
              <For each={models()}>{(name) => <option>{name}</option>}</For>
            </select>
          </Show>
        </Show>
        <Show when={!ready() && !external()}>
          <Show when={id() !== "whisper" && id() !== "manim"}>
            <small>Instalação local via Node.js e npm.</small>
          </Show>
          <button onClick={() => invoke("install")}>Instalar {item()[1]}</button>
          <Show when={id() === "whisper"}>
            <button onClick={() => invoke("model")}>Selecionar ggml-base.bin</button>
          </Show>
        </Show>
        <Show when={ready()}>
          <button disabled={!source().trim() && id() !== "whisper"} onClick={() => invoke("run")}>
            {item()[3]}
          </button>
        </Show>
      </fieldset>
      <Show when={error()}>
        <p role="alert">{error()}</p>
      </Show>
      <Show when={path()}>
        <button onClick={() => p.call({ action: "open.folder", path: path() })}>Mostrar arquivos salvos</button>
      </Show>
      <Show when={entries().length}>
        <details>
          <summary>Produções recentes <small>{entries().length}</small></summary>
          <For each={entries()}>{e=><button onClick={()=>p.call({action:"studio.lab",mode:"reopen",key:e.key}).catch(err=>fail(String(err)))}>{e.file.endsWith(".html")?"Abrir prévia":e.file} · {new Date(e.at).toLocaleString("pt-BR")}</button>}</For>
        </details>
      </Show>
    </details>
  )
}
