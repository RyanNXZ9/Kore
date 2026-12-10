# Diagnóstico de UI/UX — Modal Kore

**Data:** 2026-12-10
**Escopo:** somente a camada visual injetada (`/kore.js`). Gateway não foi alterado.

## 1. Onde a UI realmente está

A suspeita de que a UI ficaria em `Opencode/opencode-dev/packages/` está **incorreta para o desktop em execução**:

- `src/kore_ui_js.py:10-36` (`build_kore_bundle_js`) monta o runtime servido em `/kore.js`.
- `src/kore_daemon.py:135-139` serve esse bundle; `src/kore_loader.js:26-33` o injeta no renderer.
- O log do shim confirma `loader injetado em oc://renderer/index.html`.

`Opencode/opencode-dev/packages/app/src/kore/` contém a implementação **nativa de referência** (`settings-kore.css`, `prism-widgets.css`, `mascots.tsx`, `tutorial.css`, etc.). Ela serve de parâmetro de comportamento, mas **não é o que o shim Linux carrega**. O modal da captura de tela é o `.kr-modal` de `kore_ui_js.py`.

---

## 2. Achados

| # | Severidade | Achado | Evidência |
|---|---|---|---|
| U1 | Alta | **Re-render em cascata ao abrir o modal.** `openModal()` dispara `refresh()`, `loadUsage()`, `loadThemes()`, `loadPlugins()`; cada uma chama `render()` ao resolver. Cada `render()` substitui `#krBody.innerHTML` inteiro — até 5 reconstruções de DOM em sequência. | `kore_ui_js.py` `openModal()` e loaders (`refresh`, `loadUsage`, `loadThemes`, `loadPlugins`, `loadLogs`) |
| U2 | Alta | **Render completo a cada 5 s com o modal aberto.** O polling chama `refresh()` → `render()`, recriando o DOM e **resetando scroll e foco** a cada ciclo. | `kore_ui_js.py:829-834` (`poll`), `:783-790` (loaders) |
| U3 | Alta | **Dois `MutationObserver` globais reagem às próprias mutações do modal.** O do Kore chama `mountSidebarButton()` (que executa `getBoundingClientRect()` em muitos elementos) e o do Prism chama `scan()` (que também lê retângulos do composer). Cada `innerHTML` do modal disparava os dois. | `kore_ui_js.py:851-855`; `opennexus_prism_js.py` `mo.observe(document.documentElement, {childList:true, subtree:true})` |
| U4 | Alta | **Canvas ASCII animado + `backdrop-filter` em tela cheia.** O backdrop do modal aplicava `blur(8px)` sobre o canvas que continua desenhando em ~24 fps — compositing caro, piorado pelo render por software do Electron (`--use-gl=disabled`, erros EGL do log). | `kore_ui_js.py` `.kr-backdrop`; `opennexus_themes.py` `step()`/`startLoop()` |
| U5 | Média | **`aria-modal="true"` sem comportamento modal.** Não havia focus trap, foco inicial nem retorno de foco; `aria-selected` estava em botões sem `role="tab"`. | MDN `aria-modal` e WAI-ARIA APG (seção 3) |
| U6 | Média | **Controles nativos sem estado visual consistente.** `<select>` com aparência do sistema (seta padrão), `input[type=color]` sem altura, e nenhum `:focus-visible` com contraste garantido. | Captura de tela + `kore_ui_js.py` CSS |
| U7 | Baixa | **53 cards ASCII renderizados de uma vez**, todos participando de layout/paint mesmo fora da área visível. | `kore_ui_js.py` `themeSub === 'ascii'` |
| U8 | Informativa | **Não foi possível medir FPS/INP com DevTools** nesta sessão (o desktop roda com CDP desligado). O diagnóstico é por inspeção de código e pelo comportamento relatado; a melhora deve ser confirmada pelo usuário na prática. | — |

---

## 3. Referências de boas práticas consultadas

