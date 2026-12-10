# Changelog

## Não publicado — orçamentos de performance e medição

- **Observer de overlays deixou de consultar o DOM a cada mutação do chat**: só reage a mudanças que podem abrir/fechar `koreBackdrop` ou um dialog portalled. Verificado com DOM falso: 200 mutações de chat geram 0 consultas (antes: 2 por mutação).
- **Testes de orçamento** (`tests/test_performance_budget.py`), inspirados nos testes de bundle/compositing do terax-ai: tamanho do `/kore.js`, uma cópia de cada runtime, ordem eager/deferrida, cadência mínima dos timers, ausência de `getBoundingClientRect` em callbacks periódicos e de layers compositing forçadas.
- **Analisador de trace** (`scripts/perf_trace_report.py`): converte traces do DevTools em JSON comparável e imprime deltas entre antes/depois (long tasks, `FunctionCall`, Layout/Style/Paint, self time). Fecha o ponto "ganhos não medidos" do guia de performance.
- Documentação atualizada em `docs/electron-performance.md`, incluindo o que foi deliberadamente não portado do terax (WebGPU/Worker/divisão do bundle).

## Não publicado — paridade visual de temas

### Corrigido

- **Mascotes, neon e estatísticas agora acompanham o tema**: a camada Prism deixou de usar azul/roxo e fundos escuros fixos; rim do composer, glow, pílula de tokens, drawer de uso, heatmap e barras por modelo passaram a derivar das variáveis semânticas do tema ativo.
- **Paleta dos mascotes**: as oito paletas seguem a identidade de cada personagem, mas passam a ser misturadas com o accent do tema; spark e glow também são temáticos.
- **Modal Kore em temas claros**: inputs, segmented controls, switches, cartões, logbox e toast passaram a usar superfícies derivadas do tema; texto sobre accent usa `on_accent`. Variáveis `--kr-warn`/`--kr-ok` definidas e cores de status semânticas adotadas.
- **Fontes**: famílias literais removidas do Prism e do modal; shorthands `font: ... inherit` (inválidos em CSS) substituídos, e código/monospace passaram a usar `--v2-font-family-code`.
- **Player de música**: paleta temática aplicada mesmo no tema `default` (sem `data-tc-theme`).
- **Mascotes de tema (Gengar/Mewtwo/Haunter)**: glow e névoa derivados do accent, sem seletores duplicados.
- **Transparência**: cenas ASCII e wallpapers passaram a usar superfícies com alpha ≥ 0,90 nos tokens `--v2-background-bg-layer-01/02`, `--background-strong` e afins. Menus e popups nativos deixaram de ficar transparentes sobre o canvas animado; o wallpaper continua visível nas áreas fora dos painéis.
- **Contraste sobre accent**: `on_accent` dos temas embutidos agora é escolhido por razão de contraste WCAG (corrigido `opennexus-light`); temas ASCII/customizados usam a mesma regra.
- **Erro "Failed to fetch" ao trocar tema/pets**: `kore_daemon.py` chamava `opennexus_themes.set_prism()`, que não existe — o handler lançava `AttributeError` e fechava a conexão sem resposta. Agora chama `save_prism()`. `api()` também envia o token como `?t=` e inclui o status HTTP na mensagem de erro.
- **Mascotes mais responsivos ao tema**: a mistura com o accent foi elevada para 50–72%, mantendo a identidade de cada personagem mas tornando a mudança visível.

### UI do modal Kore

