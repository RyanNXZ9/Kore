import { createEffect, createSignal, For, onCleanup, onMount, Show, untrack, type Component } from "solid-js"
import { useTheme } from "@opencode/ui/theme/context"
import { KORE_DAEMON_BASE, koreApi, useKoreVisual, type KoreMascotId } from "./api"
import { notifyKoreRelay } from "./relay"
import { drawAsciiScene } from "./ascii-engine"
import { applyAsciiPaletteVars } from "./ascii-palette"
import { ASCII_THEME_BY_ID, DEFAULT_ASCII_SCENE } from "./ascii-themes"
import { applyCustomThemeVars, buildCustomDesktopTheme } from "./custom-theme"
import { KoreBottomHud, isSvgGhostMascot } from "./prism-widgets"
import { KoreTutorialOverlay } from "./tutorial"
import "./kore-bg.css"

// Dialog text that signals a usage/rate limit, matched case-insensitively against visible toast/dialog text.
const LIMIT_PATTERNS = [
  "rate limit",
  "usage limit",
  "limit reached",
  "reached your limit",
  "reached your usage limit",
  "out of usage",
  "quota exceeded",
  "too many requests",
  "try again later",
  "limite de uso",
  "limite atingido",
  "limite de taxa",
] as const

const GENGAR_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 220" fill="none">
<defs><linearGradient id="krGhost" x1="50" y1="40" x2="185" y2="190" gradientUnits="userSpaceOnUse"><stop stop-color="#ac79dc"/><stop offset=".55" stop-color="#7044a4"/><stop offset="1" stop-color="#412260"/></linearGradient></defs>
<path d="m39 100-8-31 23 7-1-49 40 33 16-25 14 22 26-30 4 35 46-35-7 49 22-7-9 37 15 13-19 10 13 27-25 3 1 24-27-5-9 22-26-14-26 15-24-17-24 4 2-25-25-5 15-24-16-15Z" fill="url(#krGhost)" stroke="#352044" stroke-width="4" stroke-linejoin="round"/>
<path d="m54 85 40 17-7 17c-15 1-28-10-33-34Zm133 0-40 17 7 17c15 1 28-10 33-34Z" fill="#f06584" stroke="#352044" stroke-width="3"/>
<path d="M60 122q60 28 121-1c-11 37-29 48-60 48-30 0-51-15-61-47Z" fill="#fffbf4" stroke="#352044" stroke-width="4" stroke-linejoin="round"/>
</svg>`

const HAUNTER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 260 220" fill="none">
<defs><linearGradient id="krHaunt" x1="74" y1="41" x2="172" y2="175" gradientUnits="userSpaceOnUse"><stop stop-color="#a58ae6"/><stop offset="1" stop-color="#554484"/></linearGradient></defs>
<path d="m62 82-11-37 33 15 11-33 26 30 28-22 9 25 39-16-7 36 20 15-23 16 8 18-26 3-4 22-24-7-15 21-22-13-24 12-7-22-26 6 2-27-20-10Z" fill="url(#krHaunt)" stroke="#342b58" stroke-width="3.5" stroke-linejoin="round"/>
<path d="m75 78 35 17-10 18c-15-2-22-13-25-35Zm101 0-35 17 10 18c15-2 22-13 25-35Z" fill="#f3f0ff" stroke="#342b58" stroke-width="2"/>
<path d="M76 120q51 20 102-2c-7 28-26 42-52 41-21-1-41-15-50-39Z" fill="#281f43" stroke="#342b58" stroke-width="3"/>
</svg>`

