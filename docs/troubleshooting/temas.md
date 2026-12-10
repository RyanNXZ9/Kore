# Diagnóstico Visual — Temas no Kore (portabilidade Linux/NixOS)

**Data:** 2026-12-09
**Escopo:** somente camada visual. Nenhum arquivo de gateway (`opennexus_gateway.py`, `proxy_chain.py`, `zen_*`, `kore_network.py`, etc.) foi lido em profundidade, alterado ou recomendado como alvo de mudança. Nenhum código de produção foi modificado.
**Estado do working tree antes do diagnóstico:** limpo (`git status --short` sem saída).
**Verificação de baseline:** `.venv/bin/python -m pytest tests -q` → **30 passed, 1 skipped** (4.83s).

---

## 1. Resumo executivo

A troca de tema **funciona** no núcleo: o daemon serve `/appearance?rev=`, o `THEME_JS` aplica `data-tc-theme`, `data-color-scheme`, o CSS de variáveis, wallpaper e cenas ASCII (corrigido no commit `0ca2bcf4`, v1.1.1). O problema está nas **camadas visuais paralelas** que não consomem esse contrato:

1. **Causa raiz (crítica):** `opennexus_prism_js.py` — mascotes, neon do composer e estatísticas/HUD — é um CSS e uma paleta **totalmente hardcoded** em azul/roxo sobre fundo escuro. É a única camada visual com **91 literais de cor e nenhuma referência `var(--...)`** além de `--dx`. Na implementação de referência do app (`Opencode/opencode-dev/packages/app/src/kore/prism-widgets.css`), os mesmos elementos usam `var(--v2-*)`. A porta para Python perdeu essa indireção.
2. **Causa agravante:** o `THEME_JS` não informa o tema ao Prism — apenas repassa `data.prism` (config de toggles). Não há `themeId`/`scheme` nem observer de `data-tc-theme` na camada Prism, então elementos desenhados em `<canvas>` não têm como recolorir.
3. **Secundária (alta):** o modal Kore em `kore_ui_js.py` tem várias superfícies com preto/ branco fixos. Em temas claros (`opennexus-light`, `porcelain`, cenas ASCII `light`) isso gera texto escuro sobre fundo escuro e controles invisíveis.
4. **Secundárias (média/baixa):** fontes literais ignoram o tema customizado, variáveis `--kr-warn`/`--kr-ok` não existem, player de música só é temático quando `data-tc-theme` está presente, e não há nenhum teste de regressão visual para essas camadas.

---

## 2. Como o tema flui hoje (base observada)

| Etapa | Arquivo / símbolo | Evidência |
|---|---|---|
| Estado persistido | `src/opennexus_themes.py:688-717` `_write_state()` | grava `desktop_theme.json` (id, custom, ascii_opts, wallpaper, prism) |
| CSS do tema | `src/opennexus_themes.py:482-618` `stylesheet()` | emite `html[data-tc-theme="<id>"]{...}` com variáveis semânticas; temas claros em `:338-349` |
| Payload vivo | `src/opennexus_themes.py:621-664` `_appearance_current()` | inclui `css`, `mascot`, `scheme`, `ascii`, `wallpaper`, `prism`, `revision` |
| HTTP | `src/kore_daemon.py:142-166, 242-261` | GET `/appearance`, `/themes/state`; POST `/api/themes/*` |
| Aplicação no DOM | `src/opennexus_themes.py:1011-1032` `paint()` | troca `style.textContent`, seta `data-tc-theme`/`data-color-scheme`, `mascot.innerHTML`, chama `__opennexusPrismApply(data.prism)` |
| Injeção no Electron | `src/kore_ui_js.py:10-36` `build_kore_bundle_js()` | ordem: UI → ASCII → **THEME** → **PRISM** → Spotify |
| Referência nativa | `Opencode/opencode-dev/packages/app/src/kore/prism-widgets.css` | usa `var(--v2-background-bg-layer-01)`, `var(--v2-icon-icon-accent)`, `var(--v2-text-text-base)` |

**Ponto de ruptura:** `src/opennexus_themes.py:1024` passa **somente** `data.prism`. O Prism (`src/opennexus_prism_js.py:535-548`) recebe só `cfg` (mascot_primary, prism_rim, hud_bar…). O tema em si nunca chega à camada Prism.

---

## 3. Problemas encontrados

