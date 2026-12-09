// Applies the active ASCII scene's full colour palette to the app's root design tokens
// so the titlebar, composer, cards, borders, text, and accents match the live scene (as in OpenNexus).
import type { KoreAsciiTheme } from "./ascii-themes"
import { mixHex } from "./custom-theme"

export function applyAsciiPaletteVars(palette: KoreAsciiTheme): () => void {
  if (typeof document === "undefined") return () => {}
  const root = document.documentElement
  const style = root.style
  const light = Boolean(palette.light)

  const deep = mixHex(palette.chrome || palette.floor, light ? "#dce3ec" : "#000000", 0.18)
  const hover = mixHex(palette.card, palette.accent, 0.16)
  const strongBorder = mixHex(palette.border, palette.accent, 0.42)
  const faint = mixHex(palette.muted, palette.sky, 0.35)

  const vars: Record<string, string> = {
    "--background-base": palette.sky,
    "--background-stronger": palette.sky,
    "--v2-background-bg-base": palette.sky,
    "--background-strong": deep,
    "--v2-background-bg-deep": deep,
    "--surface-inset-base": deep,
    "--surface-inset-strong": deep,
    "--background-weak": palette.panel,
    "--surface-base": palette.panel,
    "--surface-raised-base": palette.panel,
    "--input-base": palette.panel,
    "--v2-background-bg-layer-01": palette.panel,
    "--surface-raised-strong": palette.card,
    "--surface-float-base": palette.card,
    "--input-hover": palette.card,
    "--input-focus": palette.card,
    "--v2-background-bg-layer-02": palette.card,
    "--v2-background-bg-code-path": palette.card,
    "--v2-background-bg-button-neutral": palette.card,
    "--v2-background-bg-layer-03": hover,
    "--button-ghost-hover": hover,
    "--surface-base-hover": hover,
    "--v2-background-bg-layer-04": palette.border,
    "--text-base": palette.fg,
    "--text-strong": palette.fg,
    "--text-stronger": palette.fg,
    "--icon-base": palette.fg,
    "--icon-strong-base": palette.fg,
    "--v2-text-text-base": palette.fg,
    "--v2-icon-icon-base": palette.fg,
    "--text-weak": palette.muted,
    "--icon-weak-base": palette.muted,
    "--v2-text-text-muted": palette.muted,
    "--v2-icon-icon-muted": palette.muted,
    "--text-weaker": faint,
    "--v2-text-text-faint": faint,
    "--v2-icon-icon-faint": faint,
    "--border-base": palette.border,
    "--border-weak-base": palette.border,
    "--v2-border-border-base": palette.border,
    "--v2-border-border-muted": palette.border,
    "--border-strong-base": strongBorder,
    "--v2-border-border-strong": strongBorder,
    "--border-focus": palette.accent,
    "--border-selected": palette.accent,
    "--v2-border-border-focus": palette.accent,
    "--v2-background-bg-accent": palette.accent,
    "--v2-text-text-accent": palette.accent,
    "--v2-text-text-accent-hover": palette.accent,
    "--v2-icon-icon-accent": palette.accent,
    "--v2-icon-icon-accent-hover": palette.accent,
    "--v2-text-text-code-accent": palette.accent,
  }

  const prevScheme = root.dataset.colorScheme
  const prevEntries: Array<[string, string]> = []
  for (const [k, v] of Object.entries(vars)) {
    prevEntries.push([k, style.getPropertyValue(k)])
    style.setProperty(k, v)
  }
  root.dataset.colorScheme = light ? "light" : "dark"

  return () => {
    for (const [k, prev] of prevEntries) {
      if (prev) style.setProperty(k, prev)
      else style.removeProperty(k)
    }
    if (prevScheme) root.dataset.colorScheme = prevScheme
  }
}
