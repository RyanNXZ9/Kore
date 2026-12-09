// Hand-written declarations for the ported character-field renderer (`ascii-engine.js`).
export interface AsciiScenePalette {
  id: string
  light?: boolean
  sky: string
  floor: string
  beam: string
  glyph: string
}

export interface AsciiSceneCalm {
  /** Left edge of the quiet conversation column, in CSS px. */
  l: number
  /** Right edge of the quiet conversation column, in CSS px. */
  r: number
  /** Top of the quiet column (titlebar height), in CSS px. */
  t?: number
}

export interface AsciiSceneFx {
  glyphs?: "ascii" | "braille" | "blocks" | "katakana"
  scale?: "fine" | "normal" | "chunky"
  /** Computed CSS font family from --v2-font-family-code. */
  fontFamily?: string
  /** 0..1 — brightens the field while agents run. */
  energy?: number
  /** 0..1 — ripple spreading out from the composer when an agent finishes. */
  pulse?: number
}

export declare function drawAsciiScene(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  theme: AsciiScenePalette,
  seconds: number,
  strength?: number,
  calm?: AsciiSceneCalm,
  fx?: AsciiSceneFx,
): void