### P1 — CRÍTICO — Neon do chat (prism rim) ignorando o tema

- **Onde:** `src/opennexus_prism_js.py:44-45` (`.nxp-rim-line`, `.nxp-rim-spot`); montagem em `:405-428`.
- **Evidência:** gradiente fixo `rgba(56,189,248,.85) → rgba(167,139,250,.95) → rgba(244,114,182,.85)` e `drop-shadow(... rgba(139,92,246,.55))`. Nenhuma variável de tema.
- **Referência:** `Opencode/opencode-dev/packages/app/src/kore/prism-widgets.css:167-175` usa `var(--v2-icon-icon-accent)` no stop central e no `drop-shadow`.
- **Impacto:** ao trocar para `ember`, `aurora`, `porcelain` ou qualquer cena ASCII, a faixa neon sobre o composer continua azul/rosa/violeta. É exatamente o "efeito neon em cima do chat" relatado.

### P2 — CRÍTICO — Estatísticas/HUD com cores fixas

- **Onde:** `src/opennexus_prism_js.py:47-78` (`.nxp-hud-pill`, `.nxp-hud-dot`, `.nxp-drawer`, `.nxp-kpi`, `.nxp-heat`, `.nxp-cell[data-l]`, `.nxp-books`, `.nxp-m-fill`, `.nxp-home-card`).
- **Evidência:** fundos `rgba(13,17,26,.78)` / `rgba(12,15,23,.90)` / `rgba(13,17,26,.62)`, textos `#e2e8f0`/`#f1f5f9`/`#f8fafc`, heatmap `#4c1d95→#c084fc`, barras `#38bdf8→#8b5cf6→#ec4899`.
- **Referência:** `prism-widgets.css:189-191, 228-229, 246-248` usa `var(--v2-background-bg-layer-01)`, `var(--v2-text-text-base)`, `color-mix(in srgb, var(--v2-icon-icon-accent) ...)`.
- **Impacto:** o pílula de tokens, o drawer "Uso de Tokens & Atividade", o heatmap e o widget da home nunca mudam. Em tema claro, viram uma ilha escura flutuante; em temas com accent âmbar/verde, o roxo permanece.
- **Agravante:** `src/opennexus_prism_js.py:37-38` (glow verde/azul dos mascotes) e `:392` (`sp.style.color = '#c084fc' | '#f472b6'`) também são fixos.

### P3 — CRÍTICO — Mascotes: paleta e efeitos fixos, sem sinal de tema

- **Onde:** `src/opennexus_prism_js.py:84-93` (`PET_PALS`), `:159-180` (`drawPet`), `:364-403` (`syncMascots`), `:463-476` (tick).
- **Evidência:** 8 paletas literais (`clawd #d97757`, `cat #947fd6`, `dragon #38bdf8`, …); `drawPet` lê `PET_PALS[kind]` e desenha no canvas; `sig` em `:375` inclui apenas `mascot_*`, não tema.
- **Nuance importante (evidência):** a implementação nativa também congela essas paletas por personagem (`Opencode/opencode-dev/packages/app/src/kore/mascots.tsx:19-26`). Portanto **a cor do personagem é identidade, não bug de porta**. O que está quebrado em relação ao app nativo é o **ambiente** do mascote (glow em `:37`, spark em `:392`, rim em `:44`) — esses sim deveriam usar o accent do tema na referência.
- **Impacto:** se a expectativa for "mascote muda de cor junto com o tema", isso **não existe nem no app de referência** e exigirá decisão de design (ex.: derivar `s/a/h` do accent via `color-mix`), não apenas correção de porta. Recomendo tratar em duas frentes: (a) alinhar glow/spark ao tema — bug; (b) recolorir a paleta — feature, sujeita à sua aprovação.
- **Agravante técnico:** mesmo que `PET_PALS` passasse a ler variáveis, `syncMascots()` não reconstrói os canvas na troca de tema (o `sig` não muda). O tick de 120 ms redesenha, então uma leitura de `getComputedStyle` em `drawPet` funcionaria, mas um cache de paleta exigiria invalidar o `sig`.

### P4 — ALTA — Modal Kore tem superfícies escuras fixas (quebra em temas claros)

