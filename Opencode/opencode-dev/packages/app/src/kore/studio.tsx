import { StudioTools } from "./studio-tools"
import mascot from "./guide.png"
import { recipe } from "./studio-playbooks"
import { createSignal as signal, createMemo, For, Show, onMount, onCleanup } from "solid-js"
import { Portal } from "solid-js/web"
import { Session } from "@opencode/schema/session"
import { SessionMessage } from "@opencode/schema/session-message"
import { useTabs, type Tab } from "@/shell/tabs/tabs"
import { useGlobal } from "@/runtime/server/runtime"
import { ServerConnection, useServers } from "@/runtime/server/registry"
import { emitKoreToast, getKoreBridge } from "./api"
import {
  base,
  teams,
  uid,
  boardFor,
  execute,
  brief,
  validate,
  fromChat,
  importAssistants,
  due,
  source,
  type Specialist,
  type Team,
  type Board,
} from "./studio-engine"
import { StudioGraph } from "./studio-graph"
import { StudioConnect } from "./studio-connect-ui"
import "./studio.css"

type RecordRun = { directory: string; name: string; id: string; team?: string; at: string; text: string; ok: boolean }
type Library = { boards: Board[]; agents: Specialist[]; teams: Team[]; pins: string[]; history: RecordRun[] }
const pages = ["Canvas", "Assistentes", "Equipes", "Ferramentas", "Conectores", "Histórico"]
const error = (e: unknown) => (e instanceof Error ? e.message : String(e))
const same = (a: string, b: string) =>
  a.replaceAll("\\", "/").replace(/\/$/, "") === b.replaceAll("\\", "/").replace(/\/$/, "")
