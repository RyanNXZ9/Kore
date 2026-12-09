// Custom theme support, ported from the OpenNexus appearance editor (`opennexus_themes.py`).
// The old surface wrote raw CSS variables; here the same knobs become a registered `DesktopTheme`
// (colours) plus a small set of root variables the design system already reads (font, radius, size).
import type { DesktopTheme, HexColor } from "@opencode/ui/theme/types"

export const KORE_CUSTOM_THEME_ID = "kore-custom"
export const KORE_CUSTOM_THEME_NAME = "Kore · Personalizado"

export type KoreCustomScheme = "dark" | "light"

export interface KoreCustomTheme {
  enabled: boolean
  scheme: KoreCustomScheme
  bg: string
  panel: string
  accent: string
  text: string
  line: string
  font: string
  radius: number
  size: number
  glow: boolean
}

export const DEFAULT_KORE_CUSTOM_THEME: KoreCustomTheme = {
  enabled: false,
  scheme: "dark",
  bg: "#0b0f16",
  panel: "#121926",
  accent: "#8fc9ef",
  text: "#e9eeee",
  line: "#26313f",
  font: "",
  radius: 6,
  size: 14,
  glow: true,
}

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i

export function isHexColor(value: string): value is HexColor {
  return HEX.test(value.trim())
}

function toRgb(hex: string): [number, number, number] {
  const value = hex.trim().replace("#", "")
  const full = value.length === 3 ? value.split("").map((c) => c + c).join("") : value
  const n = Number.parseInt(full.slice(0, 6), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function toHex(rgb: [number, number, number]): HexColor {
  return `#${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}` as HexColor
}

/** Linear mix: t=0 returns a, t=1 returns b. */
export function mixHex(a: string, b: string, t: number): HexColor {
  const [ar, ag, ab] = toRgb(a)
  const [br, bg, bb] = toRgb(b)
  return toHex([ar + (br - ar) * t, ag + (bg - ag) * t, ab + (bb - ab) * t])
}

function lighten(hex: string, t: number): HexColor {
  return mixHex(hex, "#ffffff", t)
}

function darken(hex: string, t: number): HexColor {
  return mixHex(hex, "#000000", t)
}

function palette(theme: KoreCustomTheme, dark: boolean) {
  const bg = dark ? theme.bg : lighten(theme.bg, 0.9)
  const panel = dark ? theme.panel : lighten(theme.panel, 0.82)
  const text = dark ? theme.text : darken(theme.text, 0.55)
  const line = dark ? theme.line : lighten(theme.line, 0.55)
  return {
    palette: {
      neutral: bg as HexColor,
      ink: text as HexColor,
      primary: theme.accent as HexColor,
      accent: theme.accent as HexColor,
      info: theme.accent as HexColor,
      interactive: theme.accent as HexColor,
      success: (dark ? "#79d7ad" : "#27764f") as HexColor,
      warning: (dark ? "#e9ca83" : "#876117") as HexColor,
      error: (dark ? "#f29a9e" : "#b33e4a") as HexColor,
      diffAdd: (dark ? "#79d7ad" : "#27764f") as HexColor,
      diffDelete: (dark ? "#f29a9e" : "#b33e4a") as HexColor,
    },
    v2Overrides: {
      "v2-background-bg-base": bg,
      "v2-background-bg-deep": dark ? darken(bg, 0.25) : darken(bg, 0.03),
      "v2-background-bg-layer-01": panel,
      "v2-background-bg-layer-02": dark ? lighten(panel, 0.06) : lighten(panel, 0.04),
      "v2-background-bg-accent": theme.accent,
      "v2-text-text-accent": theme.accent,
      "v2-border-border-base": line,
      "v2-border-border-muted": dark ? lighten(line, 0.12) : lighten(line, 0.3),
    },
  }
}

/** Builds the `DesktopTheme` the theme registry can select under `KORE_CUSTOM_THEME_ID`. */
export function buildCustomDesktopTheme(theme: KoreCustomTheme): DesktopTheme {
  const light = palette(theme, false)
  const dark = palette(theme, true)
  return {
    id: KORE_CUSTOM_THEME_ID,
    name: KORE_CUSTOM_THEME_NAME,
    light: { palette: light.palette, v2Overrides: light.v2Overrides },
    dark: { palette: dark.palette, v2Overrides: dark.v2Overrides },
  }
}

const RADIUS_BASE = { xs: 2, sm: 4, md: 6, lg: 8, xl: 10 } as const
const SIZE_BASE = { small: 13, base: 14, large: 16, "x-large": 20 } as const

/** Applies the non-colour knobs the design system exposes as root variables. Returns a cleanup. */
export function applyCustomThemeVars(theme: KoreCustomTheme): () => void {
  if (typeof document === "undefined") return () => {}
  const root = document.documentElement
  const radiusFactor = Math.max(0, theme.radius) / RADIUS_BASE.md
  const sizeFactor = Math.max(8, theme.size) / SIZE_BASE.base

  const vars: Record<string, string> = {}
  for (const [key, value] of Object.entries(RADIUS_BASE)) {
    vars[`--radius-${key}`] = `${(value * radiusFactor).toFixed(2)}px`
  }
  for (const [key, value] of Object.entries(SIZE_BASE)) {
    vars[`--font-size-${key}`] = `${Math.round(value * sizeFactor)}px`
  }
  const font = theme.font.trim()
  if (font) vars["--font-family-sans"] = font

  for (const [key, value] of Object.entries(vars)) root.style.setProperty(key, value)
  if (theme.glow) root.dataset.koreGlow = "true"
  else delete root.dataset.koreGlow

  return () => {
    for (const key of Object.keys(vars)) root.style.removeProperty(key)
    delete root.dataset.koreGlow
  }
}