const MEWTWO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 260 260" fill="none">
<defs>
<radialGradient id="krPsyField"><stop stop-color="#be8bff" stop-opacity=".5"/><stop offset=".5" stop-color="#8154c8" stop-opacity=".18"/><stop offset="1" stop-color="#8154c8" stop-opacity="0"/></radialGradient>
<linearGradient id="krPsyArc"><stop stop-color="#d1a6ff" stop-opacity="0"/><stop offset=".5" stop-color="#d1a6ff" stop-opacity=".9"/><stop offset="1" stop-color="#f1a4ed" stop-opacity="0"/></linearGradient>
<linearGradient id="krMewBody" x1="80" y1="30" x2="180" y2="230" gradientUnits="userSpaceOnUse"><stop stop-color="#efe9fa"/><stop offset=".6" stop-color="#c3b1e0"/><stop offset="1" stop-color="#7c56b8"/></linearGradient>
</defs>
<circle cx="130" cy="130" r="118" fill="url(#krPsyField)"/>
<g stroke="url(#krPsyArc)" stroke-width="2"><ellipse cx="130" cy="132" rx="112" ry="44" transform="rotate(-26 130 132)"/><ellipse cx="130" cy="132" rx="104" ry="40" transform="rotate(34 130 132)"/></g>
<path d="M108 54c-4-16 4-24 12-12l6 12c6-2 12-2 18 0l6-12c8-12 16-4 12 12 10 10 12 24 4 36 14 14 22 34 18 58-2 12-8 24-16 34 14 6 30 0 42-14 6-6 14 2 6 12-16 20-40 28-64 20-8 14-14 26-22 26s-14-12-22-26c-12-12-20-32-22-52-4-24 4-44 18-58-8-12-6-26 4-36Z" fill="url(#krMewBody)" stroke="#472d75" stroke-width="3" stroke-linejoin="round"/>
<path d="M114 78l14 6-4 6c-6 0-10-4-10-12Zm32 0-14 6 4 6c6 0 10-4 10-12Z" fill="#a855f7"/>
<circle cx="72" cy="84" r="3" fill="#f2c9ff"/><circle cx="192" cy="70" r="2.5" fill="#f2c9ff"/><circle cx="186" cy="194" r="3" fill="#e9a8ff"/>
</svg>`


export const KoreBackgroundLayer: Component = () => {
  const visual = useKoreVisual()
  const theme = useTheme()
  const [liveToast, setLiveToast] = createSignal("")
  const [canvasEl, setCanvasEl] = createSignal<HTMLCanvasElement | undefined>()
  let toastTimer: ReturnType<typeof setTimeout> | undefined

  const flashToast = (msg: string, ms = 4500) => {
    setLiveToast(msg)
    if (toastTimer) clearTimeout(toastTimer)
    toastTimer = setTimeout(() => setLiveToast(""), ms)
  }

  // Wallpaper + ASCII scene flags drive the translucent body/panel treatment in kore-bg.css
  createEffect(() => {
    if (typeof document === "undefined") return
    const v = visual()
    if (v.wallpaperDataUrl) document.documentElement.dataset.koreWallpaper = "true"
    else delete document.documentElement.dataset.koreWallpaper
    if (v.asciiScene !== "none") {
      document.documentElement.dataset.koreAscii = "true"
      const pal = ASCII_THEME_BY_ID.get(v.asciiScene)
      if (pal?.light) document.documentElement.dataset.koreSceneLight = "true"
      else delete document.documentElement.dataset.koreSceneLight
    } else {
      delete document.documentElement.dataset.koreAscii
      delete document.documentElement.dataset.koreSceneLight
    }
  })

  // Apply the active ASCII scene's full colour palette to root tokens (unless a custom theme overrides it).
  createEffect(() => {
    const v = visual()
    if (v.customTheme.enabled || v.asciiScene === "none") return
    const palette = ASCII_THEME_BY_ID.get(v.asciiScene)
    if (!palette) return
    const reset = applyAsciiPaletteVars(palette)
    onCleanup(reset)
  })

  // A custom theme is a real DesktopTheme: the registry lists it, the picker selects it, the preload restores it.
  createEffect(() => {
    const custom = visual().customTheme
    if (!custom.enabled) return
    const unregister = theme.registerTheme(buildCustomDesktopTheme(custom))
    const resetVars = applyCustomThemeVars(custom)
    onCleanup(() => {
      unregister()
      resetVars()
    })
  })

  // Animated ASCII background loop — the ported 53-scene character-field renderer.
  createEffect(() => {
    const canvas = canvasEl()
    const scene = visual().asciiScene
    const glyphs = visual().asciiGlyphs
    const scale = visual().asciiScale
    const intensity = visual().asciiIntensity
    if (!canvas || scene === "none") return

    const palette = ASCII_THEME_BY_ID.get(scene) ?? ASCII_THEME_BY_ID.get(DEFAULT_ASCII_SCENE)!
    const ctx = canvas.getContext("2d")
    if (!ctx) return

    const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)")
    let reduceMotion = mq?.matches ?? false
    const strength = Math.max(0.2, Math.min(1, intensity / 100))
    const rootStyle = getComputedStyle(document.documentElement)
    const codeFont =
      rootStyle.getPropertyValue("--v2-font-family-code").trim() ||
      rootStyle.getPropertyValue("--font-family-mono").trim()
    const fx = { glyphs, scale, fontFamily: codeFont }
    let raf = 0
    let last = 0
    let t = 0
    let painted = false

    // The renderer reads the device-pixel ratio from the context transform, so the canvas is sized in device px
    // and every coordinate it receives stays in CSS px.
    const paint = () => {
      drawAsciiScene(ctx, window.innerWidth, window.innerHeight, palette, t, strength, undefined, fx)
      painted = true
    }

    const resize = () => {
      const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1))
      canvas.width = Math.max(1, Math.floor(window.innerWidth * dpr))
      canvas.height = Math.max(1, Math.floor(window.innerHeight * dpr))
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      painted = false
      if (reduceMotion) paint()
    }
    resize()
    window.addEventListener("resize", resize)

    const tick = (now: number) => {
      if (reduceMotion) {
        raf = 0
        if (!painted) paint()
        return
      }
      raf = requestAnimationFrame(tick)
      if (document.hidden) return
      if (now - last < 66) return
      last = now
      const live = untrack(visual)
      if (live.asciiPaused) {
        if (!painted) paint()
        return
      }
      t += 0.045 * Math.max(0.2, Math.min(3, live.asciiSpeed))
      paint()
    }

    const onMotionChange = (e: MediaQueryListEvent) => {
      reduceMotion = e.matches
      if (reduceMotion) {
        if (raf) {
          cancelAnimationFrame(raf)
          raf = 0
        }
        if (!painted) paint()
      } else if (!raf) {
        raf = requestAnimationFrame(tick)
      }
    }
    mq?.addEventListener?.("change", onMotionChange)

    if (reduceMotion) {
      paint()
    } else {
      raf = requestAnimationFrame(tick)
    }

    onCleanup(() => {
      if (raf) cancelAnimationFrame(raf)
      window.removeEventListener("resize", resize)
      mq?.removeEventListener?.("change", onMotionChange)
    })
  })

  // Dual-layer UI rate-limit detector: dismisses Free limit modal AND triggers automatic IP rotation
  createEffect(() => {
    const dismissEnabled = visual().autoDismissFreeLimit
    const rotateEnabled = visual().autoRotateOnLimit
    if (!dismissEnabled && !rotateEnabled) return

    const scan = () => {
      const nodes = document.querySelectorAll<HTMLElement>(
        '[role="dialog"], [role="alert"], [data-slot="dialog-content"], [data-component="toast"]',
      )
      for (const el of nodes) {
        const txt = (el.innerText || "").toLowerCase()
        const isLimit = LIMIT_PATTERNS.some((pat) => txt.includes(pat))
        if (!isLimit) continue

        if (
          dismissEnabled &&
          !el.dataset.koreDismissed &&
          (txt.includes("opencode go") || txt.includes("subscribe") || txt.includes("don't show again"))
        ) {
          const btns = Array.from(el.querySelectorAll<HTMLElement>('button, [role="button"]'))
          const target =
            btns.find((b) => (b.innerText || "").toLowerCase().includes("don't show again")) ??
            btns.find(
              (b) =>
                ["×", "✕", "x"].includes((b.innerText || "").trim().toLowerCase()) ||
                (b.getAttribute("aria-label") || "").toLowerCase().includes("close"),
            )
          if (target) {
            el.dataset.koreDismissed = "1"
            try {
              target.click()
            } catch {
              // Ignore click errors
            }
          }
        }

        if (rotateEnabled && !el.dataset.koreRotated) {
          el.dataset.koreRotated = "1"
          notifyKoreRelay("ui-limit")
        }
      }
    }

    const obs = new MutationObserver(scan)
    obs.observe(document.body, { childList: true, subtree: true })
    scan()
    onCleanup(() => obs.disconnect())
  })

  // Listen for Kore live toast events + Ctrl+Shift+K shortcut
  onMount(() => {
    const onToast = (e: Event) => {
      const detail = (e as CustomEvent<{ message?: string; durationMs?: number }>).detail
      if (detail?.message) flashToast(detail.message, detail.durationMs ?? 5000)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault()
        window.history.pushState({}, "", "/settings?tab=kore")
        window.dispatchEvent(new PopStateEvent("popstate"))
      }
    }
    window.addEventListener("kore:toast", onToast)
    window.addEventListener("keydown", onKey)

    const syncSettingsOpen = () => {
      const el = document.querySelector<HTMLElement>(".settings-screen")
      const visible = Boolean(el && el.offsetParent !== null && el.getBoundingClientRect().width > 0)
      if (visible) document.documentElement.dataset.koreSettingsOpen = "true"
      else delete document.documentElement.dataset.koreSettingsOpen
    }
    const settingsObs = new MutationObserver(syncSettingsOpen)
    settingsObs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "style", "class", "data-state"] })
    window.addEventListener("popstate", syncSettingsOpen)
    syncSettingsOpen()

    onCleanup(() => {
      window.removeEventListener("kore:toast", onToast)
      window.removeEventListener("keydown", onKey)
      window.removeEventListener("popstate", syncSettingsOpen)
      settingsObs.disconnect()
      delete document.documentElement.dataset.koreSettingsOpen
      if (toastTimer) clearTimeout(toastTimer)
    })
  })

  // Load active community plugins from Kore daemon
  onMount(() => {
    let cancelled = false
    void (async () => {
      try {
        const bundle = await koreApi<{
          revision?: string
          css?: string
          scripts?: Array<{ id: string; js: string; permissions?: string[] }>
        }>("/api/plugins/bundle")
        if (cancelled) return
        let styleEl = document.getElementById("kore-plugins-style") as HTMLStyleElement | null
        if (!styleEl) {
          styleEl = document.createElement("style")
          styleEl.id = "kore-plugins-style"
          document.head.appendChild(styleEl)
        }
        styleEl.textContent = bundle.css || ""

        for (const item of bundle.scripts ?? []) {
          try {
            const perms = new Set(Array.isArray(item.permissions) ? item.permissions : ["ui.inject"])
            const audit = (permission: string, detail: string) => {
              void koreApi("/api/plugins/audit", {
                method: "POST",
                body: { id: item.id, plugin_id: item.id, permission, detail },
              }).catch(() => {})
            }
            const mediatedFetch = (input: RequestInfo | URL, init?: RequestInit) => {
              const url = typeof input === "string" ? input : input instanceof Request ? input.url : String(input)
              if (!perms.has("ui.network") && !url.startsWith(KORE_DAEMON_BASE)) {
                audit("ui.network", `fetch blocked: ${url.slice(0, 140)}`)
                return Promise.reject(new Error(`[Kore] Plugin "${item.id}" não possui permissão ui.network.`))
              }
              return window.fetch(input, init)
            }
            const mediatedStorage = perms.has("storage.read")
              ? window.localStorage
              : {
                  getItem(k: string) {
                    audit("storage.read", `localStorage.getItem blocked: ${k}`)
                    return null
                  },
                  key() {
                    audit("storage.read", "localStorage.key blocked")
                    return null
                  },
                  setItem(k: string, v: string) {
                    window.localStorage.setItem(`kore.pl.${item.id}.${k}`, v)
                  },
                  removeItem(k: string) {
                    window.localStorage.removeItem(`kore.pl.${item.id}.${k}`)
                  },
                  get length() {
                    return 0
                  },
                }
            new Function("fetch", "localStorage", item.js)(mediatedFetch, mediatedStorage)
          } catch (err) {
            console.error("[Kore plugin]", item.id, err)
          }
        }
      } catch {
        // Daemon offline — native UI still works
      }
    })()
    onCleanup(() => {
      cancelled = true
    })
  })

  const ghostMascotSlots = () =>
    [visual().mascot, visual().mascotSecondary].filter((id): id is Exclude<KoreMascotId, "none"> =>
      isSvgGhostMascot(id),
    )

  const wallpaperSize = () => {
    const fit = visual().wallpaperFit
    if (fit === "tile") return { size: "auto", repeat: "repeat" }
    if (fit === "stretch") return { size: "100% 100%", repeat: "no-repeat" }
    return { size: fit, repeat: "no-repeat" }
  }

  return (
    <>
      <Show when={visual().wallpaperDataUrl}>
        <div class="kore-bg-wallpaper-layer" aria-hidden="true">
          <div
            class="kore-bg-wallpaper"
            style={{
              "background-image": `url("${visual().wallpaperDataUrl}")`,
              "background-size": wallpaperSize().size,
              "background-repeat": wallpaperSize().repeat,
              opacity: String(visual().wallpaperOpacity),
              filter: `blur(${visual().wallpaperBlur}px)`,
            }}
          />
          <div class="kore-bg-dim" style={{ opacity: String(visual().wallpaperDim) }} />
        </div>
      </Show>

      <Show when={visual().asciiScene !== "none"}>
        <div class="kore-bg-scene-layer" aria-hidden="true">
          <canvas ref={setCanvasEl} class="kore-bg-canvas" style={{ opacity: String(visual().asciiOpacity) }} />
          <div class="kore-bg-scrim" />
        </div>
      </Show>

      <Show when={ghostMascotSlots().length > 0}>
        <div class="kore-bg-ambient-layer" aria-hidden="true">
          <div class="kore-mascot-dock" data-pos={visual().mascotPosition}>
            <For each={ghostMascotSlots()}>
              {(id) => (
                <div class="kore-bg-mascot" data-glow={visual().mascotGlow ? "1" : undefined} innerHTML={ghostSvg(id)} />
              )}
            </For>
          </div>
        </div>
      </Show>

      <KoreBottomHud />
      <KoreTutorialOverlay />

      <Show when={liveToast()}>
        <div class="kore-live-toast" role="status">
          {liveToast()}
        </div>
      </Show>
    </>
  )
}

function ghostSvg(id: KoreMascotId): string {
  if (id === "gengar") return GENGAR_SVG
  if (id === "haunter") return HAUNTER_SVG
  if (id === "mewtwo") return MEWTWO_SVG
  return ""
}
