import { Component, createMemo, createSignal, For, Show } from "solid-js"
import { Button } from "@opencode/ui/button"
import { Select } from "@opencode/ui/select"
import { Switch } from "@opencode/ui/switch"
import { TextInput } from "@opencode/ui/text-input"
import { useTheme } from "@opencode/ui/theme/context"
import { useLanguage } from "@/runtime/i18n/language"
import { ExternalLink } from "@/runtime/platform/external-link"
import { SettingsList } from "@/settings/list"
import { SettingsRow } from "@/settings/row"
import { createAppearanceSettingsController, type AppearanceSettingsController } from "@/settings/general/controllers"
import {
  updateKoreCustomTheme,
  updateKoreVisual,
  useKoreVisual,
  type KoreAsciiGlyphs,
  type KoreAsciiScale,
  type KoreMascotId,
  type KoreMascotPosition,
  type KoreWallpaperFit,
} from "@/kore/api"
import { ASCII_THEMES } from "@/kore/ascii-themes"
import { DEFAULT_KORE_CUSTOM_THEME, isHexColor, KORE_CUSTOM_THEME_ID, type KoreCustomTheme } from "@/kore/custom-theme"
import { KORE_PETS } from "@/kore/mascots"
import { ThemePicker } from "./theme-picker"
import "@/settings/settings.css"
import "@/kore/settings-visual.css"

const glyphOptions: Array<{ value: KoreAsciiGlyphs; label: string }> = [
  { value: "ascii", label: "ASCII ( .:-=+*#)" },
  { value: "braille", label: "Braille (⠁⠃⠇⣿)" },
  { value: "blocks", label: "Blocos (░▒▓█)" },
  { value: "katakana", label: "Katakana (｡･ｰﾅﾓﾐ)" },
]

const scaleOptions: Array<{ value: KoreAsciiScale; label: string }> = [
  { value: "fine", label: "Fina (11px)" },
  { value: "normal", label: "Normal (14px)" },
  { value: "chunky", label: "Grossa (18px)" },
]

const mascotOptions: Array<{ value: KoreMascotId; label: string }> = [
  { value: "none", label: "Nenhum" },
  ...KORE_PETS.map((pet) => ({ value: pet.id as KoreMascotId, label: pet.label })),
  { value: "gengar", label: "Gengar (SVG)" },
  { value: "haunter", label: "Haunter (SVG)" },
  { value: "mewtwo", label: "Mewtwo (SVG)" },
]

const mascotPositionOptions: Array<{ value: KoreMascotPosition; label: string }> = [
  { value: "bottom-right", label: "Inferior direito" },
  { value: "bottom-left", label: "Inferior esquerdo" },
  { value: "top-right", label: "Superior direito" },
  { value: "top-left", label: "Superior esquerdo" },
]

const wallpaperFitOptions: Array<{ value: KoreWallpaperFit; label: string }> = [
  { value: "cover", label: "Preencher (cover)" },
  { value: "contain", label: "Conter (contain)" },
  { value: "tile", label: "Ladrilhar (tile)" },
  { value: "stretch", label: "Esticar" },
]

const schemeOptions: ("system" | "light" | "dark")[] = ["system", "light", "dark"]

const reduceMotionOptions = [
  { value: "system" as const, label: "settings.appearance.row.reduceMotion.system" as const },
  { value: "on" as const, label: "settings.appearance.row.reduceMotion.on" as const },
  { value: "off" as const, label: "settings.appearance.row.reduceMotion.off" as const },
]

const fontSettings = {
  ui: {
    action: "settings-ui-font",
    title: "settings.general.row.uiFont.title",
    description: "settings.general.row.uiFont.description",
    font: "ui",
    input: "setUI",
  },
  code: {
    action: "settings-code-font",
    title: "settings.general.row.font.title",
    description: "settings.general.row.font.description",
    font: "code",
    input: "setCode",
  },
  terminal: {
    action: "settings-terminal-font",
    title: "settings.general.row.terminalFont.title",
    description: "settings.general.row.terminalFont.description",
    font: "terminal",
    input: "setTerminal",
  },
} as const

