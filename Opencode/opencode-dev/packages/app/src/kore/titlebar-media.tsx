import { createSignal, onCleanup, onMount, Show, type Component } from "solid-js"
import { getKoreBridge } from "./api"
import "./titlebar-media.css"

const STORE_URL = "https://kore-plugins.vercel.app/"
const STORE_VISITED_KEY = "kore.store.visited"
const REMINDER_DELAY_MS = 10 * 60_000

export const KoreTitlebarMedia: Component<{ openExternal: (url: string) => void }> = (props) => {
  const [media, setMedia] = createSignal<{ source: string; title: string; artist: string;thumbnail?:string } | null>(null)
  const [expanded,expand]=createSignal(false)
  const [remind, setRemind] = createSignal(false)

  onMount(() => {
    const bridge = getKoreBridge()
    if (!bridge?.nowPlaying) return
    let previous="",collapse:ReturnType<typeof setTimeout>,loading=false,alive=true
    const refresh = () => {
      if (document.hidden||loading) return
      loading=true
      void bridge.nowPlaying!().then(track=>{
        if(!alive)return
        const key=track?JSON.stringify([track.source,track.title,track.artist]):""
        if(key===previous)return
        previous=key
        setMedia(track)
        clearTimeout(collapse)
        expand(!!track)
        collapse=setTimeout(()=>expand(false),4400)
      }).catch(()=>{}).finally(()=>{loading=false})
    }
    refresh()
    const timer = setInterval(refresh, 5000)
    document.addEventListener("visibilitychange", refresh)
    onCleanup(() => {
      alive=false;clearTimeout(collapse)
      clearInterval(timer)
      document.removeEventListener("visibilitychange", refresh)
    })
  })

  onMount(() => {
    if (localStorage.getItem(STORE_VISITED_KEY)) return
    const started = Date.now()
    const timer = setInterval(() => {
      if (document.hidden || Date.now() - started < REMINDER_DELAY_MS) return
      setRemind(true)
      clearInterval(timer)
    }, 15_000)
    onCleanup(() => clearInterval(timer))
  })

  const visitStore = () => {
    localStorage.setItem(STORE_VISITED_KEY, "1")
    setRemind(false)
    props.openExternal(STORE_URL)
  }

  return (
    <div class="kore-titlebar-tools">
      <div class="kore-titlebar-store-wrap">
        <button
          type="button"
          class="kore-titlebar-tool kore-titlebar-store"
          classList={{ "is-reminding": remind() }}
          aria-label="Visitar loja de plugins da Kore"
          title="Loja de plugins da Kore"
          onClick={visitStore}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
            <path d="M4 9.5h16l-1.4 10H5.4L4 9.5Z" />
            <path d="M8.5 10V7a3.5 3.5 0 0 1 7 0v3" />
            <path d="M9 14h6M12 11v6" />
          </svg>
        </button>
        <Show when={remind()}>
          <div class="kore-titlebar-reminder" role="status">
            <button type="button" class="kore-titlebar-reminder-close" aria-label="Fechar aviso" onClick={() => setRemind(false)}>×</button>
            <strong>Plugins da Kore</strong>
            <p>Sabia que a Kore fica melhor ainda com plugins? Baixe agora no site.</p>
            <button type="button" class="kore-titlebar-reminder-link" onClick={visitStore}>Acessar loja</button>
          </div>
        </Show>
      </div>
      <div
        class="kore-titlebar-tool kore-titlebar-media"
        classList={{playing:!!media(),expanded:expanded()}}
        tabindex="0"
        title={media() ? `${media()!.source}: ${media()!.title}${media()!.artist ? ` — ${media()!.artist}` : ""}` : "Nenhuma mídia tocando"}
        aria-label={media() ? `Tocando no ${media()!.source}: ${media()!.title}` : "Nenhuma mídia tocando"}
      >
        <Show when={media()}><i class="km-record" aria-hidden="true"><Show when={media()?.thumbnail?.startsWith("data:image/")}><img src={media()?.thumbnail} alt=""/></Show></i></Show>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
          <path d="M9 18V5l11-2v13" />
          <ellipse cx="6" cy="18" rx="3" ry="2" />
          <ellipse cx="17" cy="16" rx="3" ry="2" />
        </svg>
        <Show when={media()}>
          {(playing) => (
            <span class="kore-titlebar-media-text">
              <b>{playing().source}</b>
              <span>{playing().title}{playing().artist ? ` · ${playing().artist}` : ""}</span>
            </span>
          )}
        </Show>
      </div>
    </div>
  )
}
