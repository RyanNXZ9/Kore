import { createEffect, createSignal, onCleanup, onMount, Show, untrack, type Component } from "solid-js"
import { useTheme } from "@opencode/ui/theme/context"
import { useKoreVisual } from "./api"
import { drawAsciiScene } from "./ascii-engine"
import { applyAsciiPaletteVars } from "./ascii-palette"
import { ASCII_THEME_BY_ID, DEFAULT_ASCII_SCENE } from "./ascii-themes"
import { applyCustomThemeVars, buildCustomDesktopTheme } from "./custom-theme"
import { KorePluginHost } from "./plugin-host"
import { KoreBottomHud } from "./prism-widgets"
import { KoreTutorialOverlay } from "./tutorial"
import "./kore-bg.css"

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
    const trail: { x: number; y: number; born: number }[] = []
    const fx = { glyphs, scale, fontFamily: codeFont, trail, now: 0 }
    const move = (event: PointerEvent) => {
      if (reduceMotion || untrack(visual).asciiPaused || event.buttons) return
      if (event.target instanceof Element && event.target.closest("button,input,textarea,aside,dialog,nav,[contenteditable=true]")) return
      const x = event.clientX, y = event.clientY
      const prev = trail.at(-1)
      if (prev && Math.hypot(prev.x-x, prev.y-y) < 9) return
      trail.push({x,y,born: performance.now()})
      if (trail.length > 12) trail.shift()
    }
    window.addEventListener("pointermove", move, {passive:true})
    let raf = 0
    let last = 0
    let t = 0
    let painted = false

    // The renderer reads the device-pixel ratio from the context transform, so the canvas is sized in device px
    // and every coordinate it receives stays in CSS px.
    const paint = () => {
      fx.now = performance.now()
      while (trail.length && fx.now - trail[0]!.born > 650) trail.shift()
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
      window.removeEventListener("pointermove", move)
      window.removeEventListener("resize", resize)
      mq?.removeEventListener?.("change", onMotionChange)
    })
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

      <KoreBottomHud />
      <KorePluginHost />
      <KoreTutorialOverlay />

      <Show when={liveToast()}>
        <div class="kore-live-toast" role="status">
          {liveToast()}
        </div>
      </Show>
    </>
  )
}