const FontSetting: Component<{
  kind: "ui" | "code" | "terminal"
  fonts: AppearanceSettingsController["fonts"]
}> = (props) => {
  const language = useLanguage()
  const config = () => fontSettings[props.kind]

  return (
    <SettingsRow title={language.t(config().title)} description={language.t(config().description)}>
      <div class="w-full sm:w-[220px]">
        <TextInput
          data-action={config().action}
          type="text"
          appearance="base"
          value={props.fonts[config().font]().value}
          onInput={(event) => props.fonts[config().input](event.currentTarget.value)}
          placeholder={props.fonts[config().font]().placeholder}
          spellcheck={false}
          autocorrect="off"
          autocomplete="off"
          autocapitalize="off"
          aria-label={language.t(config().title)}
          style={{ "font-family": props.fonts[config().font]().family }}
        />
      </div>
    </SettingsRow>
  )
}

const ColorField: Component<{
  label: string
  value: string
  onChange: (value: string) => void
}> = (props) => {
  const safe = () => (isHexColor(props.value) ? props.value : "#000000")
  return (
    <label class="kore-color-field">
      <input
        type="color"
        value={safe()}
        onInput={(event) => {
          const next = event.currentTarget.value
          if (isHexColor(next)) props.onChange(next)
        }}
      />
      <span>{props.label}</span>
      <code>{safe()}</code>
    </label>
  )
}

const rangeStyle = { width: "150px", "accent-color": "var(--v2-icon-icon-accent)" }

