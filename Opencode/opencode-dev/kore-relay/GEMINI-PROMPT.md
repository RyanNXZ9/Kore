# Tarefa: endurecer o relay de limite do Kore e arrumar a interface

Você é engenheiro sênior no fork Kore do OpenCode. Trabalhe no repo:

`C:\Users\Ryan\Documents\Work\Comp500\Kore\Opencode\opencode-dev`

Stack: Bun, TypeScript, SolidJS, Electron, Tailwind + tokens do design system. Leia os `AGENTS.md` de `packages/app` e `packages/desktop` antes de escrever código e siga-os (máquinas de estado, i18n, fontes, indicadores de loading, testes).

## Regras duras

- NUNCA reinicie o app Kore nem o processo do servidor. NUNCA rode `bun run pack` com o `Kore Dev.exe` aberto (`dist\desktop\app` fica travado e o pack quebra no meio).
- Não invente endpoint, offset, campo de struct ou string de i18n. O que não existir, marque `// FILL: <o que é> — <como obter>`.
- Sem placeholder, sem stub, sem "deixado como exercício". Termine a tarefa inteira.
- Não adicione dependência sem nomear em uma linha o motivo.
- Não introduza família de fonte literal; use os papéis do design system.
- Comente só o que o código não mostra.

## O que já existe e funciona

Relay standalone em `kore-relay/` (fora do workspace do Bun, roda com `bun kore-relay/src/index.ts`):

- `src/machine.ts`: máquina pura `idle | watching | handing | done | gave-up` com `transition(state, event)` retornando `{ state, effects }`. Eventos: `limit | baseline | rotated | settled | timeout | handoff | stop`. É testada em `test/machine.test.ts` (7 testes passando).
- `src/index.ts`: driver com fila de jobs, `/api/rotate` no daemon, poll de `/api/status`, orçamento (`--max-attempts`, `--rotate-timeout-ms`), stop file, SIGINT/SIGTERM.
- `src/daemon.ts`: cliente de `GET /api/status` (lê `network.public_ip`, `network.rotating`) e `POST /api/rotate`, header `X-Kore-Token`.
- `src/handoff.ts`: foco de janela Win32 via PowerShell + `SendKeys`, texto por arquivo temporário. `--handoff none|antigravity`, `--window-title <regex>`, `--dry-run`, `--no-submit`.
- `src/server.ts`: `POST /limit {reason, prompt?, token?}` → 202, `GET /status`, `POST /stop`, `GET /health`, CORS + preflight, bind 127.0.0.1:47821.
- Saída: 0 entregou, 2 desistiu, 3 uso inválido. `README.md` documenta flags.

Hook no app: `packages/app/src/kore/relay.ts` (`notifyKoreRelay(reason)`) chamado pelo detector `MutationObserver` em `packages/app/src/kore/background.tsx` (por volta da linha 190). Se o relay responde, ele é dono da rotação; se a conexão é recusada, cai em `triggerKoreAutoRotate` como antes.

Daemon Kore: porta 41990, token em `%LOCALAPPDATA%\Kore\run\daemon.token`, lido por `readDaemonToken()` em `packages/desktop/src/main/kore-bridge.ts`, que também expõe IPC `kore:get-token`, `kore:ensure-daemon`, `kore:fetch` para o renderer via `window.koreNative` (`packages/desktop/src/preload/index.ts`).

UI existente: `packages/app/src/settings/shell.tsx` registra a aba `kore`; `packages/app/src/kore/settings-kore.tsx` + `.css` já tem a seção "Rede & Limite" com status de rede e rotação.

