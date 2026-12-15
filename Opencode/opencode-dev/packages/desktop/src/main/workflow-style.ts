function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map(i => {
    const x = parseInt(hex.slice(i, i + 2), 16) / 255
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
  })
  return r * 0.2126 + g * 0.7152 + b * 0.0722
}

// n8n 3.6 has both legacy and current design tokens. Keep status colors and node icons intact.
export function workflowStyle([base, deep, surface, card, text, muted, line, accent]: string[]) {
  const dark = luminance(base) < luminance(text)
  // Legacy and v2 tokens may briefly resolve to opposite themes during a palette change.
  if (Math.abs(luminance(deep) - luminance(text)) < Math.abs(luminance(base) - luminance(text)) * 0.5) deep = base
  const ink = luminance(accent) > 0.179 ? "#000000" : "#ffffff"
  const mix = (a: string, b: string, amount: number) => "color-mix(in srgb," + a + " " + amount + "%," + b + ")"
  const hover = mix(accent, surface, 10)
  const active = mix(accent, surface, 18)
  const edge = mix(accent, line, 32)
  const declarations: string[] = []
  const set = (value: string, names: string) => {
    for (const name of names.split(" ")) declarations.push("--" + name + ":" + value + " !important;")
  }
  set('"Segoe UI Variable Text","Segoe UI",system-ui,sans-serif', "font-family")
  set("6px", "radius--sm")
  set("8px", "radius radius--md")
  set("12px", "radius--lg")
  set(deep, "canvas--color--background color--background--light-2")
  set(base, "background--subtle color--background--light-1")
  set(surface, "background--surface menu--color--background color--background--light-3 dialog--color--background")
  set(card, "node--color--background color--background color--foreground--tint-2")
  set(hover, "background--hover menu--color--background--hover color--foreground--tint-1")
  set(active, "background--active background--focus menu--color--background--active canvas--color--selected color--primary--tint-3")
  set(mix(accent, "transparent", 15), "canvas--color--selected-transparent")
  set(mix(accent, deep, 31), "canvas--dot--color")
  set(mix(surface, "transparent", 90), "canvas--label--color--background")
  set(line, "border-color border-color--subtle color--foreground border-color--light")
  set(edge, "border-color--strong color--foreground--shade-1")
  set(muted, "border-color--stronger icon-color color--foreground--shade-2 text-color--subtler color--text--tint-1")
  set(text, "text-color color--text--shade-1 canvas--label--color")
  set(mix(text, muted, 70), "text-color--subtle color--text")
  set(accent, "background--brand color--primary focus--border-color switch--color--background--active node--border-color--running button--color--background--primary button--border-color--primary")
  set(mix(accent, ink, 92), "background--brand--hover background--brand--focus color--primary--shade-1")
  set(mix(accent, ink, 85), "background--brand--active")
  set(mix(accent, surface, 65), "color--primary--tint-1")
  set(mix(accent, surface, 35), "color--primary--tint-2")
  set(ink, "text-color--inverse button--color--text--primary")
  set(accent, "background--inverse")
  return `
    :root, html body {
      ${declarations.join("\n")}
      color-scheme: ${dark ? "dark" : "light"} !important;
      scrollbar-color: ${edge} transparent !important;
    }
    html body {
      font-family: var(--font-family) !important;
      background-color: ${base} !important;
      color: ${text} !important;
    }
    [data-test-id="canvas"] {
      background-color: ${deep} !important;
      background-image: radial-gradient(ellipse at 48% 38%, ${mix(accent, "transparent", 7)}, transparent 72%) !important;
    }
    [data-test-id="canvas-add-first-step-button"] {
      background: ${hover} !important;
      border-color: ${edge} !important;
      border-radius: 20px !important;
      box-shadow: 0 6px 24px ${mix(deep, "transparent", 22)} !important;
      transition: background-color 150ms, border-color 150ms !important;
    }
    [data-test-id="canvas-add-first-step-button"] svg { color: ${accent} !important; }
    [data-test-id="canvas-add-first-step-button"]:hover {
      background: ${active} !important;
      border-color: ${accent} !important;
    }
    [data-test-id="canvas-controls"] button, [data-test-id="canvas-plus-button"] {
      border-radius: 9px !important;
      border-color: ${line} !important;
    }
    [data-test-id="canvas-controls"] button:hover, [data-test-id="canvas-plus-button"]:hover {
      background-color: ${hover} !important;
    }
    button:is([class*="_brand_"], [data-test-id="add-resource-workflow"]):not([aria-disabled="true"]) {
      --button--color: ${ink} !important;
    }
    button[data-test-id^="radio-button-"][data-state="checked"]:not([data-disabled]) {
      background-color: ${active} !important;
      box-shadow: inset 0 0 0 1px ${edge} !important;
      color: ${text} !important;
    }
    :is([data-test-id="canvas-default-node"], [data-test-id="canvas-trigger-node"], [data-test-id="canvas-configurable-node"]):hover {
      outline: 2px solid ${mix(accent, "transparent", 40)};
      outline-offset: 3px;
    }
    ::selection { background: ${accent}; color: ${ink}; }
  `
}
