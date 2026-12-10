# Análise do trace de performance (DevTools)

**Data:** 2026-12-10
**Artefato analisado:** `performance/Trace-20261210T000023.json` (58,2 MB; 132.075 eventos; janela de 5.631,6 ms).
**Escopo:** otimizações apenas na camada injetada pelo Kore. Gateway intocado. Nenhum processo foi reiniciado e `nix run` não foi usado nesta análise.

---

## 1. Metodologia (como analisar com precisão)

Fontes consultadas:

- [Microsoft — cpu-profile-analysis](https://github.com/microsoft/vscode/tree/HEAD/.github/skills/cpu-profile-analysis): diferença entre **self time** (frame folha) e **total time**; amostras `(idle)`, `(program)` e `(garbage collector)` não são código de usuário; em traces, reconstruir o CPU profile a partir de `ProfileChunk` (`nodes`, `samples`, `timeDeltas`) e correlacionar com `RunTask`, `FunctionCall`, `Layout`, `Paint` etc.
- [Perfetto — Visualizing external trace formats](https://perfetto.dev/docs/getting-started/other-formats): o formato Chrome JSON exportado pelo DevTools pode ser aberto na UI e via trace processor; eventos `B/E`, `X`, `I`, `C`, `M`, `s/t/f` viram slices/counters no SQL.
- [Electron — contentTracing](https://www.electronjs.org/docs/latest/api/content-tracing): traces modernos são Perfetto protobuf; para JavaScript em um renderer, o painel Performance é a fonte correta; categorias `disabled-by-default-*` precisam ser habilitadas explicitamente.
- Chrome Trace Event Format: `ts` e `dur` em microssegundos; `ph=X` são eventos completos com duração.

Procedimento aplicado (scripts isolados em `/tmp/opencode`, removidos ao final):

1. `json.load` direto (58 MB < limite prático de ~400 MB).
2. Identificar processos/threads via eventos `process_name`/`thread_name`: Renderer `380198`, Browser `379932`, GPU `380261`; renderer main `CrRendererMain` = tid 1.
3. Agregar `RunTask > 50 ms`, `FunctionCall` (com `functionName`/`url`/`lineNumber`) e eventos de rendering (`Layout`, `UpdateLayoutTree`, `Paint`, `Commit`, `RasterTask`).
4. Reconstruir o CPU profile: eventos `Profile` mapeiam `id → (pid, tid)`; `ProfileChunk` com mesmo `id` traz `nodes`, `samples` e `timeDeltas`. **Atribuir os chunks ao `id` correto é obrigatório.**
5. Separar self time por `(thread, função, URL)` e attributar builtins (`getBoundingClientRect`, `set innerHTML`, ...) aos ancestrais quando disponíveis.

### Armadilha encontrada (importante)

Uma primeira agregação global (sem separar por `id` de profile) produziu **2.445 ms de `atob`** e 5.496 ms de `(anonymous)`. Isso era **artefato de colisão de IDs de nós entre profiles diferentes**. Ao mapear cada `ProfileChunk` para seu `Profile.id` (0x1 = renderer main, 0x2 = DedicatedWorker), o `atob` real é **0,3 ms**. Nenhuma otimização foi feita com base no número falso.

---

## 2. Achados reais

### Processamento / CPU

| Métrica | Valor |
|---|---|
| Janela do trace | 5.631,6 ms |
| `RunTask` total (renderer main) | 8.197 ms em 29.888 tarefas |
| Long tasks > 50 ms | 8 (máx. 139 ms) |
| CPU amostrada — renderer main (`0x1`) | 11.233 ms / 91.705 amostras |
| CPU amostrada — DedicatedWorker (`0x2`) | 4.557 ms / 29.426 amostras, das quais 4.508 ms `(idle)` |

As 8 long tasks são dominadas por **V8 module compile/evaluate, `CpuProfiler::StartProfiling` e debugger** (`v8::Debugger::AsyncTaskRun`), ou seja, custo de startup/instrumentação do app — não do Kore.

### Chamadas JS no renderer main (`FunctionCall`, por duração total)

| Função | Duração | Chamadas |
|---|---|---|
| `(anonymous)` em `/kore.js` | 365,7 ms | 1.624 |
| **`step` em `/kore.js`** | **358,0 ms** | **392** |
| **`attach` em `/kore.js`** | **172,1 ms** | **393** |
| `(anonymous)` em `route-*.js` (nativo) | 52,6 ms | 62 |
| `(anonymous)` em `main-*.js` (nativo) | 37,8 ms | 119 |
| `paintRimSpot` em `/kore.js` | 3,3 ms | 92 |
| `onMove` em `/kore.js` | 2,5 ms | 92 |

`step` era chamado ~70×/s embora o desenho fosse limitado a 20 fps: cada chamada fazia verificações de estado e `requestAnimationFrame`, mesmo quando não havia desenho. `attach` (player Spotify) era chamado pelo `MutationObserver` a cada mutação do chat, recalculando `querySelectorAll` + `getBoundingClientRect` dos hosts.

### Self time em `/kore.js` (CPU profile)

| Função | Self time |
|---|---|
| `glitchShape` (engine ASCII) | 91,7 ms |
| `(anonymous)` | 38,5 ms |
| `mountComposer` | 37,6 ms |
| `wrap` | 20,2 ms |
| `draw` | 19,1 ms |
| `step` | 6,4 ms |
| `positionMascotDock` | 4,6 ms |
| `mountSidebarButton` | 4,4 ms |
| `syncMascots` / `renderPill` / `scan` / `drawPet` | ≤ 2,9 ms cada |

### Rendering

`Commit` 327 ms, `UpdateLayoutTree` 256 ms (872 eventos), `RasterTask` 149 ms, `Layout` 100 ms (428), `Paint` 82 ms (892). O custo nativo de layout/paint é ~5× maior que todo o runtime Kore junto.

---

## 3. Correções aplicadas com base no trace

| Alvo | Evidência | Correção |
|---|---|---|
| `step()` | 358 ms / 392 chamadas; rAF a cada frame mesmo abaixo do orçamento de 50 ms | Um único `setTimeout(step, 50 - dt)` por janela (sem rAF); `clearLoop()` cancela o timer; `startLoop`, blur, modal e dispose usam `clearLoop()`. O rect do composer chega por evento (`kore-composer-rect`), então o tick não faz `getBoundingClientRect`. O desenho continua em ~20 fps. |
| `attach()` do player | 172 ms / 393 chamadas; observer disparava em toda mutação do chat | `queueAttach()` agrupa em um `requestAnimationFrame`; o observer é O(1) (sem iterar nós) e `cachedHost`/`cachedHostBox` evitam re-medir o host — geometria só é lida quando o host muda ou no resize. |
| Animações/popups/reload (rodadas anteriores) | documentado em `docs/electron-performance.md` | blurs removidos, canvas pausado em modal/lightbox, módulos adiados, log assíncrono, reinjeção no reload. |

---

## 4. O que **não** foi alterado (e por quê)

- **V8 compile/evaluate e debugger**: custo de startup/instrumentação nativa; fora da camada injetada.
- **`glitchShape` (91,7 ms)**: é a função de amostragem procedural da cena ASCII — parte central do efeito visual. Reduzi-la alteraria a cena; preferimos manter e controlar a frequência via `step`.
- **Worker dedicado**: 98,9% do tempo ocioso; não há gargalo lá.
- **`atob`**: descartado como artefato de análise (0,3 ms reais).

---

## 5. Verificação

- `.venv/bin/python -m pytest tests -q` → **46 passed, 1 skipped** (nova regressão cobre o agendamento de `step` e o `attach` agrupado).
- `node --check` no bundle gerado → sintaxe válida.
- `nix build .#checks.x86_64-linux.tests .#kore .#koreDesktop --no-link` → ok.
- `git diff --check` sem saída.

## 6. Como validar o ganho depois

Repetir a gravação com as **mesmas ações** e comparar, no DevTools Performance:
1. `FunctionCall > step` em `/kore.js`: esperado cair de ~392 chamadas para ~110–120 em 5,6 s.
2. `FunctionCall > attach` em `/kore.js`: esperado cair de ~393 para poucas dezenas (só quando o host muda).
3. Contar `RunTask > 50 ms` antes/depois; manter a comparação no mesmo tema e resolução.

---

## 7. Segundo trace (`Trace-20261210T001734.json`)

49 MB, 127.737 eventos, janela de **10.766 ms**. Nova armadilha corrigida: havia **dois eventos `Profile` com o mesmo `id` 0x1** (renderer main e browser main). A chave correta é `(id, pid)`; sem isso, os samples do renderer foram atribuídos ao browser.

| Função em `/kore.js` | Duração | Chamadas | Interpretação |
|---|---|---|---|
| `(anonymous)` linha ~807 | **265,5 ms** | 429 | callback do `MutationObserver` global → `queueChrome()`/`mountSidebarButton()` |
| `step` | **182,5 ms** | 266 | queda de 358 ms/392 após o timer de 50 ms (ainda lê geometria do composer) |
| `(anonymous)` linha ~3042 | **104,0 ms** | 429 | `queueScan()` → `scan()` completo |
| `attach` | 57,0 ms | 439 | já caiu de 172 ms após cache do host |
| `(anonymous)` linha ~878 | 11,4 ms | 449 | callback agrupado do player |
| `paintRimSpot` / `onMove` | < 5 ms | poucas | ok |

O painel "Forced reflow" do DevTools apontou 27 ms para `(anonymous) @ kore.js` e como call frames: `mountComposer`, `themePetPalette`, `positionMascotDock`, `step` e o código nativo de `route-*.js`. Os eventos `InvalidateLayout`/`ScheduleStyleRecalculation` confirmaram `renderPill` (n=855), `scan` (n=855), `queueScan` (n=430) e `queueChrome` (n=430).

Self time em `/kore.js`: `glitchShape` 40,3 ms, `(anonymous)` 33,5 ms, `mountComposer` 24,1 ms, `wrap` 12 ms, `draw` 11 ms, `positionMascotDock` 7,9 ms, `step` 3,4 ms. Renderização nativa: `UpdateLayoutTree` 282,8 ms, `Commit` 215 ms, `Layout` 124,2 ms, `Paint` 88,3 ms.

### Correções desta rodada

| Alvo | Correção |
|---|---|
| `queueChrome` 265 ms/429 | `MutationObserver` global removido; checagem barata a cada 1 s com saída imediata se o botão Kore já está montado. `dismissFreeLimitModal()` foi para o poll de 5 s. |
| `queueScan` 104 ms/429 | `scan()` limitado a 1 a cada 400 ms; `setTimeout` cancelável no dispose. |
| `themePetPalette` | accent cacheado; invalidado pelo evento `kore-theme-applied` disparado no `paint()` do tema. Fim do `getComputedStyle` por frame. |
| `positionMascotDock` / `step` | rect do composer medido apenas em `scan()`/resize e exposto como `window.__koreComposerRect`; `step` usa o cache com validade de 1 s. Tick dos mascotes não lê mais geometria. |
| `mountComposer` | `getComputedStyle(comp).position` removido; classe âncora aplicada direto. |
| `attach` (já na rodada anterior) | confirmado: 172 ms → 57 ms com `cachedHost`. |

**Verificação:** `pytest` → **47 passed, 1 skipped**; `node --check` no bundle; `nix build .#checks.x86_64-linux.tests .#kore .#koreDesktop --no-link`; `compileall` e `git diff --check` limpos. Nenhum processo foi reiniciado e `nix run` não foi usado.

---

## 8. Terceiro trace — CLS 3,56

Artefato: `performance/Trace-20261210T004306.json` (310 MB, 1.188.942 eventos). Leitura via `JSONDecoder.raw_decode` direto do texto, mantendo apenas os 315 eventos `LayoutShift`.

Referências: [Debug layout shifts](https://web.dev/articles/debug-layout-shifts) (`sources` com `previousRect`/`currentRect`, até 5 elementos ordenados por impacto), [Optimize CLS](https://web.dev/articles/optimize-cls) (reservar espaço com `min-height`/`aspect-ratio`, evitar inserir conteúdo no fluxo e animar `top`/`left`; usar `transform`), [MDN LayoutShiftAttribution](https://developer.mozilla.org/en-US/docs/Web/API/LayoutShiftAttribution) e a [especificação Layout Instability](https://wicg.github.io/layout-instability).

| Métrica | Valor |
|---|---|
| Eventos `LayoutShift` | 315 |
| Soma de todos os scores | 6,09 |
| Com `had_recent_input=true` (excluídos do CLS) | 138 eventos |
| **CLS (sem recent input)** | **4,00** (`cumulative_score` máx. 4,01) |
| Maior burst | ~1,53 em 1 s (t≈15298 s) |

Origem dos shifts que contam: quase todos são `DIV` genéricos do conteúdo do chat (soma 19,47 nos nós impactados), com classes nativas como `min-w-0 w-full relative`, `absolute inset-y-0` e `ASIDE#review-panel`. O único nó injetado pelo Kore foi `.nxp-rim-spot` com **0,0005**.

Shifts com `had_recent_input=true` (jank visível, mas não contam para CLS) incluíam elementos do Kore:
- `DIV.session-header-actions`: **1,05** — o botão do Spotify era inserido no fluxo do cabeçalho e mudava a largura do container (180 → 144 px).
- `FORM.composer.nxp-rim-on`: 0,21 (o composer nativo mudou de altura; nossa classe só aplica `position:relative`).
- `DIV.nxp-mascot-dock`: 0,074 (posicionado via `left`/`top`).
- `DIV.nxp-rim-spot`: 0,0007 (posicionado via `left`).

Correções aplicadas:
- `.nxp-rim-spot` e `.nxp-mascot-dock` passaram a ser posicionados com `transform: translate()`/`translateX()`, não `left`/`top` — conforme web.dev, mudar `left` gera layout shift mesmo em elemento próprio.
- O botão do Spotify deixou de ser `prepend()`ed em `.session-header-actions`: permanece `position:fixed` no `body` e é posicionado sobre o cabeçalho por coordenadas calculadas do rect do host. Fim da alteração de largura do cabeçalho.

**Fora de escopo:** os shifts nativos do app (`DIV` do chat/painel de revisão) exigiriam reservar espaço (`min-height`, `aspect-ratio`) no código vendored do OpenCode; não alteramos esse app.

**Verificação:** `pytest` → **48 passed**; `node --check` no bundle; `nix build .#checks.x86_64-linux.tests .#kore .#koreDesktop --no-link`; `compileall` e `git diff --check` limpos.

---

## 9. Painel `/model`

Relato: ao abrir`/model` e filtrar modelos, a UI fica lenta e o CLS sobe. Os shifts reportados foram quase todos em `div.px-3.py-2.text-[12px].font-[440].leading-5.text-v2-text-text-muted` — linhas nativas do seletor de modelos (`providers/models/select-dialog.tsx`, `Dialog class="command-palette model-dialog"` → `[data-component="dialog-v2"]`). São centenas de linhas inseridas/filtradas no fluxo; cada inserção empurra as seguintes. Isso é código do app OpenCode, não do Kore, e exigiria reservar altura (`min-height`/`aspect-ratio`) ou virtualizar a lista no vendored app.

O Kore aparecia apenas com dezenas de entradas `div.nxp-rim-spot` com **score 0,0000** — o spot seguia o mouse mesmo com o dialog aberto, gerando registros de shift (embora sem impacto no CLS).

Correções aplicadas:
- `modalVisible()` no Prism reconhece `#koreBackdrop`, `[data-component="dialog-v2"]` e `[data-component="image-preview"]`.
- O `MutationObserver` do Prism ignora mutações dentro desses overlays — digitar no filtro de modelos não dispara `scan()`.
- `petTimer` e `paintRimSpot()` retornam enquanto um modal está aberto: sem desenho de mascote e sem acompanhar o cursor nesse período.
- `will-change: transform` no spot é ligado apenas enquanto ele está visível/seguindo o mouse e desligado (`auto`) quando escondido, conforme [MDN will-change](https://developer.mozilla.org/en-US/docs/Web/CSS/will-change) ("use sparingly, toggle on/off").

**Verificação:** `pytest` → **47 passed, 1 skipped**; `node --check` no bundle; `nix build .#checks.x86_64-linux.tests .#kore .#koreDesktop --no-link`; `compileall` e `git diff --check` limpos.