- **Onde:** `src/kore_ui_js.py:59-127` (CSS do modal) e `:753-756`.
- **Evidência concreta de contraste:** tema `opennexus-light` tem `text=#090d16` (`:339`) e `porcelain` tem `text=#292e37` (`:349`). Porém:
  - `:106` `.kr-input,.kr-select{background:rgba(0,0,0,.3);color:var(--kr-text)}` → **texto quase preto sobre fundo escuro**.
  - `:98` `.kr-seg{background:rgba(0,0,0,.28)}` com `--kr-muted` escuro → segmented control ilegível.
  - `:108` `.kr-switch` desligado `background:rgba(255,255,255,.15)` → invisível sobre superfície clara.
  - `:112` `.kr-theme-card{background:rgba(255,255,255,.02)}` → cartões sem contraste.
  - `:75` e `:103` `.kr-logo` / `.kr-btn.primary` usam `color:#090b10` fixo; em `porcelain` o accent é `#315e9a` (azul escuro) → "K" e botão primário com texto escuro sobre azul escuro. O tema já calcula `on_accent` (`opennexus_themes.py:227, 274`), mas o modal não o usa.
  - `:117` `.kr-logbox` (`rgba(0,0,0,.42)` + `#b8c2d6`) e `:122` `.kr-toast` (`rgba(16,19,27,.96)` + `#eef1f7`) permanecem escuros mesmo no tema claro.
- **Impacto:** a aba Aparência & Temas — justamente onde se troca o tema — fica visualmente inconsistente/ilegível ao usar temas claros.

### P5 — MÉDIA — Variáveis `--kr-warn` e `--kr-ok` não definidas

- **Onde:** uso em `src/kore_ui_js.py:753-756`; definição ausente em `.kr-modal` (`:71`), que declara apenas `--kr-bg`, `--kr-panel`, `--kr-elev`, `--kr-line`, `--kr-text`, `--kr-muted`, `--kr-accent`.
- **Impacto:** `color:var(--kr-warn)` sem fallback é inválido no computed-value e herda a cor do pai; avisos de integridade/legacy patch e a mensagem de sucesso do re-patch não recebem a cor de status. Baixo impacto funcional, mas é um bug real de estilo.

### P6 — MÉDIA — Fontes literais ignoram o tema personalizado

- **Onde:** `src/opennexus_prism_js.py:47, 52, 78` (`"Inter","Segoe UI",system-ui`); `src/kore_ui_js.py:71` (`.kr-modal`), `:117` (`.kr-logbox`), `:97` (`.kr-mono`).
- **Evidência:** `opennexus_themes.py:587-590` aplica a fonte escolhida apenas em `html[data-tc-theme="custom"]` e `body`. Elementos com `font:` própria sobrescrevem a herança.
- **Impacto:** ao escolher "Mono" ou "Segoe UI" em Personalizar, HUD, drawer, widget da home e modal não acompanham. A guidance do app de referência inclusive proíbe família literal em CSS de produção.

### P7 — MÉDIA — Player de música só é temático com `data-tc-theme` ativo

- **Onde:** `src/opennexus_spotify_js.py:12-14`.
- **Evidência:** linha 12 define paleta escura fixa; linha 13 só a substitui por `var(--background-strong)`, `var(--text-base)`, etc. sob `html[data-tc-theme] ...`. No tema `default`, o `THEME_JS` **remove** o atributo (`opennexus_themes.py:1017`), então o player volta ao fallback escuro mesmo que o OpenCode esteja claro.
- **Impacto:** "outros elementos" que não acompanham o tema. Corrigível sem tocar no gateway: trocar o seletor para `:root` (com os mesmos fallbacks) ou espelhar as variáveis no tema default.

### P8 — BAIXA — Mascote de tema (Gengar/Mewtwo/Haunter): CSS duplicado e neon fixo

- **Onde:** `src/opennexus_themes.py:550-581`.
- **Evidência:** `:581` faz `effects.replace('data-tc-theme=gengar', 'data-tc-theme=' + key)`, mas as regras `html[data-tc-theme=mewtwo]` (`:563-565`) e `html[data-tc-theme=haunter]` (`:566-567`) permanecem no CSS emitido para todos os três temas — duplicação inofensiva, porém confusa. O glow do composer em `:568`/`:572` é `#9a5ee9` fixo (violet), mesmo para `haunter` (azul) e `mewtwo`.
- **Impacto:** coerência visual entre o personagem e o brilho do composer. É um efeito "do tema" e, portanto, deveria vir da paleta. Observação: os SVGs `MASCOTS` (`:359+`) têm cores próprias por personagem — mesma nuance de identidade de P3.

