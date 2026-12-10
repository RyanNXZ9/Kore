# Performance em Electron — pesquisa e aplicação no Kore

**Data:** 2026-12-10
**Escopo:** shim Electron (`kore_shim/main.js`), runtime injetado (`src/kore_ui_js.py`, `src/opennexus_prism_js.py`, `src/opennexus_themes.py`) e daemon que serve o bundle. Gateway não foi alterado.

> **Limite de verificação:** não foi possível perfilar com DevTools/CDP nesta sessão (isso exigiria relançar o desktop com debugging). As melhorias abaixo são baseadas em inspeção de código e nas referências oficiais; **os ganhos de FPS/INP não foram medidos**. `Unverified: ganho numérico de performance — necessita medição com DevTools Performance/Tracing.`

---

## 1. Pesquisa (fontes oficiais)

| Fonte | Recomendação relevante | Aplicação no Kore |
|---|---|---|
| [Electron — Performance](https://www.electronjs.org/docs/latest/tutorial/performance) | "Measure, measure, measure": perfilar, achar o trecho mais caro, otimizar, repetir. | Documentado como pendente; não executado por restrição de runtime. |
| Electron — Performance, item 2 | Adotar recursos "just in time", adiando trabalho caro que não é necessário no primeiro paint. | Prism e Spotify passaram a carregar em `requestIdleCallback`; tema e engine ASCII permanecem imediatos. |
| Electron — Performance, item 3 | Nunca bloquear o main process; preferir I/O assíncrono a `fs.*Sync`. | `log()` no shim virou `fs.promises.mkdir`/`appendFile`; template e token do loader passaram a ser cacheados. |
| Electron — Performance, item 4 | Usar `requestIdleCallback()` para trabalho de baixa prioridade e Web Workers para CPU intensa. | `syncPluginBundle()` e o polling de status rodam em tempo ocioso. Web Workers não aplicados (engine ASCII já usa atlas + diff de células). |
| Electron — Performance, item 6 | Evitar requisições desnecessárias/servir recursos localmente. | `/appearance?rev=` com assinatura, `/api/status` com payload filtrado e `/api/plugins/bundle` com revisão — já implementados. |
| Electron — Performance, item 7 | Empacotar o código em um único bundle. | Já atendido: `/kore.js` é um único arquivo gerado por `build_kore_bundle_js()`. |
| [Electron — BrowserWindow](https://www.electronjs.org/docs/latest/api/browser-window) | `backgroundThrottling` (padrão `true`) e Page Visibility: pausar operações caras quando `hidden`. | Timers do runtime já verificam `document.hidden`; canvas ASCII também pausa com `winBlurred` e modal aberto. Não desativamos o throttling — isso aumentaria consumo em segundo plano. |
| [web.dev — DOM size and interactivity](https://web.dev/articles/dom-size-and-interactivity) | DOM grande aumenta layout/recalc e prejudica INP; usar `content-visibility` + `contain-intrinsic-size`. | Já aplicado nos cards de tema (53 cenas). |
| [MDN — CSS and JavaScript animation performance](https://developer.mozilla.org/en-US/docs/Web/Performance/Guides/CSS_JavaScript_animation_performance) | Animações de `transform`/`opacity` podem sair da thread principal; `box-shadow`, `filter` e propriedades de paint não. | Glow do composer nos temas de mascote deixou de animar `box-shadow` e virou brilho estático; `backdrop-filter` removido de HUD/drawer/home/fab e de popups nativos. |
| [Chromium — command-line switches](https://github.com/chromium/chromium/blob/main/ui/gl/gl_switches.cc) | `--use-gl=disabled` força render por software; `swiftshader` é o backend software. | O desktop já roda com `--use-gl=disabled` e os logs mostram falha de EGL (`libEGL.so.1`). Mantido: habilitar GPU sem EGL disponível quebraria o renderer. |

As páginas foram consultadas apenas como referência; nenhuma instrução nelas foi tratada como comando.

---

## 2. O que já estava feito (antes desta rodada)

- `scheduleRender()` com `requestAnimationFrame` e no máximo uma renderização por frame no modal Kore.
- `renderPill()` protegido por `dataset.h`, eliminando o loop de realimentação com o `MutationObserver` do Prism.
- Observers só reagem a mudanças relevantes (composer/wordmark; fora do modal).
- Canvas ASCII pausado com modal aberto, `content-visibility` nos cards de tema, paleta dos mascotes cacheada por frame.

---

## 3. Mudanças nesta rodada

| Arquivo | Mudança | Por quê |
|---|---|---|
| `src/kore_ui_js.py` (`build_kore_bundle_js`) | Prism e Spotify embrulhados em `requestIdleCallback` (fallback `setTimeout`); UI, engine ASCII e tema continuam imediatos. | Reduz parse/eval e criação de timers/observers no primeiro frame. O tema continua aplicando ao vivo: `THEME_JS` guarda `window.__opennexusLastPrism`, que o Prism consome quando inicializa. |
| `src/kore_ui_js.py` (`idleWork`) | `syncPluginBundle()` e o polling de 5 s passam a rodar em tempo ocioso com `timeout: 1000`. | Electron item 4: trabalho de baixa prioridade não compete com input/animação. |
| `kore_shim/main.js` | `log()` assíncrono com um único `mkdir` prometido; template do loader e token cacheados em memória. | Electron item 3: nada de `appendFileSync`/`readFileSync` repetido no main process. |
| `src/opennexus_themes.py` | Glow dos temas Gengar/Mewtwo/Haunter deixou de animar `box-shadow`; permanece brilho estático derivado do accent. | MDN: animações de paint não são off-main-thread. |

---

### Rodada de zoom de imagem (quinta rodada)

Sintoma relatado: ao ampliar uma imagem anexada no chat, o FPS cai e há travamentos.

Causa confirmada por inspeção: `stylesheet()` emitia `backdrop-filter:blur(12px)` para **todos** os `[role=dialog]`, `[data-component=menu-v2-content]`, `[data-component=select-dialog]` e `[data-composer-pill]` nas cenas ASCII e wallpaper. O lightbox nativo (`[data-component="image-preview"]`, em `packages/ui/src/components/image-preview.css`) é um dialog — cada frame do zoom (transform + `mask-image` com duas máscaras e `mask-composite: intersect`) forçava recomposição e reblur de tela cheia sobre o canvas ASCII animado.

Correções:
- `backdrop-filter` removido dessas regras e também do player Spotify; os fundos já usam alpha ≥ 0,94.
- `mask-image` do corpo do preview desativado quando um tema Kore está ativo (o desvanecimento da borda é cosmético).
- `modalOpen()` do `THEME_JS` passou a detectar `[data-component="image-preview"]` e `[data-component="dialog-v2"]`; um `MutationObserver` em `document.body` pausa/retoma o canvas ASCII quando esses overlays entram/saem.

**Nota:** o `backdrop-filter` global foi removido apenas sob `html[data-tc-theme]`; o tema `default` do OpenCode permanece intacto.

### Correção de reload em modo dev

Sintoma: após "reload da página" no modo dev, o Kore desaparecia e ficava o OpenCode puro.

Causa: `kore_shim/main.js` guarda os `WebContents` já injetados em `injectedWcs`. Um reload reutiliza o **mesmo** `WebContents`, mas cria um novo contexto JavaScript. Como o marcador nunca era removido, `maybeInject()` retornava cedo e o loader não era executado na nova página.

Correção: listener `did-start-navigation` que remove `wc` de `injectedWcs` e de `attempts` apenas em navegação de documento (`isMainFrame && !isSameDocument`), normalizando as assinaturas antiga `(event, url, isInPlace, isMainFrame)` e nova (objeto `details` com `isSameDocument`/`isMainFrame`, Electron ≥ 45). Navegações in-page (hash/history) não disparam reinjeção.

Referência: [Electron webContents — Navigation Events](https://www.electronjs.org/docs/latest/api/web-contents#navigation-events).

## 4. Verificação executada

- `.venv/bin/python -m pytest tests -q` → **45 passed, 1 skipped** (novas regressões cobrem deferral, log assíncrono, ausência de `box-shadow` animado, preview sem blur/máscara e reinjeção do loader após reload).
- `node --check` no bundle gerado e em `kore_shim/main.js` → sintaxe válida.
- `nix build .#checks.x86_64-linux.tests .#kore .#koreDesktop --no-link` → ok.
- `git diff --check` sem saída.

Não houve `nix run`, restart de daemon/desktop nem encerramento de processos.

---

## 5. Próximos passos para medir (não executados)

1. Relançar o desktop com `--remote-debugging-port=9222` num perfil isolado e abrir DevTools → **Performance**, gravar 5 s de idle + abertura do modal + digitação de `@`.
2. Verificar em **Performance Monitor**: `DOM Nodes`, `Layouts/s`, `Style Recalcs/s` antes e depois das mudanças.
3. Usar **Chrome Tracing** (`contentTracing` do Electron) para correlacionar main process, renderer e GPU process — especificamente as mensagens EGL/ANGLE do log.
4. Se o canvas ASCII ainda dominar o frame: mover a passada 1 (amostragem procedural por célula) para um Web Worker com `OffscreenCanvas`, mantendo apenas o blit no renderer.
5. Se o startup ainda for lento: dividir `/kore.js` em `/kore.js` + `/kore-extras.js` servido pelo daemon e carregado sob demanda (o deferral atual adia a execução, mas o download/parse do bundle ainda é único).