Camada visual: `packages/app/src/kore/kore-bg.css` libera a cena ASCII como piso da janela (`[data-slot="shell"]` transparente, `.bg-v2-background-bg-base` a 20% de tinta, composer a 92% de `bg-layer-01`, scrim #000 0.15 no escuro e #fff 0.45 no claro). `DEFAULT_KORE_VISUAL.asciiOpacity` é 0.85 em `packages/app/src/kore/api.ts`, com migração de valores legados.

## Tarefa A — endurecer o relay

1. **Prompt real em vez de texto genérico.** Hoje o handoff entrega um prompt fixo com `{reason}`. Faça o hook capturar o trabalho pendente e mandar em `prompt` no `POST /limit`: primeiro tente o ponto onde o erro do provider nasce (runner de sessão, onde o input ainda está em mãos); só se não for viável sem refatorar, use o DOM — e nesse caso descubra os seletores reais no código, não invente. O relay deve usar o `job.prompt` quando não vazio e o template só como fallback.
2. **Ciclo de vida do processo pelo app.** O relay precisa poder ser iniciado/parado e observado sem terminal. Adicione IPC no main seguindo o padrão de `kore-bridge.ts` (handler em `registerKoreBridgeHandlers` ou arquivo próprio), tipo um `relay-bridge.ts`: spawn com `Bun`/node, detecção de porta ocupada, PID guardado, stop gracioso, restart, e leitura de status. Exponha via preload no mesmo objeto `window.koreNative`, tipado em `packages/desktop/src/preload/types.ts`. Se você julgar que o Bun não está garantido em runtime empacotado, detecte e reporte `relay_unavailable` em vez de falhar silenciosamente.
3. **Token e origem.** O relay hoje aceita token vindo do corpo do POST. Troque por segredo local: arquivo `%LOCALAPPDATA%\Kore\run\relay.token` gerado na primeira execução, exigido em header `X-Kore-Relay` para `POST /limit` e `POST /stop`; `GET /health` e `GET /status` podem ficar abertos no loopback. O app lê o arquivo pelo IPC. Mantenha o bind em 127.0.0.1 e valide `Origin` aceitando apenas `null`, `file://` e `http://localhost:*`.
4. **Orçamento com inteligência.** Dois 429 seguidos depois de duas rotações com IPs diferentes = provável limite de conta. Nesse caso pare cedo com `gave-up` e motivo distinto (`account-scoped`), em vez de gastar o orçamento inteiro. Adicione jitter no intervalo entre tentativas.
5. **Persistência e idempotência.** Grave o job em andamento em `%LOCALAPPDATA%\Kore\relay\state.json` (job id, fase, baseIp, attempt, deadline). No boot, se havia job em `handing` não confirmado, não repita o handoff às cegas: marque `gave-up` com motivo `crash-recovery` e logue. `job id` é a chave de dedupe.
6. **Log em arquivo.** Além do stdout, escreva `%LOCALAPPDATA%\Kore\logs\relay.log` com rotação simples (1 MB, 1 backup), nível por flag.
7. **Testes.** Estenda `test/machine.test.ts` para: `account-scoped` após duas rotações com IP novo, recuperação de crash, stop durante `handing`, e `prompt` presente no job. Teste o servidor (token exigido, origem recusada, preflight) sem mocks de domínio.

## Tarefa B — interface de controle (Settings → Kore)

Em `packages/app/src/kore/settings-kore.tsx`, dentro de "Rede & Limite" ou numa subseção "Relay de limite":

- Toggle "Ligar relay" (persistido em `KoreVisualConfig`, chave nova, com migração default desligado), campo de porta (default 47821), `maxAttempts` (1–20), `rotateTimeoutMs` (5–300 s), seletor de handoff `none | antigravity`, campo do título da janela, e toggle dry-run.
- Bloco de status ao vivo lendo `GET /status` a cada 2 s **somente com o painel visível** (pare o poll ao desmontar/ocultar): fase, job, tentativa, IP base, IP atual, fila. Fase vem de uma máquina de estado no renderer com `createStore`, não de vários sinais soltos.
- Botões Start / Stop / Restart do processo, e "Testar handoff" que roda em dry-run e mostra o texto que seria colado.
- Estados: relé desligado, subindo, ativo sem job, girando, entregue, desistiu (com motivo), relay ausente. Use `Loader` para subir/testar (não o `Spinner`), e nenhum salto de layout ao alternar estados.
- Copy em PT-BR no mesmo estilo do arquivo; se o arquivo já usa chave de i18n em algum ponto, siga a chave em vez de texto solto. Não introduza inglês hardcoded novo.
- Ajuste somente `settings-kore.css`/tokens existentes; nada de novos literais de cor fora dos tokens.

## Tarefa C — acabamento visual da cena

Corrija, com o app seguindo o tema atual dele:

1. Legibilidade: texto da sessão sobre a cena precisa manter contraste confortável sem trazer de volta o "lençol fosco". Ajuste a tinta dos painéis e do composer com `color-mix` e tokens, não com cinza fixo. Meça pelo menos três pontos: título da sessão, linha de mensagem e composer.
2. Menus, popovers, dropdowns e diálogos dentro de `[data-slot="shell"]` compartilham `bg-v2-background-bg-base` e ficaram translúcidos. Deixe-os opacos (ou 92%+) sem quebrar painel de página e composer, usando escopo explícito de slot (`[data-slot="session-chat-panel"]`, `[data-slot="home-panel"]`, `[data-slot="session-bottom-pane"]`, `[data-slot="menu-content"]` — confirme os nomes reais no código).
3. Esquema claro: scrim e tint precisam de valores próprios; verifique que o texto continua legível e que não há flash branco no load (o fundo inline do `<html>` deve continuar opaco).
4. Movimento: respeite `prefers-reduced-motion` também na cena (hoje o `KoreBackgroundLayer` só reduz o intervalo; avalie pausar de fato).
5. `packages/app/src/kore/ascii-engine.js` monta `font` de canvas com família literal (`"SF Mono", Menlo, ...`), violando a regra de fontes. Use a família do papel de código vinda das variáveis do app; se o canvas não alcançar a variável, leia o valor computado de `--v2-font-family-code` no mount e passe ao engine (sem literal).
6. Não mexa na virtualização nem no layout do timeline. Se tocar em código de sessão/timeline, rode antes `strobe bench packages/app/perf/<area>.bench.ts --base origin/dev --head .` conforme `packages/app/perf/README.md`.

## Verificação obrigatória antes de entregar

```powershell
# relay
cd kore-relay; bun test; bun check

# app
cd packages/app; bun typecheck; bun run lint:changed

# raiz
bun run check
```

- E2E do relay com daemon falso (Bun.serve stub em porta separada): sucesso (rotação + IP novo + handoff none → exit 0), janela ausente (exit 2), orçamento estourado (exit 2), token inválido (401), origem estranha (403).
- Não empacote com o app aberto. Deixe o build em `packages/desktop/dist/win-unpacked` e diga o comando de troca para `dist/desktop/app`, ou pare antes do pack e informe.
- Não afirme que compilou, rodou ou passou em teste sem ter rodado. Diga o que cada checagem cobre.

## Formato da entrega

1. Lista de arquivos tocados, com uma linha por arquivo e o motivo.
2. Código completo dos arquivos novos e diff dos alterados, sem omissão.
3. Contratos novos (endpoints, IPC, chaves de storage) numa tabela curta.
4. O que foi verificado e como; o que não foi e por quê.
5. O que ficou marcado `// FILL:` e o comando exato para preencher.

Não peça confirmação no meio. Não resuma o pedido de volta. Não ofereça alternativas: implemente a primeira leitura coerente e diga qual foi.