- [web.dev — Avoid large, complex layouts and layout thrashing](https://web.dev/articles/avoid-large-complex-layouts-and-layout-thrashing): "Avoid forced synchronous layouts and layout thrashing; read style values then make style changes." Base para U2/U3 (todas as leituras de layout passaram a acontecer antes das escritas em `render()`).
- [MDN — ARIA `aria-modal`](https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Reference/Attributes/aria-modal): `aria-modal` só altera a árvore de acessibilidade; foco, inert e ARIA states devem ser implementados. Base para U5.
- [W3C WAI-ARIA APG — Dialog (Modal) Pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/): foco entra no diálogo, Tab/Shift+Tab ficam contidos, Escape fecha, foco retorna ao gatilho. Base para U5.
- [MDN — CSS `backdrop-filter`](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/backdrop-filter): o filtro é aplicado aos pixels *atrás* do elemento e cria backdrop root; em área grande sobre conteúdo animado, o custo de composição é recorrente. Base para U4.

> Estas páginas foram tratadas como referência passiva; nenhuma instrução nelas foi executada.

---

## 4. Correções aplicadas

| Achado | Correção |
|---|---|
| U1, U2 | `scheduleRender()` com `requestAnimationFrame` e flag de pendência: todas as cargas assíncronas, trocas de aba, buscas e `themeApi` agora agendam **no máximo uma** renderização por frame. |
| U2 | `render()` preserva `scrollTop` por aba em `scrollByTab` e restaura o foco do controlador que tinha foco antes da substituição do DOM. |
| U3 | Os dois observers agora ignoram mutações dentro de `#koreBackdrop` (e `STYLE`/`SCRIPT`); o do Kore ainda agrupa trabalho em um `requestAnimationFrame`. |
| U4 | Removido `backdrop-filter:blur(8px)` do backdrop (dim aumentado para 74%); o canvas ASCII é pausado enquanto o modal está aberto via evento `kore-modal-toggle` e retomado ao fechar. |
| U5 | `role="tablist"` + `role="tab"` + `role="tabpanel"`, `aria-controls`, `aria-labelledby` atualizado por aba, `tabindex="-1"` no diálogo, foco inicial no diálogo, focus trap com Tab/Shift+Tab, navegação por setas nas abas, Escape e retorno de foco ao gatilho. Toast virou `role="status" aria-live="polite"`. |
| U6 | `<select>` com chevron desenhado via `currentColor`, `input[type=color]` com altura, `:focus-visible` com outline do accent. |
| U7 | `content-visibility:auto` + `contain-intrinsic-size` nos cards de tema. |
| U8 | Regressões automatizadas cobrem o contrato do bundle (ver abaixo); medição de FPS fica como validação manual. |

### Quarta rodada — popup `@` de arquivos/skills

O popup **não é criado pelo Kore**: é o `[data-component="composer-suggestions"]` nativo do OpenCode (`packages/app/src/composer/editor/editor.tsx:1472`), com ids `file:…`, `skill:…` e `agent:…` (`packages/app/src/composer/model.ts:318`). O que vinha dos temas Kore era a **transparência**: o popup lê `var(--v2-background-bg-layer-01)`, que as cenas ASCII definem como rgba translúcido, e o CSS nativo `kore-bg.css:300-327` ainda aplica `backdrop-filter:blur(12px)`.

Correção em `kore_ui_js.py` (escopo `html[data-tc-theme]`, para não afetar o tema `default`):
- popup oculto quando contém sugestões `file:`, `skill:` ou `agent:` (menções `@`); sugestões de comando `/` permanecem.
- `backdrop-filter` removido de `composer-suggestions`, popovers e menus nativos.

**Nota:** ainda é possível digitar `@arquivo` manualmente; apenas a lista suspensa foi suprimida.

### Terceira rodada — lag residual: loop de realimentação no HUD

| Sintoma | Causa raiz | Correção |
|---|---|---|
| Lag contínuo mesmo sem interação | `renderPill()` reescrevia `pill.innerHTML` a cada `scan()`. Como o `MutationObserver` do Prism observa `childList` em todo o documento (exceto o modal), essa escrita disparava novo `scan()` → novo `innerHTML` → loop a cada frame. | `renderPill()` passou a guardar o HTML em `pill.dataset.h` e só escrever quando muda (mesmo padrão já usado no drawer e no widget da home). |
| `scan()` disparado por streaming de chat | O observer reagiu a qualquer mutação do documento. | Agora só reage quando um nó `[data-component=composer]` ou `[data-component=new-session-wordmark]` entra/sai do DOM. |
| Compositing caro sobre o canvas animado | `backdrop-filter:blur()` no HUD, drawer, home card e fab. | Removido; as superfícies já têm alpha ≥ 0,88, então o blur não agregava legibilidade. |
| Leituras de layout a cada 120 ms | `positionMascotDock()` lia `getBoundingClientRect()` do composer em todo tick do pixel-art. | Reposicionamento a cada 3º tick (360 ms); desenho dos pets permanece em 120 ms. |
| Canvas ASCII a ~24 fps | `dt >= 42` no `step()` do `THEME_JS`. | Limitado a ~20 fps (`dt >= 50`), reduzindo passagens do campo procedural e dois blits de tela cheia. |

**Verificação:** `node --check` no bundle; `.venv/bin/python -m pytest tests -q` → **41 passed, 1 skipped**; `nix build .#checks.x86_64-linux.tests .#kore .#koreDesktop --no-link`; `git diff --check` sem saída. Nenhum processo foi encerrado e `nix run` não foi usado nesta rodada.

### Segunda rodada — "animações duas vezes" e lag residual

| Sintoma | Causa | Correção |
|---|---|---|
| Botões parecem animar duas vezes | `themeApi()` chamava `scheduleRender()` após cada POST; o botão animava no clique e era **recriado** pelo `render()`, reiniciando `transition`/`:focus-visible`. | `themeApi()` não re-renderiza mais: atualiza apenas a classe `active` dos cards e mantém o controle clicado vivo. O catalogo em `themeCatalog` já vem atualizado na resposta do POST. |
| Modal ainda redesenha a cada 5 s | `refresh()` chamava `render()` incondicionalmente no polling. | Assinatura estreita dos campos que o modal usa (`mode`, `phase`, `rotating`, `guard_running`, `public_ip`, `hops`, `last_message`, `settings`, `asar`); render só se algo mudou. |

**Verificação:** `node --check` no bundle gerado; `.venv/bin/python -m pytest tests -q` → **40 passed, 1 skipped**; `nix build .#checks.x86_64-linux.tests .#kore .#koreDesktop --no-link`; `git diff --check` sem saída.