- **Menos travamento ao abrir**: renderizações assíncronas são agrupadas em um `requestAnimationFrame` (`scheduleRender`), em vez de recriar o corpo do modal até cinco vezes seguidas.
- **Scroll e foco preservados** a cada atualização (inclusive no polling de 5 s), com posição por aba.
- **Observers desacoplados do modal**: nem o Kore nem o Prism mais varrem/releem layout por causa das próprias re-renderizações do diálogo.
- **Canvas ASCII pausado** enquanto o modal está aberto; `backdrop-filter` em tela cheia removido (render software do Electron).
- **Acessibilidade**: `role=tablist/tab/tabpanel`, foco inicial e focus trap, navegação por setas, Escape, retorno de foco e toast `aria-live`.
- **Controles**: chevron temático no `<select>`, `:focus-visible`, color picker dimensionado e `content-visibility` nos cards de tema.
- **Sem animação duplicada**: ações de tema atualizam o controle clicado no lugar de recriar o DOM; polling de status só renderiza quando os campos usados pelo modal mudam.
- **Loop de lag eliminado**: `renderPill()` parou de reescrever o HUD a cada scan (o próprio `MutationObserver` do Prism realimentava o scan); observer agora só reage à entrada/saída de composer/wordmark; blur do HUD/drawer/home/fab removido; reposicionamento dos mascotes a cada 360 ms e canvas ASCII limitado a ~20 fps.
- **Popup de `@` removido**: a lista nativa de arquivos/skills/agents não aparece mais ao digitar `@` quando um tema Kore está ativo; sugestões de `/` continuam. Removido também o blur translúcido que os temas aplicavam a popups e menus nativos.

### Performance Electron (documentado em `docs/electron-performance.md`)

- Prism e player de música passam a inicializar em `requestIdleCallback`; UI, engine ASCII e temas permanecem imediatos.
- Polling de plugins e status do daemon roda em tempo ocioso com timeout de 1 s.
- Shim Electron: logging assíncrono no main process e cache do template/token do loader (sem `appendFileSync` repetido).
- Glow dos mascotes de tema deixou de animar `box-shadow` (paint caro) e virou brilho estático derivado do accent.
- **Zoom de imagem sem travamento**: temas ASCII/wallpaper não aplicam mais `backdrop-filter` a dialogs/menus nativos; máscara cosmética do lightbox desativada e canvas ASCII pausado enquanto o preview está aberto.
- **Reload no modo dev**: o shim volta a injetar o loader após F5/DevTools reload; o marcador de "já injetado" era reutilizado com o mesmo `WebContents` e impedia o Kore de carregar.

### Análise de trace (documentada em `docs/performance-trace-analysis.md`)

- `step()` do canvas ASCII deixou de agendar `requestAnimationFrame` em cada frame quando ainda não venceu o intervalo de 50 ms; agora usa um timer e cancela ambos os agendamentos. O trace mostrava 358 ms em 392 chamadas.
- `attach()` do player passou a ser agrupado em `requestAnimationFrame`, com observer sensível apenas a `.session-header-actions` e cache do host. O trace mostrava 172 ms em 393 chamadas.
- Metodologia de análise (incluindo as armadilhas de colisão de IDs entre `ProfileChunk`s e de `Profile.id` repetido em dois processos) documentada com fontes oficiais.
- **Forced reflow eliminado no runtime Kore**: observer global do botão substituído por checagem periódica com early exit; `scan()` limitado a 400 ms; accent dos mascotes cacheado via evento de tema; rect do composer medido só em scan/resize e reaproveitado pelo canvas ASCII; `getComputedStyle` removido do `mountComposer`. Trace anterior: 265 ms/429 chamadas no observer e 104 ms/429 no scan.
- **CLS dos elementos injetados**: rim do composer e dock dos mascotes passaram a usar `transform` em vez de `left`/`top`; botão do Spotify saiu do fluxo do cabeçalho (era inserido via `prepend` e mudava a largura do container). CLS nativo do chat permanece fora de escopo.
- **Painel `/model`**: Prism ignora mutações dentro de dialogs nativos e pausa mascotes/rim enquanto eles estão abertos; `will-change` do spot é ligado só durante o movimento. CLS das linhas de modelo é nativo do OpenCode.
- Diagnóstico completo e referências em `docs/diagnostico-ui-kore.md`.

### Testes

- Nove regressões cobrindo bundle Prism temático, tokens do modal, player, efeitos dos mascotes de tema, opacidade das superfícies, contraste de `on_accent`, envio do token e boas práticas de UI do modal.

## 1.1.1 — paridade visual Linux/NixOS

### Corrigido