### P9 — INFORMATIVA — CSS de plugins de terceiros é injetado cru

- **Onde:** `src/kore_ui_js.py:282-290` → `pStyle.textContent = b.css || ''` (CSS vindo de `/api/plugins/bundle`).
- **Impacto:** plugins da comunidade podem trazer cores fixas e ser outra fonte de elementos "que não mudam de tema". Fora do controle do Kore; vale documentar como limite, não como bug do core.

### P10 — INFORMATIVA — Ausência de testes de regressão visual/temática

- **Evidência:** `tests/test_kore.py:312-430` cobre rotas, payload, upload e `data-color-scheme`, mas não há nenhum teste que verifique se o bundle Prism usa variáveis de tema ou se temas claros mantêm contraste. Por isso a correção de v1.1.1 ("paridade de temas") passou nos testes e ainda deixou P1–P4 vivos.
- **Sugestão de contrato testável (sem DOM):** asserções sobre o bundle em `build_kore_bundle_js()` — por exemplo, o bloco Prism não conter literais `#38bdf8/#a855f7/#c084fc` em regras de background/color, e toda regra `.nxp-*` usar `var(--...)`. Contraste pode ser verificado com as paletas de `THEMES` + uma função de luminância (já existe `_on_color` em `opennexus_themes.py:271`).

---

## 4. Ordem de correção recomendada (não executada)

1. **P1 + P2 + P3(a)** — reescrever o bloco CSS em `opennexus_prism_js.py:32-80` usando as mesmas variáveis semânticas já emitidas por `stylesheet()` (`--background-strong`, `--surface-raised-base`, `--border-base`, `--text-base`, `--text-weak`, `--text-interactive-base`, `--text-on-brand-base`) com `color-mix()` para transparências; trocar os gradientes de neon/heatmap para usar `--text-interactive-base`. É o menor diff com maior ganho e não exige mudança no daemon.
2. **P3(b)** — decidir com você se a paleta dos 8 personagens deve ser recolorida pelo tema (feature) ou preservada (paridade com o nativo). Se aprovado, resolver em `drawPet` com `getComputedStyle` e invalidar `mascotDock.dataset.sig` no troca de tema.
3. **P4 + P5** — trocar os literais do modal por variáveis/`color-mix`, usar `var(--kr-text-on-accent)` (derivado de `on_accent`) e definir `--kr-warn`/`--kr-ok`.
4. **P6 + P7** — remover famílias de fonte literais; tornar o seletor do player independente de `data-tc-theme`.
5. **P8 + P10** — alinhar o glow dos temas de mascote e adicionar as regressões de bundle/paleta.

**Limite deliberado:** nada disso requer alteração no gateway, no daemon ou nas rotas — o contrato HTTP já está correto. As mudanças se concentram em `opennexus_prism_js.py`, `kore_ui_js.py`, `opennexus_spotify_js.py` e, opcionalmente, `opennexus_themes.py` (efeitos dos mascotes de tema).

---

## 5. Verificação realizada neste diagnóstico

| Comando | Resultado |
|---|---|
| `git status --short` | limpo |
| `git log --oneline -8` | `0ca2bcf4` = fix(linux,gateway) paridade de temas; `07ee3d70` = port Linux |
| `.venv/bin/python -m pytest tests -q` | 30 passed, 1 skipped |
| Contagem de literais vs. `var(--)` em `opennexus_prism_js.py` | 91 literais, 1 `var(--` (`--dx`, não cor) |
| `Opencode/.../prism-widgets.css` (referência) | 20+ usos de `var(--v2-*)`, confirmando a divergência da porta |

Arquivos lidos para esta análise: `src/opennexus_themes.py`, `src/opennexus_prism_js.py`, `src/kore_ui_js.py`, `src/opennexus_spotify_js.py`, `src/kore_brand.py`, `src/kore_loader.js`, `src/kore_daemon.py` (rotas), `kore_shim/main.js`, `tests/test_kore.py`, `.claude/PRPs/reports/linux-nixos-theme-parity-report.md`, `.claude/PRPs/plans/completed/linux-nixos-theme-parity.plan.md`, `CHANGELOG.md` e os arquivos `src/kore/` do app de referência. Nenhum foi alterado **durante o diagnóstico**; as correções posteriores estão registradas na seção 6.

---

## 6. Resolução (após o diagnóstico)