const [pending, setPending] = signal(false)
const [shortcuts, setShortcuts] = signal<Specialist[]>([])
const launch = (agent?: string) => window.dispatchEvent(new CustomEvent("kore:studio", { detail: { agent } }))
export function StudioLaunch() {
  return (
    <Show when={getKoreBridge()?.studio}>
      <button
        class="kstudio-open"
        title={pending() ? "Aprovação pendente" : "Agent Canvas · Assistentes, equipes e MCP"}
        aria-label="Agent Canvas"
        onClick={() => launch()}
      >
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4">
          <rect x="2" y="7" width="6" height="6" rx="2" />
          <rect x="12" y="2" width="6" height="6" rx="2" />
          <rect x="12" y="12" width="6" height="6" rx="2" />
          <path d="M8 10h2V5h2m-2 5v5h2" />
        </svg>
        <Show when={pending()}>
          <i />
        </Show>
      </button>
      <For each={shortcuts()}>
        {(a) => (
          <button title={"Conversar · " + a.name} class="kstudio-open" onClick={() => launch(a.id)}>
            {a.name.slice(0, 2)}
          </button>
        )}
      </For>
    </Show>
  )
}
export function KoreStudio(props: { current: () => Tab | undefined }) {
  const bridge = getKoreBridge()
  if (!bridge?.studio) return null
  const ipc = bridge.studio
  const tabs = useTabs(),
    global = useGlobal(),
    servers = useServers()
  const server = () => {
    const conn = servers.visible.find((c) => c.type === "sidecar")
    if (!conn) throw Error("Aguardando servidor local do Kore.")
    const key = ServerConnection.key(conn),
      ctx = global.serverCtx(key)
    if (!ctx) throw Error("Servidor local iniciando.")
    return { key, ctx, api: ctx.sdk.api }
  }
  const [db, update] = signal<Library>({ boards: [], agents: [], teams: [], pins: [], history: [] })
  const [dir, setDir] = signal(""),
    [page, show] = signal("Canvas"),
    [visible, display] = signal(false),
    [warning, warn] = signal("")
  const [current, choose] = signal(""),
    [query, search] = signal(""),
    [editing, edit] = signal<Specialist>(),
    [team, compose] = signal<Team>()
  const [models, options] = signal<{ id: string; providerID: string; name: string }[]>([]),
    [connect, setConnect] = signal<any>()
  const [busy, running] = signal(""),
    [active, highlight] = signal(""),
    [log, record] = signal(""),
    [hooks, setHooks] = signal<Record<string, string>>({})
  const [prompt, confirm] = signal<{ title: string; text: string; finish: (ok: boolean) => void }>()
  const agents = createMemo(() => [
    ...base.map((a) => db().agents.find((v) => v.id === a.id) ?? a),
    ...db().agents.filter((a) => !base.some((v) => v.id === a.id)),
  ])
  const allTeams = createMemo(() => [...db().teams, ...teams])
  const boards = createMemo(() => db().boards.filter((b) => same(b.directory, dir())))
  const selected = createMemo(() => boards().find((b) => b.id === current()) ?? boards()[0])
  const profile = (id: string) => agents().find((a) => a.id === id)
  const favorites = () =>
    db()
      .pins.map(profile)
      .filter((a): a is Specialist => !!a)
  const [category, filter] = signal(""),
    [count, limit] = signal(6),
    [detail, expand] = signal(""),
    [tour, step] = signal(-1)
  const guides = [
    [
      "Comece pela equipe",
      "Abra Equipes e filtre pela área. Em Ver detalhes você encontra os papéis e o que a equipe entrega. Usar equipe cria um quadro neste projeto.",
      "Equipes",
    ],
    [
      "Dê uma missão",
      "Escreva o resultado esperado no campo Objetivo. Exemplo — Analise o carrinho e proponha testes para o cálculo do frete.",
      "Canvas",
    ],
    [
      "Acompanhe o fluxo",
      "Clique em uma etapa para editar. A linha tracejada devolve a tarefa ao executor quando a revisão pede ajustes. Em Opções você pode exigir aprovação da especificação.",
      "Canvas",
    ],
    [
      "Confira a entrega",
      "Executar equipe usa o modelo de cada perfil. Você pode parar a execução e consultar os resultados em Histórico. Patches sempre pedem sua aprovação.",
      "Histórico",
    ],
  ]
  const reset = () => {
    filter("")
    limit(6)
    expand("")
    search("")
  }
  const normalize = (v: string) =>
    v
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
  const matches = (s: string) => normalize(s).includes(normalize(query().trim()))
  const kind = (a: Specialist) =>
    a.id.startsWith("lab-")
      ? "Avançados"
      : a.id.startsWith("expert-")
        ? "Especialistas"
        : a.id.startsWith("tool-")
          ? "Ferramentas"
          : "Personalizados"
  const filteredAgents = () =>
    agents().filter(
      (a) =>
        (!category() || (category() === "Fixados" ? db().pins.includes(a.id) : category() === kind(a))) &&
        matches([a.name, ...a.skills, a.prompt].join(" ")),
    )
  const filteredTeams = () =>
    allTeams().filter(
      (t) =>
        (!category() || category() === recipe(t.id)[0] || category() === (t.permanent ? "Permanentes" : "Avulsas")) &&
        matches([t.name, ...recipe(t.id), ...t.agents.map((id) => profile(id)?.name)].join(" ")),
    )
  const total = () => (page() === "Equipes" ? filteredTeams().length : filteredAgents().length)
  const toggle = (id: string) => expand(detail() === id ? "" : id)

  const fail = (e: unknown) => {
    warn(error(e))
    if (!visible()) emitKoreToast(error(e))
  }
  const attempt = (fn: () => Promise<unknown>) => fn().catch(fail)
  let loaded: Promise<void>,
    saveTimer: ReturnType<typeof setTimeout> | undefined,
    dirty = false
  function flush() {
    clearTimeout(saveTimer)
    if (!dirty) return
    dirty = false
    void ipc({ action: "save", data: JSON.parse(JSON.stringify(db())) }).catch((e) => {
      dirty = true
      fail(e)
    })
  }
  function save(p: Partial<Library>) {
    update({ ...db(), ...p })
    if (p.pins || p.agents) setShortcuts(favorites().slice(0, 3))
    dirty = true
    clearTimeout(saveTimer)
    saveTimer = setTimeout(flush, 180)
  }
  function saveBoard(b: Board) {
    save({
      boards: db().boards.some((x) => x.id === b.id)
        ? db().boards.map((x) => (x.id === b.id ? b : x))
        : [b, ...db().boards],
    })
  }
  function view(b: Board) {
    setDir(b.directory)
    choose(b.id)
    show("Canvas")
    display(true)
  }
  function close() {
    flush()
    display(false)
  }
  function add(t: Team, temporary = false) {
    const b = boardFor(dir(), t)
    saveBoard({ ...b, temporary } as Board)
    view(b)
  }
  async function remove(b: Board) {
    if (busy() === b.id) throw Error("Interrompa a execução primeiro.")
    await approval("Excluir quadro?", b.name + " · " + b.directory)
    if (hooks()[b.id]) await ipc({ action: "close", id: b.id })
    save({ boards: db().boards.filter((v) => v.id !== b.id) })
  }
  function approval(title: string, text: string) {
    return new Promise<void>((resolve, reject) => {
      if (prompt()) return reject(Error("Já existe uma aprovação pendente."))
      display(true)
      setPending(true)
      confirm({
        title,
        text,
        finish: (ok) => {
          confirm(undefined)
          setPending(false)
          if (ok) resolve()
          else reject(Error("Recusado."))
        },
      })
    })
  }
  let chosen: Specialist["model"]
  let catalogRequest = 0
  const [loadingModels, setLoadingModels] = signal(false)
  async function refreshModels() {
    const id = ++catalogRequest,
      directory = dir(),
      { api } = server()
    setLoadingModels(true)
    try {
      // On a cold sidecar the model registry is populated after the first /model response.
      for (let i = 0; i < 10; i++) {
        if (id !== catalogRequest || directory !== dir() || !visible()) return
        const list = await api.model.list({ location: { directory }, types: ["chat"] })
        if (id !== catalogRequest || directory !== dir()) return
        const available = list.data.filter((m) => m.enabled)
        if (available.length) {
          options(available)
          return
        }
        await new Promise((r) => setTimeout(r, 650))
      }
    } finally {
      if (id === catalogRequest) setLoadingModels(false)
    }
  }
  async function open(detail: any = {}) {
    await loaded
    reset()
    if (prompt()) {
      display(true)
      return
    }
    warn("")
    search("")
    edit(undefined)
    compose(undefined)
    setConnect(detail)
    const { key, api } = server(),
      tab = props.current()
    if ((tab?.type === "session" || tab?.type === "draft") && tab.server !== key)
      throw Error("Abra um projeto local do Kore.")
    const sess = tab?.type === "session" ? await api.session.get({ sessionID: tab.sessionId }) : undefined
    const directory =
      (tab?.type === "draft" ? tab.directory : sess?.location.directory) || (await bridge?.dotDirectory?.())
    if (!directory) throw Error("Abra uma aba de projeto no Kore.")
    setDir(directory)
    const chip = Array.from(
      document.querySelectorAll<HTMLElement>('[data-action="composer-model"][data-kore-model]'),
    ).find((el) => el.getClientRects().length)
    chosen =
      chip?.dataset.koreModel && chip.dataset.koreProvider
        ? { id: chip.dataset.koreModel, providerID: chip.dataset.koreProvider }
        : (sess?.model ?? undefined)
    if (detail.agent && profile(detail.agent)) return talk(profile(detail.agent)!,typeof detail.goal==="string"?detail.goal:undefined)
    if (!selected()) add(teams[0])
    show(detail.page || "Canvas")
    if (!detail.page && !localStorage.getItem("kore:canvas-guide")) {
      step(0)
      show("Equipes")
    }
    display(true)
    options([])
    await refreshModels()
  }
  async function session(a: Specialist, directory: string, automatic: boolean, fallback: Specialist["model"]) {
    const { key, api } = server(),
      sessionID = Session.ID.create()
    const model = a.model ?? fallback
    const permissions = automatic
      ? [
          { action: "*", resource: "*", effect: "deny" as const },
          ...["read", "glob", "grep"].map((action) => ({ action, resource: "*", effect: "allow" as const })),
        ]
      : undefined
    await api.session.create({
      id: sessionID,
      title: (automatic ? "Canvas · " : "") + a.name,
      agent: automatic ? "plan" : "build",
      location: { directory },
      model,
      permissions,
    })
    return { key, api, sessionID }
  }
  async function talk(a: Specialist, goal?: string) {
    const { key, api, sessionID } = await session(a, dir(), false, chosen)
    tabs.select(tabs.addSessionTab({ server: key, sessionId: sessionID }))
    close()
    await api.session.prompt({
      sessionID,
      id: SessionMessage.ID.create(),
      text:
        brief(a) +
        "\n" +
        (goal || "Assuma esse papel durante a conversa. Apresente-se brevemente e pergunte qual é o objetivo."),
      delivery: "steer",
    })
  }
  let stop = () => {}
  async function run(b: Board, event = "") {
    if (busy()) throw Error("Já há uma equipe em execução.")
    validate(b, agents())
    if (!b.goal.trim()) throw Error("Defina o objetivo da equipe.")
    const runModel = same(b.directory, dir()) ? chosen : undefined
    const memory = b.team
      ? db()
          .history.filter((r) => r.team === b.team && r.ok && same(b.directory, r.directory))
          .slice(0, 3)
          .reverse()
          .map((r) => r.text.slice(-1800))
          .join("\n")
      : ""
    let cancelled = false,
      interrupt: (() => void) | undefined
    const check = () => {
      if (cancelled) throw Error("Execução interrompida.")
    }
    stop = () => {
      cancelled = true
      interrupt?.()
      prompt()?.finish(false)
    }
    running(b.id)
    warn("")
    record("")
    let text = "",
      ok = false
    try {
      text = await execute(
        b,
        agents(),
        {
          check,
          log: (id, msg) => {
            highlight(id)
            record((old) => (old + "\n" + msg + "\n").slice(-48000))
          },
          clone: () => ipc({ action: "clone", directory: b.directory }),
          patch: (id, patch) => ipc({ action: "patch", id, patch }),
          discard: (id) => ipc({ action: "discard", id }),
          merge: (id) => ipc({ action: "merge", id }),
          approve: (title, text) => {
            check()
            view(b)
            return approval(title, text)
          },
          ask: async (a, task, path) => {
            check()
            const { api, sessionID } = await session(a, path || b.directory, true, runModel)
            interrupt = () => void api.session.interrupt({ sessionID }).catch(() => {})
            check()
            await api.session.prompt({
              sessionID,
              id: SessionMessage.ID.create(),
              text: brief(a) + "\n" + task,
              delivery: "steer",
            })
            for (let i = 0; i < 480; i++) {
              await new Promise((r) => setTimeout(r, 750))
              check()
              const m = (await api.message.list({ sessionID, order: "desc", limit: 10 })).data.find(
                (m) => m.type === "assistant",
              )
              if (!m) continue
              if (m.error) throw Error(m.error.message)
              const text = m.content
                .flatMap((p) => (p.type === "text" ? [p.text] : []))
                .join("\n")
                .trim()
              if (text && m.time.completed && m.content.at(-1)?.type !== "tool") {
                interrupt = undefined
                return text
              }
            }
            interrupt()
            throw Error("Tempo esgotado para " + a.name)
          },
        },
        memory,
        event,
      )
      ok = true
      try{
        const count=Number(localStorage.getItem("kore.deliveries"))||0
        localStorage.setItem("kore.deliveries",String(count+1))
      }catch{}
      if (b.temporary && !hooks()[b.id] && !b.weekly) save({ boards: db().boards.filter((x) => x.id !== b.id) })
      if ((visible() && selected()?.id === b.id) || (visible() && b.temporary)) show("Histórico")
      emitKoreToast(b.name + " · Entrega pronta no histórico.")
    } catch (e) {
      text = error(e)
      fail(e)
    } finally {
      const entry = {
        id: b.id,
        directory: b.directory,
        team: b.team,
        name: b.name,
        at: new Date().toLocaleString("pt-BR"),
        ok,
        text: text.slice(-48000),
      }
      save({ history: [entry, ...db().history].slice(0, 100) })
      flush()
      running("")
      highlight("")
      stop = () => {}
    }
  }
  async function receive(q: any) {
    await loaded
    const list = db().boards.filter((b) => same(b.directory, q.directory))
    const b = list.find((v) => v.id === q.id)
    if (q.action === "list")
      return {
        boards: list.map(({ id, name }) => ({ id, name })),
        agents: agents().map(({ id, name }) => ({ id, name })),
      }
    if (q.id && !b) throw Error("Quadro não encontrado neste projeto.")
    if (q.action === "put") {
      const next = fromChat(q.definition, q.directory, agents(), b)
      if (busy() === next.id) throw Error("Quadro em execução.")
      if (b) {
        view(b)
        await approval("Substituir quadro pelo chat?", JSON.stringify(next, null, 2))
        if (!db().boards.includes(b)) throw Error("Quadro alterado.")
      }
      saveBoard(next)
      view(next)
      return { id: next.id, name: next.name }
    }
    if (!b) throw Error("Informe o id do quadro.")
    if (q.action === "get") return b
    if (q.action === "status")
      return {
        running: busy() === b.id,
        step: busy() === b.id ? active() : null,
        last: db().history.find((r) => r.id === b.id),
      }
    if (q.action === "remove") {
      view(b)
      await remove(b)
      return { removed: true }
    }
    if (q.action === "stop") {
      if (busy() === b.id) stop()
      return { stopped: true }
    }
    if (q.action === "run" || q.action === "hook") {
      if (busy()) throw Error("Equipe ocupada.")
      if (q.action === "hook" && !hooks()[b.id]) throw Error("Webhook fechado.")
      const target = q.action === "run" && q.goal ? { ...b, goal: q.goal } : b
      validate(target, agents())
      if (!target.goal.trim()) throw Error("Preencha o objetivo.")
      if (q.action === "run") {
        view(b)
        await approval("Executar equipe pelo chat?", b.name + "\n" + target.goal)
      }
      void attempt(() => run(target, q.action === "hook" ? q.goal : ""))
      return { started: true, id: b.id }
    }
    throw Error("Ação desconhecida.")
  }
  onMount(() => {
    loaded = ipc({ action: "load" }).then((data) => {
      if (data) update(data)
      setShortcuts(favorites().slice(0, 3))
    })
    loaded.catch(fail)
    const off = bridge.onStudio?.((q) => {
      if (q.action === "offline") {
        setHooks((h) => ({ ...h, [q.id]: "" }))
        return
      }
      const reply = (data: any) => ipc({ action: "reply", id: q.request, data })
      void receive(q)
        .then(reply, (e) => reply({ error: error(e) }))
        .catch(fail)
    })
    const listener = (e: Event) => attempt(() => open((e as CustomEvent).detail))
    const shared=(e:Event)=>attempt(async()=>{
      const imported=importAssistants((e as CustomEvent<string>).detail)
      save({agents:[...imported,...db().agents]})
      await open({page:"Assistentes"})
    })
    window.addEventListener("kore:shared-agent",shared)
    window.addEventListener("kore:studio", listener)
    window.addEventListener("beforeunload", flush)
    const timer = setInterval(() => {
      if (busy() || prompt()) return
      const now = new Date(),
        b = db().boards.find((v) => due(v, now))
      if (!b?.weekly) return
      saveBoard({ ...b, weekly: { ...b.weekly, last: due(b, now) } })
      flush()
      void attempt(() => run(b))
    }, 30000)
    onCleanup(() => {
      flush()
      stop()
      off?.()
      clearInterval(timer)
      window.removeEventListener("kore:shared-agent",shared)
      window.removeEventListener("kore:studio", listener)
      window.removeEventListener("beforeunload", flush)
    })
  })
  const [linking, link] = signal(false)
  async function hook(b: Board, pub: boolean) {
    const id = b.id
    link(true)
    try {
      if (hooks()[id]) {
        await ipc({ action: "close", id })
        return
      }
      validate(b, agents())
      if (!b.goal.trim()) throw Error("Defina o objetivo antes de ativar.")
      await approval(
        pub ? "Abrir túnel público?" : "Abrir webhook local?",
        b.name +
          "\nQuem tiver a URL poderá iniciar a equipe por POST e consumir o modelo enquanto o Kore estiver aberto. Guarde a URL em segredo." +
          (pub ? " O Kore baixará o cloudflared oficial se necessário." : ""),
      )
      const url = await ipc({ action: "listen", directory: b.directory, id, public: pub })
      setHooks((h) => ({ ...h, [id]: url }))
    } finally {
      link(false)
    }
  }
  function storeProfile() {
    const a = editing()
    if (!a || !a.name.trim() || !a.prompt.trim()) return warn("Informe nome e instruções.")
    save({ agents: [a, ...db().agents.filter((x) => x.id !== a.id)] })
    edit(undefined)
    warn("")
  }
  function exportProfiles() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(agents(), null, 2)], { type: "application/json" }))
    const anchor = document.createElement("a")
    anchor.href = url
    anchor.download = "kore-assistentes.json"
    anchor.click()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
  }
  const change = (p: Partial<Specialist>) => edit({ ...editing()!, ...p })
  const teamChange = (p: Partial<Team>) => compose({ ...team()!, ...p })
  const menu = (a: Specialist) => (
    <>
      <button
        title="Fixar ou soltar"
        aria-pressed={db().pins.includes(a.id)}
        onClick={() =>
          save({ pins: db().pins.includes(a.id) ? db().pins.filter((id) => id !== a.id) : [a.id, ...db().pins] })
        }
      >
        {db().pins.includes(a.id) ? "Fixado" : "Fixar"}
      </button>
      <button onClick={() => edit(a)}>Editar</button>
      <button class="primary" onClick={() => attempt(() => talk(a))}>
        Conversar
      </button>
    </>
  )
  return (
    <Show when={visible()}>
      <Portal>
        <dialog
          class="kstudio"
          ref={(el) =>
            queueMicrotask(() => {
              if (el.isConnected) el.showModal()
            })
          }
          onCancel={(e) => {
            e.preventDefault()
            if (prompt()) prompt()?.finish(false)
            else close()
          }}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <header class="ks-row">
            <b>Kore Agents</b>
            <nav class="ks-row">
              <For each={pages}>
                {(p) => (
                  <button
                    aria-pressed={page() === p}
                    onClick={() => {
                      setConnect(undefined)
                      step(-1)
                      show(p)
                      reset()
                      warn("")
                      edit(undefined)
                      compose(undefined)
                    }}
                  >
                    {p}
                  </button>
                )}
              </For>
            </nav>
            <button
              class="ks-help"
              onClick={() => {
                reset()
                show("Equipes")
                edit(undefined)
                compose(undefined)
                step(0)
              }}
            >
              <img src={mascot} alt="" />
              Guia
            </button>
            <span class="ks-space" title={dir()}>
              {dir().split(/[\\/]/).at(-1)}
            </span>
            <Show when={busy()}>
              <button onClick={() => show("Histórico")}>Em execução</button>
              <button onClick={() => stop()}>Parar</button>
            </Show>
            <button aria-label="Fechar" onClick={close}>
              ×
            </button>
          </header>
          <Show when={warning()}>
            <button class="ks-warn" onClick={() => warn("")}>
              {warning()} ×
            </button>
          </Show>
          <Show when={page() === "Assistentes" && favorites().length}>
            <div class="ks-row ks-pins">
              <small>Fixados</small>
              <For each={favorites()}>{(a) => <button onClick={() => attempt(() => talk(a))}>{a.name}</button>}</For>
            </div>
          </Show>
          <Show when={page() === "Canvas"}>
            <div class="ks-row ks-bar">
              <select aria-label="Quadro" onChange={(e) => choose(e.currentTarget.value)}>
                <For each={boards()}>
                  {(b) => (
                    <option selected={selected()?.id === b.id} value={b.id}>
                      {b.name}
                      {b.temporary ? " · Avulso" : ""}
                    </option>
                  )}
                </For>
              </select>
              <button onClick={() => add(teams[0])}>+ Quadro</button>
              <button
                onClick={() => {
                  reset()
                  show("Equipes")
                }}
              >
                Usar equipe
              </button>
              <Show when={selected()}>
                <button disabled={!!busy()} onClick={() => attempt(() => remove(selected()!))}>
                  Excluir
                </button>
                <span class="ks-space" />
                <Show when={selected()?.temporary}>
                  <button onClick={() => saveBoard({ ...selected()!, temporary: false })}>Manter após entrega</button>
                </Show>
                <button disabled={!!busy()} class="primary" onClick={() => attempt(() => run(selected()!))}>
                  Executar equipe
                </button>
              </Show>
            </div>
            <Show when={selected()?.id} keyed fallback={<p>Crie um quadro ou selecione uma equipe.</p>}>
              {(id) => (
                <StudioGraph
                  board={selected()!}
                  agents={agents()}
                  save={saveBoard}
                  active={busy() === id ? active() : ""}
                  url={hooks()[id]}
                  linking={linking()}
                  hook={(pub) => attempt(() => hook(selected()!, pub))}
                />
              )}
            </Show>
          </Show>
          <Show when={page() === "Ferramentas" && !prompt()}>
            <StudioTools
              connect={(id) => {
                setConnect({ connect: id })
                show("Conectores")
              }}
              ask={async (tool, goal) => {
                const analysis = tool.area === "Espionagem de Ads" || tool.area === "Dados & TikTok Shop"
                await attempt(() =>
                  talk(
                    {
                      id: "creative",
                      name: tool.name,
                      skills: [tool.area, tool.name],
                      prompt:
                        "Trabalhe com " +
                        tool.name +
                        ". " +
                        tool.purpose +
                        ". " +
                        (analysis
                          ? "Defina mercado e período. Analise dados com fonte e data, diferencie estimativas e números observados. Se faltarem dados peça um relatório exportado e explique como obtê-lo."
                          : "Prepare uma proposta pronta para usar no serviço. Inclua os parâmetros relevantes ao formato, conteúdo final e instruções de execução."),
                      limit:
                        "Só consulte a conta se houver ferramenta conectada e autorizada. Não afirme ter gerado conteúdo sem resultado da ferramenta. Peça confirmação antes de consumir créditos ou publicar.",
                    },
                    goal,
                  ),
                )
              }}
            />
          </Show>
          <Show when={page() === "Conectores"}>
            <StudioConnect context={() => server().ctx} directory={dir()} initial={connect()} />
          </Show>
          <Show when={page() === "Assistentes" || page() === "Equipes"}>
            <div class="ks-row ks-bar">
              <input
                class="ks-space"
                placeholder={"Buscar em " + page()}
                value={query()}
                onInput={(e) => {
                  limit(6)
                  search(e.currentTarget.value)
                }}
              />
              <select
                aria-label="Filtrar biblioteca"
                onChange={(e) => {
                  filter(e.currentTarget.value)
                  limit(6)
                  expand("")
                }}
              >
                <option value="" selected={!category()}>
                  Todos · {total()}
                </option>
                <For
                  each={
                    page() === "Equipes"
                      ? ["Permanentes", "Avulsas", ...new Set(allTeams().map((t) => recipe(t.id)[0]))]
                      : ["Fixados", "Avançados", "Especialistas", "Ferramentas", "Personalizados"]
                  }
                >
                  {(v) => <option selected={category() === v}>{v}</option>}
                </For>
              </select>
              <Show
                when={page() === "Assistentes"}
                fallback={
                  <button class="primary" onClick={() => compose({ id: uid(), name: "", agents: [], permanent: true })}>
                    + Equipe
                  </button>
                }
              >
                <button onClick={exportProfiles}>Exportar JSON</button>
                <label class="ks-file">
                  Importar JSON
                  <input
                    type="file"
                    accept=".json"
                    hidden
                    onChange={(e) => {
                      const f = e.currentTarget.files?.[0]
                      e.currentTarget.value = ""
                      if (f)
                        void attempt(async () => {
                          if (f.size > 3000000) throw Error("Limite de 3 MB.")
                          save({ agents: [...importAssistants(await f.text()), ...db().agents] })
                        })
                    }}
                  />
                </label>
                <button
                  class="primary"
                  onClick={() =>
                    edit({
                      id: uid(),
                      name: "",
                      skills: [],
                      limit: "Peça confirmação antes de alterações externas.",
                      prompt: "",
                    })
                  }
                >
                  + Assistente
                </button>
              </Show>
            </div>
          </Show>
          <Show when={page() === "Assistentes"}>
            <Show
              when={editing()}
              fallback={
                <div class="ks-grid">
                  <For each={filteredAgents().slice(0, count())}>
                    {(a) => (
                      <article>
                        <small>
                          {kind(a)} · {a.model ? a.model.providerID + " / " + a.model.id : "Modelo ativo"}
                        </small>
                        <h3>{a.name}</h3>
                        <p>{a.skills.join(" · ")}</p>
                        <button class="ks-more" aria-expanded={detail() === a.id} onClick={() => toggle(a.id)}>
                          {detail() === a.id ? "Ocultar" : "Ver instruções"}
                        </button>
                        <Show when={detail() === a.id}>
                          <p>{a.prompt}</p>
                          <small>{a.limit}</small>
                        </Show>
                        <div class="ks-row">{menu(a)}</div>
                      </article>
                    )}
                  </For>
                  <div class="ks-bottom">
                    <Show when={total() === 0}>
                      Nada encontrado. <button onClick={reset}>Limpar filtros</button>
                    </Show>
                    <Show when={total() > count()}>
                      <button onClick={() => limit(count() + 6)}>
                        Mostrar mais · {count()} de {total()}
                      </button>
                    </Show>
                  </div>
                </div>
              }
            >
              <div class="ks-form">
                <div class="ks-row">
                  <h3 class="ks-space">Perfil do assistente</h3>
                  <button disabled={loadingModels()} onClick={() => attempt(refreshModels)}>
                    {loadingModels() ? "Carregando…" : "Atualizar modelos"}
                  </button>
                </div>
                <Show when={!loadingModels() && !models().length}>
                  <small>Nenhum modelo listado. Conecte um provedor no Kore e atualize.</small>
                </Show>
                <label>
                  Nome
                  <input value={editing()!.name} onInput={(e) => change({ name: e.currentTarget.value })} />
                </label>
                <label>
                  Provedor e modelo
                  <select
                    onChange={(e) => {
                      const m = models()[Number(e.currentTarget.value)]
                      change({ model: m ? { id: m.id, providerID: m.providerID } : undefined })
                    }}
                  >
                    <option value="-1">Modelo ativo do Kore</option>
                    <Show
                      when={
                        editing()?.model &&
                        !models().some(
                          (m) => editing()?.model?.providerID === m.providerID && editing()?.model?.id === m.id,
                        )
                      }
                    >
                      <option selected disabled value="-2">
                        {editing()?.model?.providerID} / {editing()?.model?.id} · Indisponível
                      </option>
                    </Show>
                    <For each={models()}>
                      {(m, i) => (
                        <option
                          value={i()}
                          selected={editing()?.model?.id === m.id && editing()?.model?.providerID === m.providerID}
                        >
                          {m.providerID} / {m.name} · {m.id}
                        </option>
                      )}
                    </For>
                  </select>
                </label>
                <label>
                  Instruções
                  <textarea
                    rows="5"
                    value={editing()!.prompt}
                    onInput={(e) => change({ prompt: e.currentTarget.value })}
                  />
                </label>
                <label>
                  Competências, separadas por vírgulas
                  <input
                    value={editing()!.skills.join(",")}
                    onInput={(e) => change({ skills: e.currentTarget.value.split(",") })}
                  />
                </label>
                <label>
                  Limites
                  <textarea value={editing()!.limit} onInput={(e) => change({ limit: e.currentTarget.value })} />
                </label>
                <Show when={editing()?.source}>
                  <small>
                    Adaptado de {editing()?.source} ·{" "}
                    {editing()?.id.startsWith("lab-") ? "github.com/obra/superpowers" : source}
                  </small>
                </Show>
                <div class="ks-row">
                  <button onClick={() => edit(undefined)}>Cancelar</button>
                  <button class="primary" onClick={storeProfile}>
                    Salvar perfil
                  </button>
                </div>
              </div>
            </Show>
          </Show>
          <Show when={page() === "Equipes"}>
            <Show
              when={team()}
              fallback={
                <div class="ks-grid">
                  <For each={filteredTeams().slice(0, count())}>
                    {(t) => (
                      <article>
                        <small>
                          {recipe(t.id)[0]} · {t.permanent ? "Permanente" : "Avulsa"}
                        </small>
                        <h3>{t.name}</h3>
                        <p>Entrega {recipe(t.id)[2]}.</p>
                        <button class="ks-more" aria-expanded={detail() === t.id} onClick={() => toggle(t.id)}>
                          {detail() === t.id ? "Ocultar" : "Ver detalhes"}
                        </button>
                        <Show when={detail() === t.id}>
                          <For each={t.agents}>
                            {(id, i) => (
                              <div>
                                {i() === 0 ? "Líder" : i() === t.agents.length - 1 ? "Revisão" : "Execução"} ·{" "}
                                {profile(id)?.name}
                              </div>
                            )}
                          </For>
                        </Show>
                        <div class="ks-row">
                          <button onClick={() => compose({ ...t, id: uid() })}>Personalizar</button>
                          <button class="primary" onClick={() => add(t, !t.permanent)}>
                            Usar equipe
                          </button>
                        </div>
                      </article>
                    )}
                  </For>
                  <div class="ks-bottom">
                    <Show when={total() === 0}>
                      Nada encontrado. <button onClick={reset}>Limpar filtros</button>
                    </Show>
                    <Show when={total() > count()}>
                      <button onClick={() => limit(count() + 6)}>
                        Mostrar mais · {count()} de {total()}
                      </button>
                    </Show>
                  </div>
                </div>
              }
            >
              <div class="ks-form">
                <h3>Montar equipe</h3>
                <input
                  placeholder="Nome da equipe"
                  value={team()!.name}
                  onInput={(e) => teamChange({ name: e.currentTarget.value })}
                />
                <label>
                  <input
                    type="checkbox"
                    checked={team()!.permanent}
                    onChange={(e) => teamChange({ permanent: e.currentTarget.checked })}
                  />{" "}
                  Permanente
                </label>
                <p>O primeiro coordena e o último revisa.</p>
                <For each={team()!.agents}>
                  {(id, i) => (
                    <button onClick={() => teamChange({ agents: team()!.agents.filter((_, j) => i() !== j) })}>
                      {i() + 1} · {profile(id)?.name} ×
                    </button>
                  )}
                </For>
                <select
                  onChange={(e) => {
                    if (e.currentTarget.value) teamChange({ agents: [...team()!.agents, e.currentTarget.value] })
                    e.currentTarget.value = ""
                  }}
                >
                  <option value="">Adicionar integrante…</option>
                  <For each={agents()}>{(a) => <option value={a.id}>{a.name}</option>}</For>
                </select>
                <div class="ks-row">
                  <button onClick={() => compose(undefined)}>Cancelar</button>
                  <button
                    class="primary"
                    disabled={!team()!.name.trim() || new Set(team()!.agents).size < 2 || team()!.agents.length > 30}
                    onClick={() => {
                      save({ teams: [team()!, ...db().teams] })
                      compose(undefined)
                    }}
                  >
                    Salvar equipe
                  </button>
                </div>
              </div>
            </Show>
          </Show>
          <Show when={page() === "Histórico"}>
            <div class="ks-history">
              <Show when={busy()}>
                <h3>Execução em andamento</h3>
                <pre>{log()}</pre>
              </Show>
              <For
                each={db().history.filter((r) => same(r.directory, dir()))}
                fallback={<p>Nenhuma entrega neste projeto.</p>}
              >
                {(r) => (
                  <details>
                    <summary>
                      {r.at} · {r.name} · {r.ok ? "Entregue" : "Interrompida"}
                    </summary>
                    <pre>{r.text}</pre>
                  </details>
                )}
              </For>
            </div>
          </Show>
          <Show when={guides[tour()] && !prompt()}>
            <section class="ks-guide" role="region" aria-label="Tutorial">
              <img src={mascot} alt="Kore" />
              <div>
                <small>Guia do Kore · {tour() + 1} de 4</small>
                <h3>{guides[tour()][0]}</h3>
                <p>{guides[tour()][1]}</p>
                <div class="ks-row">
                  <button
                    onClick={() => {
                      localStorage.setItem("kore:canvas-guide", "1")
                      step(-1)
                    }}
                  >
                    Fechar
                  </button>
                  <Show when={tour() > 0}>
                    <button
                      onClick={() => {
                        show(guides[tour() - 1][2])
                        step(tour() - 1)
                      }}
                    >
                      Voltar
                    </button>
                  </Show>
                  <button
                    class="primary"
                    onClick={() => {
                      reset()
                      edit(undefined)
                      compose(undefined)
                      show(tour() === 0 ? "Canvas" : tour() === 2 ? "Histórico" : "Canvas")
                      if (tour() === 3) {
                        localStorage.setItem("kore:canvas-guide", "1")
                        step(-1)
                      } else step(tour() + 1)
                    }}
                  >
                    {tour() === 3 ? "Começar" : "Próximo"}
                  </button>
                </div>
              </div>
            </section>
          </Show>
          <Show when={prompt()}>
            {(p) => (
              <div class="ks-cover">
                <section>
                  <h3>{p().title}</h3>
                  <pre>{p().text}</pre>
                  <div class="ks-row">
                    <button onClick={() => p().finish(false)}>Recusar</button>
                    <button class="primary" onClick={() => p().finish(true)}>
                      Aprovar
                    </button>
                  </div>
                </section>
              </div>
            )}
          </Show>
        </dialog>
      </Portal>
    </Show>
  )
}