- **Temas e cores do menu Kore**: o `THEME_JS` consultava rotas antigas
  (`/themes/state`, `/themes/wallpaper`, `/themes/ascii_scenes.js`) que o daemon
  não serve; agora usa `/appearance` e `/wallpaper/image`, com aliases no daemon
  para compatibilidade. O estado era salvo e o toast aparecia, mas nada mudava
  na tela.
- **Paletas / Personalizar / Wallpaper**: `set_custom`, `set_ascii_opts`,
  `set_wallpaper` e `save_wallpaper_data_url` implementados; uploads por data URL
  passam pela mesma validação de arquivo (MIME / 25 MB).
- **Modo de integração**: o shim do flake é detectado por `KORE_DESKTOP_ENTRY` /
  `KORE_DESKTOP_RUNTIME` e pelos perfis Nix, então a UI mostra “trocas ao vivo”
  em vez de “integre o Kore”.
- **Paridade nativa**: `data-color-scheme` acompanha o tema (como no app Kore
  Windows) e erros de API viram toast na aba de temas.
- **Testes**: 8 regressões cobrindo rotas, payload, upload, aliases e modo shim.

### Windows

- Nenhuma mudança; a implementação nativa permanece intacta.

## 1.1.0 — Linux/NixOS rootless

### Linux/NixOS

- **Sem `sudo` em nenhum passo**: instalação, daemon, autostart, lane e leak
  blocker rodam no usuário.
- **Leak blocker rootless**: o killswitch do Linux deixa de usar `iptables`,
  `xt_cgroup` e `systemd-run`. Com a flag ativa, o CLI roda em um network
  namespace de `bubblewrap` (`--unshare-net --unshare-pid`); o único caminho de
  saída é um relay UNIX → proxy local do Kore. Conexão direta falha com
  `ENETUNREACH` (fail-closed).
- **Fallback explícito**: `KORE_SANDBOX_FALLBACK=1` permite o modo apenas-proxy
  quando o sandbox não está disponível; sem ele, o lane recusa executar.
- **DNS configurável**: `KORE_SANDBOX_DNS=host|blocked`.
- **OpenCode Desktop via flake**: `github:numtide/llm-agents.nix#opencode2-desktop`
  com cache binário da Numtide. Python e dependências vêm do nixpkgs; nada de
  `pip` nem compilação.
- **Shim Electron simplificado**: um único template de loader
  (`src/kore_loader.js`) é usado pelo patch de `app.asar` e pelo shim; o
  launcher passa o wrapper oficial como entrypoint, preservando `PATH` e
  `XDG_DATA_DIRS`, sem `grep` de store paths.
- **Autostart estável**: o daemon prefere o wrapper `kore-daemon` do perfil
  (`~/.nix-profile/bin`, `/etc/profiles/per-user/...`,
  `/run/current-system/sw/bin`); o doctor avisa quando o `Exec=` aponta para um
  path transitório de `nix run`.
- **Correções de plataforma**: `creationflags` só no Windows (`tor_manager`,
  `account_pool`), `start_new_session` no Linux, mensagens do doctor sem
  comandos Windows, `KORE_OPENCODE_CLI` para ignorar shims do Kore.
- **Novos comandos**: `kore-lane` no flake e `KORE_DESKTOP_*`/`KORE_OPENCODE_CLI`
  exportados pelos wrappers.
- **Testes**: relay UNIX/TCP, bloqueio de egresso, killswitch rootless, lane,
  loader compartilhado, autostart XDG e preferência por wrapper estável.
- **Docs**: `docs/linux-nixos.md` com arquitetura, DNS, variáveis e
  troubleshooting.

### Windows

- Caminhos inalterados: `netsh`, registro, autostart e PyInstaller continuam
  iguais. O killswitch do Windows segue exigindo Administrador, como antes.

### Créditos

- Projeto Kore original: RyanNXZ9.
- Port Linux/NixOS v1.1.0 (base deste trabalho): Miguel B. P.
- O commit original `07ee3d70` e sua autoria foram preservados.