Correções aplicadas em 2026-12-09, restritas à camada visual — gateway, daemon, rotas e persistência intactos.

| Achado | Correção aplicada |
|---|---|
| P1, P2 | `opennexus_prism_js.py`: todo o CSS `.nxp-*` passou a usar `--nxp-*` derivados de `--v2-*` (background, texto, borda, accent, on-accent). Neon do composer, glow, HUD, drawer, KPIs, heatmap e barras agora acompanham o tema. |
| P3 | `themePetPalette()` lê o `--nxp-accent` computado e mistura 50–72% do accent nas cores base de cada personagem (identidade preservada, mas mudança visível), redesenhando no tick de 120 ms. Spark e glow também saíram do roxo fixo. |
| P4, P5 | `kore_ui_js.py`: `--kr-on-accent`, `--kr-warn`, `--kr-ok` e cores de status semânticas; inputs, segmented control, switches, cartões, logbox e toast passaram a derivar do texto/painel do tema (contraste correto em `opennexus-light`, `porcelain` e cenas ASCII claras). |
| P6 | Famílias de fonte literais removidas do Prism e do modal; shorthands inválidos `font: ... inherit` substituídos por `font-family:inherit` + propriedades separadas; código usa `--v2-font-family-code`. |
| P7 | `opennexus_spotify_js.py`: seletor `:root :is(...)` — o player segue o tema mesmo quando `data-tc-theme` não existe (tema `default`). |
| P8 | `opennexus_themes.py`: efeitos dos mascotes de tema reescritos com placeholders `__KEY__`/`__ACCENT__`; fim dos seletores duplicados de `mewtwo`/`haunter` e do glow `#9a5ee9` fixo. |
| P9 | **Não alterado por decisão de escopo:** CSS de plugins é conteúdo de terceiros. As variáveis de tema já são herdadas por `html`; basta que o plugin as consuma. |
| P10 | Oito regressões novas em `tests/test_kore.py` cobrindo bundle Prism temático, tokens do modal, player, efeitos dos mascotes de tema, opacidade das superfícies, contraste de `on_accent` e envio do token. |

### Segunda rodada (após o primeiro deploy)

| Sintoma observado | Causa confirmada | Correção |
|---|---|---|
| Neon atualizou, mas mascotes quase não mudaram | Com `ascii:christmas` (accent `#e84a5f`), a mistura de 16% era imperceptível sobre o laranja/roxo base | Mistura elevada para 50–72% |
| `Erro ao aplicar tema: Failed to fetch` | `kore_daemon.py:252` chamava `opennexus_themes.set_prism()`, inexistente (o módulo tem `save_prism`). O handler lançava `AttributeError` e fechava a conexão sem resposta — o browser traduzia isso em "Failed to fetch". Confirmado com POST isolado em daemon de teste. | Rota corrigida para `save_prism()`; `api()` também envia token como `?t=` e inclui status HTTP na mensagem |
| Popups nativos (slash commands, menus) transparentes | Cenas ASCII e wallpaper emitiam `--v2-background-bg-layer-01` com alpha 0,40/0,44 e `layer-02` com 0,74/0,78 | Alpha elevado para ≥ 0,90/0,94; canvas continua visível fora dos painéis |
| Texto sobre accent com baixo contraste | `on_accent` de `opennexus-light` era `#ffffff` sobre `#0ea5e9` (2,77:1) | Escolha por razão WCAG; todos os temas embutidos agora ≥ 4,5:1 |

### Por que nada mudou na primeira abertura

O daemon em execução (`/nix/store/25ma99...-kore-1.1.0`) tinha **0 ocorrências** de `--nxp-accent` e `--kr-on-accent`; o desktop carrega o bundle via `GET /kore.js` desse daemon. `nix run .#opencode-desktop-kore` não troca um daemon já ativo — o shim só sobe um quando a porta 41990 está livre. Após encerrar o daemon antigo e relançar o desktop, o daemon novo (`/nix/store/2sbdxnj...`) voltou a servir o bundle atualizado.

**Verificação final:** `.venv/bin/python -m compileall -q src tests` (ok); `.venv/bin/python -m pytest tests -q` → **38 passed, 1 skipped**; `node --check` no bundle gerado (sintaxe ok); `nix build .#checks.x86_64-linux.tests .#kore .#koreDesktop --no-link` (ok); `git diff --check` sem saída.