export const SettingsAppearance: Component = () => {
  const language = useLanguage()
  const appearance = createAppearanceSettingsController()
  const theme = useTheme()
  const koreVisual = useKoreVisual()
  const [sceneQuery, setSceneQuery] = createSignal("")

  const scenes = createMemo(() => {
    const query = sceneQuery().trim().toLowerCase()
    if (!query) return ASCII_THEMES
    return ASCII_THEMES.filter((scene) => `${scene.name} ${scene.id}`.toLowerCase().includes(query))
  })

  const custom = () => koreVisual().customTheme

  const patchCustom = (patch: Partial<KoreCustomTheme>) => updateKoreCustomTheme(patch)

  const toggleCustomTheme = (enabled: boolean) => {
    patchCustom({ enabled })
    if (enabled) theme.setTheme(KORE_CUSTOM_THEME_ID)
    else if (theme.committedThemeId() === KORE_CUSTOM_THEME_ID) theme.setTheme("kore")
  }

  return (
    <>
      <div class="settings-tab-header">
        <div class="settings-tab-header-row">
          <div class="flex flex-col gap-1">
            <h2 class="settings-tab-title">{language.t("settings.general.section.appearance")}</h2>
            <span class="text-11-regular text-v2-text-text-muted">{language.t("settings.appearance.description")}</span>
          </div>
        </div>
      </div>

      <div class="settings-tab-body">
        <div class="settings-section">
          <SettingsList>
            <SettingsRow
              title={language.t("settings.general.row.colorScheme.title")}
              description={language.t("settings.general.row.colorScheme.description")}
            >
              <Select
                data-action="settings-color-scheme"
                options={schemeOptions}
                current={schemeOptions.find((option) => option === appearance.scheme.current())}
                placement="bottom-end"
                gutter={6}
                label={(option) => {
                  if (option === "system") return language.t("theme.scheme.system")

                  if (option === "light") return language.t("theme.scheme.light")

                  return language.t("theme.scheme.dark")
                }}
                onSelect={(option) => option && appearance.scheme.select(option)}
              />
            </SettingsRow>

            <SettingsRow
              title={language.t("settings.general.row.theme.title")}
              description={
                <>
                  {language.t("settings.general.row.theme.description")}{" "}
                  <ExternalLink class="settings-link" href="https://opencode.ai/docs/themes">
                    {language.t("common.learnMore")}
                  </ExternalLink>
                </>
              }
            >
              <ThemePicker theme={appearance.theme} />
            </SettingsRow>

            <FontSetting kind="ui" fonts={appearance.fonts} />
            <FontSetting kind="code" fonts={appearance.fonts} />
            <FontSetting kind="terminal" fonts={appearance.fonts} />

            <Show when={appearance.zoom.available()}>
              <SettingsRow
                title={language.t("settings.appearance.row.zoom.title")}
                description={language.t("settings.appearance.row.zoom.description")}
              >
                <Select
                  data-action="settings-zoom"
                  options={appearance.zoom.options}
                  current={appearance.zoom.current()}
                  placement="bottom-end"
                  gutter={6}
                  value={(level) => String(level)}
                  label={appearance.zoom.label}
                  onSelect={(level) => level && appearance.zoom.select(level)}
                />
              </SettingsRow>
            </Show>

            <SettingsRow
              title={language.t("settings.appearance.row.reduceMotion.title")}
              description={language.t("settings.appearance.row.reduceMotion.description")}
            >
              <Select
                data-action="settings-reduce-motion"
                options={reduceMotionOptions}
                current={reduceMotionOptions.find((option) => option.value === appearance.reduceMotion.current())}
                placement="bottom-end"
                gutter={6}
                value={(option) => option.value}
                label={(option) => language.t(option.label)}
                onSelect={(option) => option && appearance.reduceMotion.select(option.value)}
              />
            </SettingsRow>
          </SettingsList>
        </div>

        <div class="settings-section">
          <h3 class="settings-section-title">Cena ASCII (53 temas procedurais)</h3>
          <SettingsList>
            <SettingsRow
              title='Wordmark "kore" no fundo'
              description='Exibe a assinatura discreta "kore" no plano de fundo do aplicativo.'
            >
              <Switch checked={koreVisual().wordmark} onChange={(checked) => updateKoreVisual({ wordmark: checked })} />
            </SettingsRow>

            <div class="kore-scene-picker">
              <div class="kore-scene-search">
                <TextInput
                  type="text"
                  appearance="base"
                  value={sceneQuery()}
                  onInput={(event) => setSceneQuery(event.currentTarget.value)}
                  placeholder={`Buscar entre ${ASCII_THEMES.length} cenas (ex: Sakura, Matrix, Aurora)…`}
                />
              </div>
              <div class="kore-scene-grid">
                <button
                  type="button"
                  class="kore-scene-chip"
                  data-active={koreVisual().asciiScene === "none"}
                  onClick={() => updateKoreVisual({ asciiScene: "none" })}
                >
                  <span class="kore-scene-dots"><i style={{ background: "#444" }} /><i style={{ background: "#666" }} /><i style={{ background: "#888" }} /></span>
                  <span>Desligado</span>
                </button>
                <For each={scenes()}>
                  {(scene) => (
                    <button
                      type="button"
                      class="kore-scene-chip"
                      data-active={koreVisual().asciiScene === scene.id}
                      title={scene.name}
                      onClick={() => updateKoreVisual({ asciiScene: scene.id })}
                    >
                      <span class="kore-scene-dots">
                        <i style={{ background: scene.sky }} />
                        <i style={{ background: scene.beam }} />
                        <i style={{ background: scene.accent }} />
                      </span>
                      <span>{scene.name}</span>
                    </button>
                  )}
                </For>
              </div>
            </div>

            <Show when={koreVisual().asciiScene !== "none"}>
              <SettingsRow title="Glifos" description="Conjunto de caracteres que desenha a cena.">
                <Select
                  options={glyphOptions}
                  current={glyphOptions.find((option) => option.value === koreVisual().asciiGlyphs)}
                  value={(option) => option.value}
                  label={(option) => option.label}
                  placement="bottom-end"
                  gutter={6}
                  onSelect={(option) => option && updateKoreVisual({ asciiGlyphs: option.value })}
                />
              </SettingsRow>

              <SettingsRow title="Escala da grade" description="Tamanho de cada célula de caractere.">
                <Select
                  options={scaleOptions}
                  current={scaleOptions.find((option) => option.value === koreVisual().asciiScale)}
                  value={(option) => option.value}
                  label={(option) => option.label}
                  placement="bottom-end"
                  gutter={6}
                  onSelect={(option) => option && updateKoreVisual({ asciiScale: option.value })}
                />
              </SettingsRow>

              <SettingsRow
                title="Intensidade da cena"
                description={`Densidade e brilho dos glifos — ${Math.round(koreVisual().asciiIntensity)}%`}
              >
                <input
                  type="range"
                  style={rangeStyle}
                  min="20"
                  max="100"
                  step="1"
                  value={koreVisual().asciiIntensity}
                  onInput={(event) => updateKoreVisual({ asciiIntensity: Number(event.currentTarget.value) })}
                />
              </SettingsRow>

              <SettingsRow
                title="Opacidade da camada ASCII"
                description={`Quanto da cena atravessa o fundo — ${Math.round(koreVisual().asciiOpacity * 100)}%`}
              >
                <input
                  type="range"
                  style={rangeStyle}
                  min="0.05"
                  max="0.9"
                  step="0.05"
                  value={koreVisual().asciiOpacity}
                  onInput={(event) => updateKoreVisual({ asciiOpacity: Number(event.currentTarget.value) })}
                />
              </SettingsRow>

              <SettingsRow title="Velocidade da animação" description="Multiplicador do relógio da cena.">
                <input
                  type="range"
                  style={rangeStyle}
                  min="0.2"
                  max="3"
                  step="0.1"
                  value={koreVisual().asciiSpeed}
                  onInput={(event) => updateKoreVisual({ asciiSpeed: Number(event.currentTarget.value) })}
                />
              </SettingsRow>

              <SettingsRow title="Pausar animação" description="Congela a cena no quadro atual sem removê-la.">
                <Switch
                  checked={koreVisual().asciiPaused}
                  onChange={(checked) => updateKoreVisual({ asciiPaused: checked })}
                />
              </SettingsRow>
            </Show>
          </SettingsList>
        </div>

        <div class="settings-section">
          <h3 class="settings-section-title">Mascotes</h3>
          <SettingsList>
            <SettingsRow
              title="Mascote principal"
              description="Pet pixel-art (Clawd, gato, dragão, baleia, cowboy, óculos, mago, Bloub) ou fantasma SVG."
            >
              <Select
                options={mascotOptions}
                current={mascotOptions.find((option) => option.value === koreVisual().mascot)}
                value={(option) => option.value}
                label={(option) => option.label}
                placement="bottom-end"
                gutter={6}
                onSelect={(option) => option && updateKoreVisual({ mascot: option.value })}
              />
            </SettingsRow>

            <SettingsRow title="Mascote secundário" description="Forma uma dupla no mesmo canto da tela.">
              <Select
                options={mascotOptions}
                current={mascotOptions.find((option) => option.value === koreVisual().mascotSecondary)}
                value={(option) => option.value}
                label={(option) => option.label}
                placement="bottom-end"
                gutter={6}
                onSelect={(option) => option && updateKoreVisual({ mascotSecondary: option.value })}
              />
            </SettingsRow>

            <SettingsRow title="Posição na tela" description="Canto onde os mascotes ficam ancorados.">
              <Select
                options={mascotPositionOptions}
                current={mascotPositionOptions.find((option) => option.value === koreVisual().mascotPosition)}
                value={(option) => option.value}
                label={(option) => option.label}
                placement="bottom-end"
                gutter={6}
                onSelect={(option) => option && updateKoreVisual({ mascotPosition: option.value })}
              />
            </SettingsRow>

            <SettingsRow
              title="Tamanho do mascote"
              description={`Escala dos pixels — ${koreVisual().mascotScale.toFixed(1)}x`}
            >
              <input
                type="range"
                style={rangeStyle}
                min="0.6"
                max="2.4"
                step="0.1"
                value={koreVisual().mascotScale}
                onInput={(event) => updateKoreVisual({ mascotScale: Number(event.currentTarget.value) })}
              />
            </SettingsRow>

            <SettingsRow title="Aura de brilho" description="Adiciona o halo prismático embaixo do mascote.">
              <Switch
                checked={koreVisual().mascotGlow}
                onChange={(checked) => updateKoreVisual({ mascotGlow: checked })}
              />
            </SettingsRow>
          </SettingsList>
        </div>

        <div class="settings-section">
          <h3 class="settings-section-title">Wallpaper</h3>
          <SettingsList>
            <SettingsRow
              title="Imagem de fundo"
              description="Aplica uma imagem local como plano de fundo com controle de opacidade, blur e recorte."
            >
              <div class="flex flex-wrap items-center gap-2">
                <input
                  type="file"
                  accept="image/*"
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0]
                    if (!file) return
                    const reader = new FileReader()
                    reader.onload = () => {
                      if (typeof reader.result === "string") {
                        updateKoreVisual({ wallpaperDataUrl: reader.result })
                      }
                    }
                    reader.readAsDataURL(file)
                  }}
                />
                <Show when={koreVisual().wallpaperDataUrl}>
                  <Button size="small" variant="outline" onClick={() => updateKoreVisual({ wallpaperDataUrl: "" })}>
                    Remover
                  </Button>
                </Show>
              </div>
            </SettingsRow>

            <Show when={koreVisual().wallpaperDataUrl}>
              <SettingsRow title="Encaixe" description="Como a imagem preenche a janela.">
                <Select
                  options={wallpaperFitOptions}
                  current={wallpaperFitOptions.find((option) => option.value === koreVisual().wallpaperFit)}
                  value={(option) => option.value}
                  label={(option) => option.label}
                  placement="bottom-end"
                  gutter={6}
                  onSelect={(option) => option && updateKoreVisual({ wallpaperFit: option.value })}
                />
              </SettingsRow>

              <SettingsRow
                title="Opacidade e blur"
                description={`Opacidade ${Math.round(koreVisual().wallpaperOpacity * 100)}% · Blur ${koreVisual().wallpaperBlur}px`}
              >
                <div class="flex flex-wrap items-center gap-2">
                  <input
                    type="range"
                    style={{ width: "120px", "accent-color": "var(--v2-icon-icon-accent)" }}
                    min="0.08"
                    max="0.85"
                    step="0.05"
                    value={koreVisual().wallpaperOpacity}
                    onInput={(event) => updateKoreVisual({ wallpaperOpacity: Number(event.currentTarget.value) })}
                  />
                  <input
                    type="range"
                    style={{ width: "120px", "accent-color": "var(--v2-icon-icon-accent)" }}
                    min="0"
                    max="20"
                    step="1"
                    value={koreVisual().wallpaperBlur}
                    onInput={(event) => updateKoreVisual({ wallpaperBlur: Number(event.currentTarget.value) })}
                  />
                </div>
              </SettingsRow>

              <SettingsRow
                title="Escurecimento"
                description={`Sobreposição preta sobre a imagem — ${Math.round(koreVisual().wallpaperDim * 100)}%`}
              >
                <input
                  type="range"
                  style={rangeStyle}
                  min="0"
                  max="0.9"
                  step="0.05"
                  value={koreVisual().wallpaperDim}
                  onInput={(event) => updateKoreVisual({ wallpaperDim: Number(event.currentTarget.value) })}
                />
              </SettingsRow>
            </Show>
          </SettingsList>
        </div>

        <div class="settings-section">
          <h3 class="settings-section-title">Tema personalizado</h3>
          <SettingsList>
            <SettingsRow
              title="Ativar tema personalizado"
              description="Cria o tema Kore · Personalizado a partir das cores abaixo e o seleciona no seletor de temas."
            >
              <Switch checked={custom().enabled} onChange={toggleCustomTheme} />
            </SettingsRow>

            <Show when={custom().enabled}>
              <SettingsRow
                title="Esquema base"
                description="Variante em que as cores são aplicadas exatamente como escolhidas."
              >
                <Select
                  options={[
                    { value: "dark" as const, label: "Escuro" },
                    { value: "light" as const, label: "Claro" },
                  ]}
                  current={custom().scheme === "dark" ? { value: "dark" as const, label: "Escuro" } : { value: "light" as const, label: "Claro" }}
                  value={(option) => option.value}
                  label={(option) => option.label}
                  placement="bottom-end"
                  gutter={6}
                  onSelect={(option) => option && patchCustom({ scheme: option.value })}
                />
              </SettingsRow>

              <SettingsRow title="Cores" description="Fundo, painel, destaque, texto e linhas/bordas.">
                <div class="kore-color-grid">
                  <ColorField label="Fundo" value={custom().bg} onChange={(value) => patchCustom({ bg: value })} />
                  <ColorField label="Painel" value={custom().panel} onChange={(value) => patchCustom({ panel: value })} />
                  <ColorField label="Destaque" value={custom().accent} onChange={(value) => patchCustom({ accent: value })} />
                  <ColorField label="Texto" value={custom().text} onChange={(value) => patchCustom({ text: value })} />
                  <ColorField label="Linha" value={custom().line} onChange={(value) => patchCustom({ line: value })} />
                </div>
              </SettingsRow>

              <SettingsRow
                title="Fonte da interface"
                description="Família CSS aplicada em --font-family-sans. Vazio mantém a fonte padrão."
              >
                <div class="w-full sm:w-[240px]">
                  <TextInput
                    type="text"
                    appearance="base"
                    value={custom().font}
                    onInput={(event) => patchCustom({ font: event.currentTarget.value })}
                    placeholder="Inter, JetBrains Mono…"
                    spellcheck={false}
                    autocomplete="off"
                  />
                </div>
              </SettingsRow>

              <SettingsRow title="Raio dos cantos" description={`Arredondamento base — ${custom().radius}px`}>
                <input
                  type="range"
                  style={rangeStyle}
                  min="0"
                  max="16"
                  step="1"
                  value={custom().radius}
                  onInput={(event) => patchCustom({ radius: Number(event.currentTarget.value) })}
                />
              </SettingsRow>

              <SettingsRow title="Tamanho do texto" description={`Tamanho base — ${custom().size}px`}>
                <input
                  type="range"
                  style={rangeStyle}
                  min="11"
                  max="19"
                  step="1"
                  value={custom().size}
                  onInput={(event) => patchCustom({ size: Number(event.currentTarget.value) })}
                />
              </SettingsRow>

              <SettingsRow title="Glow nas superfícies" description="Halo na cor de destaque em painéis e composer.">
                <Switch checked={custom().glow} onChange={(checked) => patchCustom({ glow: checked })} />
              </SettingsRow>

              <SettingsRow title="Restaurar padrão" description="Volta às cores e medidas iniciais do tema personalizado.">
                <Button
                  size="small"
                  variant="outline"
                  onClick={() => patchCustom({ ...DEFAULT_KORE_CUSTOM_THEME, enabled: true })}
                >
                  Restaurar
                </Button>
              </SettingsRow>
            </Show>
          </SettingsList>
        </div>
      </div>
    </>
  )
}
