# Mapa de divergências — fork local vs. projeto oficial (v1.0.9 → v1.0.15)

> Documento gerado em 2026-12-10 a partir do estado real do repositório.
> **Base comum:** `959040c0` (tag `v1.0.9`, autor RyanNXZ9, 2026-12-09 13:49 -0300).
> **Lado oficial:** `origin/main` = `35f2461a` (tag `v1.0.15`, autor RyanNXZ9, 2026-12-10).
> **Lado do fork (usuário):** `HEAD` = `1ec3eac5` (`feat/linux-nixos-rootless`, autor Miguel B. P.).
> Este documento descreve **somente o que o autor original mudou** e que, portanto, diverge do fork local. Mudanças exclusivas do fork são citadas apenas quando necessárias para explicar um conflito.

---

## 1. Como este mapa foi obtido (comandos reprodutíveis)

```bash
git fetch --all --prune
git merge-base HEAD origin/main                       # 959040c0
git log --format='%h|%an|%ad|%s' 959040c0..origin/main
git diff --stat 959040c0..origin/main
git diff --name-status 959040c0..origin/main
git diff 959040c0..origin/main > /tmp/official.patch
git apply --check --3way /tmp/official.patch          # quais arquivos conflitam
git merge-tree --write-tree --name-only HEAD origin/main
```

Nenhum arquivo do repositório foi alterado por estas verificações; o `git apply --check` não aplicou o patch (`git status --porcelain` permaneceu idêntico).

## 2. Resumo executivo

| Métrica | Valor observado |
|---|---|
| Commits oficiais novos | **7** (`4b75f3b5`, `5bdcf0f6`, `686e7bd2`, `e8c7eb2a`, `f7a9c3eb`, `845b7bf1`, `35f2461a`) |
| Período | 2026-12-09 → 2026-12-10 |
| Versões | v1.0.10, v1.0.11, v1.0.12, v1.0.13, v1.0.14, v1.0.15 + release `latest.json` |
| Arquivos tocados | **41** (34 modificados, 7 adicionados) |
| Volume | **4564 inserções / 529 remoções** |
| Arquivos também tocados pelo fork | **11** |
| Conflitos reais de merge 3-way | **7** |
| Arquivos oficiais aplicáveis limpo sobre o fork | **34** |

**Eixos temáticos do lado oficial:** (1) rotação de IP e proxy de saída `:41987`, (2) detecção de "paredes" de limite pelo banco do OpenCode, (3) resumo durável de conversas/pendências, (4) WARP embutido via `usque.exe` com relay fail-closed, (5) fallback de modelo, (6) ciclo de vida de plugins/hot-reload na UI Electron, (7) releases v1.0.10–v1.0.15.

**Eixos do fork que o oficial não tem:** portabilidade Linux/NixOS rootless, flake e shim Electron, paridade de temas, performance de runtime injetado. Nenhum desses arquivos foi tocado pelo oficial, com exceção dos 11 arquivos listados na §8.

## 3. Linha do tempo dos commits oficiais

| Versão | Commit | Data | Assunto (tradução/resumo) | Arquivos | Δ |
|---|---|---|---|---|---|
| v1.0.10 | `4b75f3b5` | 2026-12-09 | rotear `opencode-cli` pelo proxy de saída Kore `:41987` e reciclar CLI sem proxy; UI de plugins | 13 | +550/−168 |
| v1.0.11 | `5bdcf0f6` | 2026-12-09 | watcher de "paredes" no DB, rotação de IP verificada por proxy `:41987`, retomada durável de chats, guarda de porta estrangeira | 12 | +1026/−145 |
| v1.0.12 | `686e7bd2` | 2026-12-09 | evitar loop `503 ERR_PROXY_TUNNEL` quebrando usuários sem WARP | 3 | +120/−40 |
| v1.0.13 | `e8c7eb2a` | 2026-12-09 | auto-upgrade de daemon obsoleto, revive de workers, coalescência de rotações concorrentes, lock WARP compartilhado, fallback Tor | 13 | +671/−235 |
| v1.0.14 | `f7a9c3eb` | 2026-12-10 | priorizar WARP, corrigir bootstrap 100% do Tor, adicionar provider `xingchi` | 11 | +526/−110 |
| v1.0.15 | `845b7bf1` | 2026-12-10 | backend WARP embutido (`usque`) e memória durável por projeto | 14 | +1859/−19 |
| release | `35f2461a` | 2026-12-10 | atualizar `latest.json` para v1.0.15 | 1 | +5/−5 |

Todos os 7 commits são de `RyanNXZ9 <RyanNXZ9@users.noreply.github.com>` — ou seja, **todo o conteúdo desta seção é divergência em relação ao fork**, que termina na base v1.0.9.

## 4. Inventário completo de arquivos alterados pelo oficial

Δ = inserções/remoções acumuladas nos 7 commits (numstat). "Commits" = hashes abreviados que tocaram o arquivo.

| Arquivo | Δ | Commits |
|---|---|---|
| `assets/README.md` (novo) | +16/−0 | `845b7bf` |
| `assets/usque.sha256` (novo) | +1/−0 | `845b7bf` |
| `build_kore.ps1` | +16/−0 | `845b7bf` |
| `Kore.spec` | +4/−0 | `845b7bf` |
| `latest.json` | +30/−30 | todos os 7 |
| `version_info.txt` | +12/−12 | `845b7bf`, `f7a9c3e`, `e8c7eb2` |
| `Opencode/opencode-dev/kore-relay/src/daemon.ts` | +17/−5 | `5bdcf0f` |
| `…/packages/app/src/home/projects/view.tsx` | +15/−2 | `4b75f3b` |
| `…/packages/app/src/kore/api.ts` | +59/−15 | `5bdcf0f`, `e8c7eb2` |
| `…/packages/app/src/kore/background.tsx` | +3/−0 | `4b75f3b` |
| `…/packages/app/src/kore/plugin-host.css` | +52/−1 | `4b75f3b` |
| `…/packages/app/src/kore/plugin-host.tsx` | +48/−59 | `4b75f3b` |
| `…/packages/app/src/kore/relay.ts` | +26/−11 | `5bdcf0f`, `e8c7eb2` |
| `…/packages/app/src/kore/settings-kore.css` | +82/−3 | `4b75f3b` |
| `…/packages/app/src/kore/settings-kore.tsx` | +108/−64 | `4b75f3b`, `5bdcf0f` |
| `…/packages/app/src/kore/settings-plugins.tsx` | +17/−27 | `4b75f3b` |
| `…/packages/app/src/runtime/i18n/br.ts` | +1/−1 | `4b75f3b` |
| `…/packages/app/src/runtime/i18n/en.ts` | +1/−1 | `4b75f3b` |
| `…/packages/app/src/session/usage-exceeded-dialogs.tsx` | +1/−1 | `e8c7eb2` |
| `…/app/test-browser/kore-plugin-lifecycle.test.ts` (novo) | +58/−0 | `4b75f3b` |
| `…/packages/desktop/src/main/kore-bridge.ts` | +284/−26 | `4b75f3b`, `e8c7eb2`, `f7a9c3e` |
| `…/desktop/src/main/service/background-service.ts` | +72/−8 | `4b75f3b` |
| `src/auto_resume.py` | +40/−13 | `5bdcf0f` |
| `src/kore_common.py` | +13/−4 | `e8c7eb2`, `f7a9c3e`, `845b7bf` |
| `src/kore_daemon.py` | +60/−1 | `e8c7eb2`, `845b7bf` |
| `src/kore_network.py` | +605/−180 | `5bdcf0f`, `e8c7eb2`, `f7a9c3e` |
| `src/kore_ui_js.py` | +126/−3 | `845b7bf` |
| `src/model_fallback.py` | +23/−6 | `f7a9c3e` |
| `src/opennexus_gateway.py` | +56/−10 | `845b7bf` |
| `src/opennexus_memory.py` (novo) | +544/−0 | `845b7bf` |
| `src/ouc_common.py` | +161/−25 | `5bdcf0f`, `e8c7eb2`, `f7a9c3e` |
| `src/ouc_migrate.py` | +6/−6 | `e8c7eb2` |
| `src/proxy_chain.py` | +5/−4 | `f7a9c3e` |
| `src/tor_manager.py` | +115/−49 | `f7a9c3e` |
| `src/wall_watch.py` (novo) | +129/−0 | `5bdcf0f` |
| `src/warp_embedded.py` (novo) | +782/−0 | `845b7bf` |
| `src/warp_keeper.py` | +39/−0 | `5bdcf0f`, `845b7bf` |
| `src/zen_guard.py` | +374/−119 | `5bdcf0f`, `e8c7eb2`, `f7a9c3e` |
| `src/zen_proxy.py` | +61/−35 | `686e7bd`, `845b7bf` |
| `tests/test_kore.py` | +210/−0 | `845b7bf` |
| `tests/test_wall_rotation.py` (novo) | +485/−1 | `5bdcf0f`, `686e7bd`, `e8c7eb2`, `f7a9c3e` |

## 5. Arquivos e subsistemas inteiramente novos no oficial

### 5.1 `src/warp_embedded.py` (782 linhas) — backend WARP embutido

Backend Cloudflare WARP baseado no binário `usque.exe` empacotado, com relay HTTP local *fail-closed*, usado quando `warp-cli.exe` não está instalado (`src/warp_embedded.py:1`).

**Constantes / portas / caminhos**
- `_CREATE_NO_WINDOW = 0x08000000` no Windows, `0` nos demais SOs (`:20`); `_ROTATE_COOLDOWN_SECONDS = 20.0` (`:21`); `_CONNECT_HEADER_LIMIT = 8192` (`:22`); `_DOWN_BODY = b'{"error":"warp_embedded_down"}'` (`:23`).
- Estado global com `RLock`: `_LOCK`, `_RELAY_SERVER`, `_RELAY_THREAD`, `_RELAY_BOUND_PORT` (`:25-28`).
- `KORE_EMBED_RELAY_PORT` → `kore_common.EMBEDDED_RELAY_PORT`, padrão **41992** (`:43-50`, `kore_common.py:23`); `KORE_EMBED_USQUE_PORT` → `kore_common.EMBEDDED_USQUE_PORT`, padrão **41993** (`:53-60`, `kore_common.py:24`).
- Arquivos: `<RUN_DIR>/warp_embedded.json` (`:35-36`), `<RUN_DIR>/usque-config.json` (`:39-40`), `assets/usque.exe` + `assets/usque.sha256` resolvidos via `sys._MEIPASS/assets` no build congelado ou `<repo>/assets` em dev (`:63-66`).
- Settings: `warp_backend` = `auto|cli|embedded` (padrão `auto`, `kore_common.py:62`) e `warp_embedded_http2` (padrão `True`, `kore_common.py:63`, `warp_embedded.py:167-168`).

**API principal**
- `locate_binary() -> tuple[str, str]` (`:91-110`) — localiza `assets/usque.exe` e valida SHA-256; erros `binary_missing`, `sha256_invalid`, `binary_unreadable`, `sha256_mismatch`.
- `_resolve_backend()` (`:148-158`) — `auto` escolhe `cli` se `kore_common.find_warp_cli()` existir, senão `embedded`.
- `enabled()` (`:161-164`), `ready()` (`:550-560`), `ready_for_egress()` (`:563-565`), `status()` (`:568-591`), `start()` (`:594-684`), `stop()` (`:687-715`), `ensure()` (`:718-724`), `rotate()` (`:727-754`), `open_tunnel()` (`:757-782`).
- `start()`: registra via `usque.exe -c <cfg> register --accept-tos` (20 s), spawn `http-proxy -b 127.0.0.1 -p <porta> --always-reconnect [--http2]` com `win_job.assign()` (`:471-505`, `:508-535`), espera porta 10 s (`:179-187`) com fallback automático sem `--http2` (`:637-648`), grava PID/`create_time` via psutil (`:658-671`) e sobe o relay (`:673`).
- `stop()` recusa matar PID divergente (`pid_mismatch`, `:693-700`). `rotate()` aplica cooldown de 20 s, apaga `usque-config.json` e reinicia (`:727-754`).
- Relay `_make_relay_handler()` (`:296-414`): `do_CONNECT` (`:316-354`) e `_forward_http()` para GET/POST/PUT/DELETE/HEAD/PATCH/OPTIONS (`:356-412`); túnel bidirecional via `select` com timeout 30 s em `_pipe_sockets()` (`:244-281`); head HTTP limitado a 8192 bytes (`:284-293`); `502` + `warp_embedded_down` quando usque está fora (`:303-314`, `:323-326`, `:335-339`, `:368-371`).

**Integração**
- `kore_daemon.py:41` importa; status em `/api/status` (`:170`); `GET/POST /api/warp-embedded` com ações `start|stop|rotate|status` (`:175`, `:229-238`); `stop()` no shutdown (`:421`).
- `opennexus_gateway.py:251-253` usa `http://127.0.0.1:<EMBEDDED_RELAY_PORT>` como egress quando pronto; `:281-283` rotaciona antes do fallback `warp-cli`/`hop_once()`.
- `zen_proxy.py:866-868` abre o túnel embutido em `_open_upstream`; exceções viram evento `repair` (`:869-871`).
- `warp_keeper.py:327-342` (`_embedded_watch()`, tick 15 s) e `:401-406` chamam `ensure()` nos modos `warp`/`clean`.
- UI `kore_ui_js.py:420`, `:462-481` (cartão "WARP embutido", seletor `warp_backend`, switch HTTP/2, botões Iniciar/Parar/Rotacionar) e `:551-558` (`POST /api/warp-embedded`).

### 5.2 `src/opennexus_memory.py` (544 linhas) — memória durável por projeto

Armazena decisões/preferências por projeto e as injeta de forma idempotente como bloco `<learned_memory>` no gateway (`src/opennexus_memory.py:1`).

**Constantes / caminhos / settings**
- `MEMORY_BEGIN`/`MEMORY_END` = `<learned_memory>`/`</learned_memory>` (`:17-18`); regex de remoção (`:19-25`); `MAX_ENTRY_CHARS = 240` (`:27`), `MAX_BLOCK_CHARS = 1800` (`:28`), `_MAX_SCAN_BYTES = 65536` (`:29`), `_MAX_AUTOLEARN_PER_TURN = 5` (`:30`), `_MIN_AUTOLEARN_CHARS = 8` (`:31`), `_LOCK` (`:37`).
- `kore_common.MEMORY_DIR` = `<KORE_DIR>/memory` (`kore_common.py:41`), `index.json` (`:44-45`), arquivos `<memory>/<key>.json` com chave sanitizada para `[a-zA-Z0-9_-]` (até 32 chars, `:48-50`). Chave = `sha1(path.casefold())[:12]`, ou `global` quando vazia (`:61-68`).
- `memory_enabled=True`, `memory_autolearn=False`, `memory_max_entries=25` (1–200), `memory_max_injected=15` (1–100) (`kore_common.py:62-63`, `opennexus_memory.py:214-227`). `KORE_MEMORY_DEBUG=1` grava `<LANE_DIR>/memory_sample.txt` (`:89-96`).

**API principal**
- `project_from_payload()` (`:127-130`) extrai `(key, nome)` de `payload.metadata.directory` ou de mensagem system/developer com `Working directory:` (`:99-124`).
- `add()` (`:230-277`) — deduplica por `casefold` (atualiza `at`, `deduped=True`), limita entradas descartando as mais antigas (`_sort_entries()` `:152-156`), grava arquivo e índice atomicamente.
- `entries()` (`:280-284`), `delete()` (`:287-297`), `clear()` (`:300-322`, `None` limpa todos).
- `_render_with_count()` (`:325-359`) respeita `max_chars` sem cortar linhas e incrementa `hits`; `render()` (`:362-365`).
- `apply_with_meta()` (`:368-404`) remove blocos antigos e insere um único bloco, criando mensagem system se necessário; `apply()` (`:407-410`).
- `consume()` (`:427-488`) captura `#memoria:`/`#memory:` da última mensagem do usuário (string ou lista de partes `text`), remove as diretivas, salva com `source="directive"` e **não muta** o payload original; meta retorna `key, project, path, captured, injected`.
- `capture_autolearn()` (`:491-516`) extrai até 5 tags `<memory>` com ≥ 8 chars em respostas não-streaming (`source="autolearn"`).
- `listing()` (`:519-544`) — índice de projetos ordenado por `updated`, detalhe do projeto ativo e `max_entries`.

**Integração**
- `opennexus_gateway.py:31` importa; `_prepare_payload()` (`:436`) chama `consume()` (`:444`), `project_from_payload()` (`:445`), `entries()` + `apply_with_meta()` (`:450-451`), debug (`:456`); `capture_autolearn()` na resposta não-streaming (`:656`).
- `kore_daemon.py:36` importa; `GET /api/memory` → `listing()` (`:178`); `POST /api/memory` com `add|delete|clear_project|clear_all` (`:246-259`).
- UI: switches `memory_enabled`/`memory_autolearn` (`kore_ui_js.py:514`), formulário e botões de exclusão/limpeza (`:565-581`), carga via `GET /api/memory` (`:910`).

### 5.3 `src/wall_watch.py` (129 linhas) — detecção de "paredes" de limite free

Observador SQLite **somente leitura** das mensagens de sessão do OpenCode para detectar `provider.free-limit` / `Free usage limit` (`src/wall_watch.py:1`).

- `DEFAULT_LOOKBACK_SECONDS = 30 * 60` (`:12`); `_WALL_QUERY` (`:13-23`) filtra `session_message` por `LIKE '%provider.free-limit%'`, `LIKE '%Free usage limit%'` ou `type='idle'` + `"outcome":"failed"`.
- `_is_free_limit_row()` (`:26-42`) confirma semanticamente mensagens `idle` via `error.type`/`error.message`; `_ignored_test_sessions()` (`:45-50`) usa `ip_probe.test_chats()`.
- `poll_db_walls(state, *, db_path=None, lookback_seconds=1800, now_ms=None, ignore_sessions=None) -> tuple[bool, list[str], int]` (`:53-60`): abre `file:<path>?mode=ro` com timeout 3 s (`:80-85`), deduplica por sessão em `state["wall_seen_sessions"]` (máx. 200, `:121-125`), atualiza `state["wall_seen_ms"]`/`state["last_wall_at"]` (`:120`, `:126-127`), silencioso em `sqlite3.Error` (`:86-87`).
- Integração: `zen_guard.py:21` importa; `zen_guard.py:2089` chama `poll_db_walls(state)` e combina com detecção por log em `:2090-2093` (`wall_source = "db" if wall_db else "log"`).

### 5.4 `tests/test_wall_rotation.py` (484 linhas) — 12 regressões

| Teste | Linha | Cobertura |
|---|---|---|
| `test_wall_watch_detects_db_without_log_and_ignores_test_chats` | `:32` | detecção só por DB; ignora `ses_probe_ignored`; não re-dispara |
| `test_rotate_same_ip_does_not_bump_or_resume` | `:84` | mesmo IP não faz bump nem retomada; `last_rotate_ok=False` |
| `test_rotate_new_ip_validates_proxy_and_resumes_all_pending` | `:119` | novo IP validado por `trace_service_proxy`; retoma 5 sessões pendentes |
| `test_durable_resume_retries_after_crash_until_confirmed` | `:175` | reenvio pós-crash e remoção de `pending` só após confirmação |
| `test_clear_opencode_free_limit_globs_dev_profile` | `:220` | limpa `free-limit` em `ai.opencode.desktop(.dev)` e `com.kore.desktop` |
| `test_foreign_proxy_owner_detection_blocks_fake_rotation` | `:238` | bloqueia rotação com proxy de dono estrangeiro (`proxy_foreign_owner.pid`) |
| `test_dead_worker_with_fresh_heartbeat_is_not_reported_alive` | `:258` | heartbeat recente não prova worker vivo; `is_own_path()` rejeita CLI alheio |
| `test_concurrent_rotate_now_coalesces_without_http_400` | `:273` | duas rotações concorrentes → ambas `ok=True`, apenas 1 `hop_once()` |
| `test_zen_proxy_direct_fallback_when_warp_not_installed` | `:342` | sem WARP e sem `OUC_STRICT_PROXY`, conecta direto em `opencode.ai:443` |
| `test_zen_proxy_strict_mode_blocks_when_warp_down` | `:379` | `OUC_STRICT_PROXY=1` → `NoRealIpError` |
| `test_rotate_now_blacklists_burned_prefix_and_escalates_new_reg` | `:404` | prefixo `/64` queimado entra na blacklist; 2ª tentativa com `force_new_reg=True` |
| `test_model_fallback_updates_kore_drafts_sqlite` | `:462` | `set_session_model()` altera `workspace:model-selection` em `drafts.sqlite` |

### 5.5 `kore-plugin-lifecycle.test.ts` (58 linhas) — 1 caso

`test("only installed and enabled plugins execute and keep their panels", …)` (`:4`) — com mock de `window.koreNative` (`:11-28`), verifica: script não executa e não registra painel antes de instalar/ativar (`:31-33`); após `installed=true, enabled=true` executa 1 vez e registra painel (`:34-38`); `syncKorePlugins(true)` não reexecuta (`:39-40`); desativar remove painel (`:41-43`); reativar executa novamente (`:44-47`); desinstalar remove painel (`:48-50`); **nenhuma** chamada a `/api/plugins/installed` (`:51`); cleanup restaura globals (`:52-57`). Depende da exportação `registeredPanels` em `plugin-host.tsx:38`.

### 5.6 `assets/README.md`, `assets/usque.sha256` e build/release

- `assets/README.md:1-16` — origem upstream `https://github.com/Diniboy1123/usque` (`:5`), release `v4.2.1` (`:6`), zip `usque_4.2.1_windows_amd64.zip` com checksum upstream `f6f7f0a1a2bc9bcc15cf563ec1f892d00690a92c086b23ed3211b802209099e7` (`:7`), binário `assets/usque.exe` com 13.038.080 bytes (`:8`), checksum local `122f2e40208e81bb814fcb4be4fbbbdc9246860f1f3784f72ae4512b97667e91` (`:9`), subcomandos `register --accept-tos` (`:13`) e `http-proxy -b 127.0.0.1 -p <porta> --always-reconnect [--http2]` (`:14`), validação de SHA tanto no build quanto no spawn (`:16`).
- `assets/usque.sha256:1` — `122f2e40208e81bb814fcb4be4fbbbdc9246860f1f3784f72ae4512b97667e91  usque.exe`.
- **Fato observado:** `git ls-tree origin/main assets/` contém apenas `README.md` e `usque.sha256`; `assets/usque.exe` **não está versionado** e precisa ser provisionado no diretório de build — `build_kore.ps1:29-31` falha explicitamente se ausente.
- `Kore.spec:9-12` — novo loop que empacota `usque.exe` + `usque.sha256` em `assets/` no bundle PyInstaller, se existirem.
- `build_kore.ps1:26-41` — define `$usqueBin`/`$usqueSha` (`:27-28`), `throw` se ausentes (`:29-34`), extrai o hash do `.sha256` (`:35`), compara com `Get-FileHash -Algorithm SHA256` (`:36-38`), `throw` se divergir (`:38-39`), imprime `USQUE_OK: ...` (`:40`). Executa **antes** da checagem de dependências (`:42`).
- `version_info.txt`: `filevers`/`prodvers` de `(1, 0, 1, 0)` → `(1, 0, 15, 0)`; `FileVersion`/`ProductVersion` de `1.0.1.0` → `1.0.15.0` (linhas 4-5, 20, 24). Demais campos inalterados. `kore_common.py:18` também sincroniza `VERSION` de `1.0.1` para `1.0.15`.
- `latest.json`:

| Campo | v1.0.9 (base) | v1.0.15 (oficial) |
|---|---|---|
| `url` | `…/v1.0.9/Kore-Setup-x64.exe` | `…/v1.0.15/KoreSetup.exe` |
| `version` | `1.0.9` | `1.0.15` |
| `published_at` | `2026-12-09T16:49:43Z` | `2026-12-10T16:20:00Z` |
| `sha256` | `167f92c632c9459ec7fc6a4b4f8ec6596ab7982596f2df119e58028d4b9f0968` | `847788cb6d93aedef38b0b472106ef9834dce84e00b0df96db6d6c133b3c4939` |
| `notes` | hub "Seus Plugins", SDK `window.KorePlugins`, hot-reload | WARP embutido (usque v4.2.1, SHA-256, relay fail-closed `:41992`/`:41993`), backend `auto/cli/embedded`, fallback determinístico, memória durável `<learned_memory>` via `#memoria:` e painel na UI |

### 5.7 `tests/test_kore.py` (+210 linhas, 12 casos)

Imports novos: `opennexus_memory` (`:28`) e `warp_embedded` (`:31`); helpers `_isolate_memory()` (`:273-277`) e `_free_local_port()` (`:390-395`).

`test_memory_dedupe_spaces_and_case` (`:278`), `test_memory_cap_drops_oldest` (`:287`), `test_memory_render_respects_max_block_chars_on_line_boundary` (`:300`), `test_memory_project_from_payload_working_directory` (`:320`), `test_memory_apply_idempotent` (`:330`), `test_memory_apply_does_not_alter_user_messages` (`:345`), `test_memory_consume_directive_without_mutating_original` (`:361`), `test_memory_project_isolation` (`:382`), `test_warp_embedded_status_without_binary` (`:398`), `test_warp_embedded_open_tunnel_fails_when_relay_down` (`:409`), `test_warp_embedded_relay_returns_502_when_usque_down` (`:416`), `test_warp_embedded_stop_refuses_foreign_pid_mismatch` (`:456`).

### 5.8 Índice de configurações e portas novas (oficial)

| Item | Valor | Onde |
|---|---|---|
| `warp_backend` | `auto` (CLI se instalado, senão embutido) | `kore_common.py:62`, `warp_embedded.py:148-158` |
| `warp_embedded_http2` | `True` | `kore_common.py:63`, `warp_embedded.py:167-168` |
| `memory_enabled` / `memory_autolearn` | `True` / `False` | `kore_common.py:62-63` |
| `memory_max_entries` / `memory_max_injected` | `25` / `15` | `opennexus_memory.py:214-227` |
| `KORE_EMBED_RELAY_PORT` / `KORE_EMBED_USQUE_PORT` | `41992` / `41993` | `kore_common.py:23-24`, `warp_embedded.py:43-60` |
| `KORE_MEMORY_DEBUG` | `1` → grava `memory_sample.txt` | `opennexus_memory.py:89-96` |
| `OUC_STRICT_PROXY` | `1` → fail-closed em `_open_warp_direct` | `tests/test_wall_rotation.py:379-401` |

> **Inferência explícita:** a cadeia `wall_watch` (DB) → `zen_guard` (detecção/rotação) → `warp_embedded`/`zen_proxy` (egress) → `opennexus_memory` (contexto no gateway) forma o ciclo "detectar limite → rotacionar IP → retomar chats com memória persistida". Essa leitura é inferida dos pontos de chamada listados; não há documento no código que a declare.

---

## 6. Mudanças por versão — backend Python

Convenção: `arquivo:linha` refere-se ao conteúdo final em `origin/main`. `[inferência]` marca motivo/intenção deduzido do código, não escrito na mensagem do commit.

### 6.1 v1.0.10 (`4b75f3b5`) — nenhuma mudança Python

O commit só tocou TypeScript/CSS/i18n/`latest.json`. A rotação do CLI pela proxy `:41987` foi implementada na camada Electron (§7.1); a validação no backend só aparece no v1.0.11.

### 6.2 v1.0.11 (`5bdcf0f6`) — watcher de DB, rotação verificada, retomada durável

**1. Watcher de "muros" no SQLite do OpenCode** — arquivo novo `src/wall_watch.py` (detalhes na §5.3); ligado em `zen_guard.py:21` e no loop principal (`:2088-2096`): `wall_db, sessions_db, _ = wall_watch.poll_db_walls(state)`, combinado com a detecção por log (`wall = wall_db or wall_log`, sessões deduplicadas) e gravando `last_wall_at`.

**2. Rotação verificada pela proxy `:41987`**
- Nova `trace_service_proxy(timeout=6.0, port=None)` em `ouc_common.py:770` — usa `curl -x http://127.0.0.1:<SERVICE_PROXY_PORT>` sobre `_TRACE_ENDPOINTS`, devolve `{"ip", "warp", "colo", "path": "service-proxy"}` ou `{}` se a proxy não responder. `SERVICE_PROXY_PORT = int(os.environ.get("OUC_SERVICE_PROXY_PORT", "41987"))` (`ouc_common.py:93`).
- `kore_network.py:54-56`: `HEARTBEAT_MAX_AGE = 90.0`, `MAX_ROTATE_ATTEMPTS = 8`, `MAX_ROTATE_TOTAL_SECONDS = 120.0`.
- `rotate_now()` troca a verificação direta por `before_trace`/`after_trace` na proxy; Tor só é aceito se o IP mudou; custom reporta `old_ip -> ip`; WARP faz até 8 tentativas com `hop_once(..., max_reg_tries=2)`, exigindo `warp in ("on","plus")`, `/64` diferente e fora da blacklist (`burnt_until`), com `fail_reason` em `"proxy-down"`, `"leak"`, `"same"`, `"blacklist"`, `"timeout"`. Padrão replicado no guard:
  ```python
  if proxy_warp not in ("on", "plus"):
      fail_reason = f"leak (warp={proxy_warp or 'off'} no proxy :{SERVICE_PROXY_PORT})"
  ```
- Estado exposto em `status()`: `verified_ip`, `verified_by`, `public_ip` (prioriza o IP verificado), `day_hops`, `last_error`, `last_wall_at`, `last_rotate_ok`, `pending_chats`, `proxy_owner`, `proxy_foreign_owner` (`kore_network.py:435-470`; campos em `__init__`, `:289-295`).
- `zen_guard._rotate(..., wall_source="db", wall_sessions=None)` (`zen_guard.py:1246-1252`) usa `trace_service_proxy()` antes/depois, grava `verified_ip`/`verified_by="service-proxy"`/`last_rotate_ok`/`last_error` e registra incidentes via `_log_wall_incident()` (`:442-457`, `:1494`, `:1508`, `:1536`).

**3. Guardião de porta estrangeira e workers**
- `_find_tcp_listener_owner()` inclui `exe` e `cmdline` até 200 chars (`kore_network.py:132`).
- `_is_our_proxy_owner()` (`:158`) reconhece apenas executáveis do próprio Kore (`%LOCALAPPDATA%\Kore`, `Programs\Kore`, `kore.exe`/`koresetup.exe` com `--worker keeper`, ou `python ... warp_keeper.py`); `_foreign_proxy_owner()` (`:180`) detecta outra cópia em `:41987`.
- `_worker_running("keeper")` retorna `False` com dono estrangeiro e loga no máximo 1×/60 s via `_PORT_WARN_CACHE` (`kore_network.py:89`, `:194-207`); `HEARTBEAT_MAX_AGE` substitui o limite fixo de 25 s; mutex passa a contar como prova de vida.
- `ensure_workers_running()` não duplica worker se `is_mutex_held(_worker_mutex_name(role))` (`:190`, `:237`).
- Correção ctypes: `acquire_mutex()`/`is_mutex_held()` usam `ctypes.WinDLL("kernel32", use_last_error=True)`, definem `argtypes`/`restype` e leem `ctypes.get_last_error()` em vez de `kernel32.GetLastError()` (`ouc_common.py:983`, `:1016`). `[inferência]` evitar `ValueError` com ponteiros de 64 bits e erro trocado entre chamadas.

**4. Retomada durável e multichat**
- `RESUME_BATCH` de `1` → `0` = retomar **todos** os chats pendentes; override por `app_settings.json["resume_batch"]` via `_resume_batch_limit()` (`zen_guard.py:424-440`). `[inferência]` corrige chats que ficavam sem resposta.
- `_record_resume_dispatched()` grava `resume_attempts[sid] = {count, last_at, since_ms}` (`:459`); `_retry_pending_resumes()` confirma chegada com `continue_arrived(sid, since_ms)` e reenvia com `_RESUME_BACKOFF = (15, 30, 60, 120)` e `_MAX_RESUME_RETRIES = 4` (`:425-428`, `:472-540`).
- `_dispatch_auto_resume_sync()` roda em thread com `_RESUME_LOCK` não-bloqueante para não travar o polling (`:544-636`); mantém `clear_opencode_free_limit()`, `_test_ip_first()`, fallback de modelo e espera 2 s (antes 3 s) pela queda dos túneis antigos.
- `auto_resume.clear_opencode_free_limit(extra_roots=None)` (`auto_resume.py:43`) varre `ai.opencode.desktop*` **e** `com.kore.desktop*` em `%APPDATA%` e `~/.config`, mais `~/.local/share/opencode/drafts.sqlite`; deduplica, `timeout=2.0`, fecha conexão em `finally`; `DELETE FROM state WHERE key IN ('free-limit','go-upsell') OR ...` com `max(0, rowcount)`.
- `warp_keeper.py:39` `HEARTBEAT_SECONDS = 5.0` e `_heartbeat_loop()` (`:50`) em thread separada do tick de 45 s, iniciada em `main()` (`:355`). `[inferência]` watchdog do daemon precisava de heartbeat mais fresco.

### 6.3 v1.0.12 (`686e7bd2`) — fim do loop 503 para usuários sem WARP

Só `src/zen_proxy.py` (mais `latest.json` e testes):
- `NO_REAL_IP_REASON` e `_friendly_reason()` trocam mensagens "opennexus: …" por PT-BR: `"Kore: WARP indisponivel no momento — conecte o Cloudflare WARP ou mude para Tor em Configuracoes > Kore"` (`zen_proxy.py:568`) e `"Kore: nao foi possivel conectar a {host} …"` (`:577-588`); modo estrito acrescenta aviso.
- `_open_warp_direct()` (`:729`), ramo `isolated` reescrito:
  - `find_warp_cli()` decide se há WARP; com WARP instalado e host do OpenCode, `warp_state.get(wait_if_rotating=True)` **espera rotação em curso** em vez de falhar 503 imediatamente.
  - Mantém 3 tentativas no SOCKS5 `:40000` (10 s para hosts OpenCode); em falha **desce para TUN/Tor/direto**, com log 1×/60 s (`_last_err_log["warp_40000_fallback"]`, `:772`) e 1×/300 s quando WARP não está instalado (`"warp_not_installed"`, `:783`).
  - **Removidas** a checagem `warp_path_leaking()` no ramo isolado e a barreira que lançava `NoRealIpError` com adaptador WARP fora e Tor parado. Agora `NoRealIpError`/`ConnectionRefusedError` só ocorrem com `_is_strict()` (`:573`, ramo final `:829+`). `[inferência]` era esse fail-closed que gerava o loop de 503; a exceção vale apenas se o usuário ativou modo estrito.
- **Divergência textual observada:** o docstring de `NoRealIpError` (`:564-565`) permanece com a redação antiga ("Never fall back to a direct connection"), sem defender mais o comportamento real.

### 6.4 v1.0.13 (`e8c7eb2a`) — daemon atualizável, lock compartilhado, coalescência

- `kore_common.py:18`: `VERSION = "1.0.13"` (era `1.0.1` desde antes — correção de versão desatualizada).
- Daemon: `/api/rotate` aceita `reason` e `session_id` (alias `sessionId`) e repassa a `rotate_now` (`kore_daemon.py:212-217`); novo `POST /api/shutdown` encerra em thread própria com mensagem `"Encerrando daemon Kore para atualização."` (`:218-224`). `[inferência]` suporte ao auto-upgrade feito pelo Electron (§7.4).
- **Lock entre processos**: `MUTEX_ROTATE = "Kore-Rotate"` (`ouc_common.py:86`) e `rotate_lock_ctx(timeout=135.0)` (`:1051`) — contextmanager com `CreateMutexW`, `WaitForSingleObject`, `ReleaseMutex`; cede `waited` quando esperou ≥ 0,35 s; no-op em não-Windows. Usado por `kore_network.py:662` e `zen_guard.py:1394`, impedindo que daemon e guard rodem `warp-cli` simultaneamente; se o par já rotacionou, basta `trace_service_proxy()` para adotar o novo IP (`:673-682`, `:1395-1402`).
- **`rotate_now` reescrito** (`kore_network.py:614+`): assinatura `rotate_now(reason="", session_id="")`; `self._rotate_cond = threading.Condition(self._lock)` (`:281`) faz **coalescência** — `wait(timeout=130.0)` devolve `self._last_rotate_result` em vez de HTTP 400; `finally` publica resultado e `notify_all()` (`:866+`). `ensure_workers_running()` no início e porta `:41987` com até 6 s para abrir. `start()` cria `_worker_watchdog_loop()` (5 s) para reviver workers (`:298-312`); `stop()` seta `_stopping` (`:314`).
- `_worker_running()`: heartbeat deixou de ser fonte de verdade — mutex nomeado passa a ser; se `:41987` tem dono nosso, retorna `True` imediatamente (`:204-235`). `[inferência]` heartbeats órfãos geravam "worker vivo" falso.
- **Fallback Tor**: `_fallback_to_tor_rotation(old_ip)` (`:579`) respeita `app_settings.json["auto_tor"]` (default `True`), baixa Tor se necessário, `proxy_chain.switch_to_tor(wait=True)`, `rotate_tor_circuit()` e confirma IP via proxy em até 3 tentativas; chamado quando `warp-cli` está ausente e quando toda tentativa WARP falha (`:745`, `:838`). `_trigger_limit_resume(session_id, reason)` (`:546`) grava chat em `state["pending"]` + `last_wall_at` no `GUARD_STATE_FILE`, escreve `GUARD_DIR/"kick"` e dispara `resume_active_session()` após 1,5 s em thread.
- Recuperação WARP: `max_reg_tries=3`; se **todos** os `/64` candidatos estavam na blacklist, reutiliza o último (`burnt_candidate`) em vez de parar o usuário (`:834-836`).
- `zen_guard`: `POLL_SECONDS` 10 → 3 (`:49`); loop com sleeps de 1 s que quebram ao ver `KICK_FILE`/`RESCUE_FILE` (`:2032+`); `_auto_tor()` quando `warp-cli` não existe (`:1366-1369`); usa `rotate_lock_ctx` com detecção de par.
- `ouc_common.is_own_path()` (`:164`) reescrito: só considera próprios arquivos dentro de `DEST_DIR` (ou marcas legadas/`opennexus-infinite`), **exclui explicitamente** `opencode-cli*`; `_OPENCODE_CANDIDATES` ganha `Programs\Kore\resources\opencode-cli.exe` e `Programs\Kore Dev\...`; `find_opencode_cli()` varre `com.kore.desktop*` **e** `ai.opencode.desktop*` (`:99`, `:232-260`).
- `ouc_migrate.py`: troca marcadores `tokencode-*` por `opennexus-*` em `normalize_renderer()`, `has_legacy_renderer()`, `has_legacy_banner()`, `normalize_banner()` — alinhamento de branding.

### 6.5 v1.0.14 (`f7a9c3eb`) — prioridade WARP, bootstrap 100% do Tor, fallback de modelo

- `kore_common.py:18`: `VERSION = "1.0.14"`.
- `zen_guard.py:49-58`: `COOLDOWN_SECONDS 75→12`, `FAILED_HOPS_MAX 6→10`, `HUNT_GAP_SECONDS 12→6`, `BACKOFF_SECONDS 180→45`. `[inferência]` dar mais chances ao WARP antes de desistir.
- **Estado compartilhado**: `_sync_external_state()` (`:159`) mescla `blacklist`/`burnt_until` (só entradas futuras, limitadas a `BLACKLIST_MAX`), `last_ok_hop`, `hops`, `day_hops`, `current`, `verified_ip/by`, `last_rotate_ok`, `last_error` e `pending` vindos do `GUARD_STATE_FILE` escrito pelo daemon; `_save_state()` passa a gravar via `.tmp` + `os.replace()` (`:198-207`); sync no topo de cada iteração (`:2055`). `[inferência]` evitar sobrescrita mútua daemon/guard.
- **Rotação WARP agressiva**: 7 endpoints alternados (`162.159.192.1:2408`, `188.114.96.1:2408`, `162.159.193.5:2408`, `188.114.98.1:2408`, `162.159.195.1:2408`, `162.159.192.1:500`, `188.114.96.1:4500`) em `zen_guard.py:1405-1412` e `kore_network.py:772-779`; `rapid_rewall` (≤ `REWALL_SECONDS=180` desde `last_ok_hop`) ou `attempt >= 2` força `force_new_reg=True` + `alt_endpoint` (`:1415-1426`, `kore_network.py:762-793`).
- `hop_once(warp_bin, max_reg_tries=3, force_new_reg=False, alt_endpoint="")` (`ouc_common.py:1158`) e `_hop_once_inner()` (`:1176`): modo "fresh reg" executa `registration delete` + `registration new` (até `max_reg_tries`, aceita "already"), `endpoint set/reset`, `rotate-keys`, `apply_warp_mode(scope)` e `connect`; modo rápido mantém `rotate-keys` + endpoint + `apply_warp_mode` antes do `connect`. `[inferência]` `/64` grudado ao keypair antigo só se libera com renovação completa.
- `model_fallback.py`: `_DRAFTS` fixo substituído por `_draft_db_paths()` (`:40`), que varre `com.kore.desktop*` e `ai.opencode.desktop*` em `%APPDATA%` e `~/.config` (`:161`); descoberta de modelos agora roda `oc models --standalone` (`:96`). **Lacuna observada:** ao contrário de `auto_resume`, `_draft_db_paths()` não inclui `~/.local/share/opencode/drafts.sqlite`.
- **Tor 100% bootstrap** (`tor_manager.py`): `_TOR_START_LOCK`, `_LAST_NEWNYM_AT` (`:34-35`), `_find_geoip_files()` (`:38`) passa `--GeoIPFile`/`--GeoIPv6File`; `is_tor_bootstrapped()` (`:58`) consulta `GETINFO status/bootstrap-phase` e exige `PROGRESS >= 100` (exceções para 9150 e Tor externo sem controle); `start_portable_tor()` (`:231`) usa lock e espera **40 s** pelo 100% (antes 25 s só pela porta 9050); `signal_tor_newnym()` (`:319`) aguarda rate-limit de 10,2 s e só atualiza `_LAST_NEWNYM_AT` após resposta `250`; timeout de controle 1,2 → 1,5 s. `proxy_chain.open_multi_egress_upstream()` (`:359-375`) checa bootstrap **antes** de `start_portable_tor()` e sobe timeout do túnel SOCKS 10 → 20 s.
- `kore_network`: `_record_hop()` zera `backoff_until`, controla `day_key`/`day_hops` por `next_free_reset()`, grava `verified_*`, `last_rotate_ok`, `last_error` (`:328-348`); novo `_blacklist_burned_ip(addr)` (`:351`) queima o `/64` (ou IPv4) até o próximo reset diário. `set_mode("tor")` (`:482-522`) deixou de alternar modo antes do bootstrap: cria `_start_tor_bootstrap_and_switch_async()` (`:524`) e responde `{"ok": True, "tor_downloading": True, ...}` com "aguardando 100% bootstrap", mantendo WARP servindo o tráfego nesse meio tempo. `[inferência]`
- O provedor `xingchi` da mensagem do commit está em TypeScript e `latest.json` — **não** há mudança Python de provedor.

### 6.6 v1.0.15 (`845b7bf1`) — backend WARP embutido e memória por projeto

Detalhamento dos arquivos novos e do build na §5. Síntese das integrações:
- `kore_common.py`: `VERSION = "1.0.15"` (`:18`), `EMBEDDED_RELAY_PORT` (41992) e `EMBEDDED_USQUE_PORT` (41993) (`:23-24`), `MEMORY_DIR = KORE_DIR / "memory"` (`:41`) incluído em `ensure_dirs()` (`:77`), novas chaves em `DEFAULT_SETTINGS` (`:62-67`): `warp_backend`, `warp_embedded_http2`, `memory_enabled`, `memory_autolearn`, `memory_max_entries`, `memory_max_injected`.
- Registro/processo: `_ensure_registered()` (`warp_embedded.py:471`) roda `usque.exe -c run/usque-config.json register --accept-tos` (20 s); `_spawn_usque()` (`:508`) roda `http-proxy -b 127.0.0.1 -p 41993 --always-reconnect [--http2]` com `win_job.assign(proc)`. Se a porta não abrir em 10 s com `--http2`, `start()` (`:594`) mata e repete sem HTTP/2 (`http2_fallback`, `:639-648`). PID + `create_time` em `run/warp_embedded.json`; `_inspect_tracked_usque()` (`:190`) classifica `alive|dead|mismatch` e `stop()` (`:687`) recusa matar PID divergente.
- Relay fail-closed: `_start_relay_server()` (`:422`) sobe `ThreadingHTTPServer` em `127.0.0.1:41992`, só reutiliza a porta se o dono for o próprio Kore (`_is_our_relay_owner`, `:223`); `do_CONNECT()` (`:316`) devolve `502 {"error":"warp_embedded_down"}` se usque não responde; `_pipe_sockets()` (`:244`) usa `select` com timeout 30 s.
- API: `ready()` (`:550`), `ready_for_egress()` (`:563`, exige modo `warp|clean`), `status()` (`:568`, nunca expõe o config), `ensure()` (`:718`), `rotate()` (`:727`, cooldown 20 s + apaga `usque-config.json` → novo registro = nova identidade), `open_tunnel()` (`:757`).
- Integração: `zen_proxy._open_upstream()` (`zen_proxy.py:853`) consulta `warp_embedded.ready_for_egress()` antes do relay/proxy_chain e usa `open_tunnel()` (`:866-868`); `opennexus_gateway._active_proxy_url()` devolve `http://127.0.0.1:41992` quando pronto (`:251-253`) e `_rotate_egress()` chama `warp_embedded.rotate()` (`:281-291`); `warp_keeper._embedded_watch()` (`:324`) chama `ensure()` a cada 15 s em modo `warp|clean`, iniciado em `main()` (`:364`) e reforçado no tick (`:401-406`); `run_daemon()` chama `warp_embedded.stop()` no `finally` (`kore_daemon.py:421`).
- Daemon: `/api/status` inclui `"warp_embedded": warp_embedded.status()` (`:159-171`); `GET /api/warp-embedded` exige token e `GET /api/memory` (`:172-178`); `POST /api/warp-embedded` com `start|stop|rotate|status` (`:226-238`); `POST /api/memory` com `add|delete (índice)|clear_project|clear_all` (`:240-258`). Ações inválidas retornam 400.
- Memória: `apply_with_meta()` (`opennexus_memory.py:368`) remove blocos antigos e insere `<learned_memory>` em system/developer; `consume()` (`:427`) captura `#memoria:`/`#memory:` da última mensagem do usuário, remove do payload e salva como `source="directive"`; `capture_autolearn()` (`:491`) extrai até 5 tags `<memory>` em respostas não-streaming. `opennexus_gateway._prepare_payload()` (`:436`) passa a devolver `(payload, meta)` e envia cabeçalho `X-Kore-Memory: project=...; captured=N; injected=N` em SSE (`:635`) e resposta normal (`:669`).

### 6.7 v1.0.15 release (`35f2461a`)

Apenas `latest.json` — nenhuma alteração Python.

### 6.8 Índice rápido dos fluxos no estado final (oficial)

- **Rotação verificada :41987**: `trace_service_proxy` (`ouc_common.py:770`), `KoreNetworkEngine.rotate_now` (`kore_network.py:614`), `zen_guard._rotate` (`zen_guard.py:1246`), lock cruzado `rotate_lock_ctx` (`ouc_common.py:1051`).
- **WARP**: `hop_once`/`_hop_once_inner` (`ouc_common.py:1158`/`:1176`), `warp_keeper` (`:324`), backend embutido (`warp_embedded.py`) e upstream (`zen_proxy.py:866`, `opennexus_gateway.py:251`).
- **Tor**: `is_tor_bootstrapped`/`start_portable_tor`/`signal_tor_newnym` (`tor_manager.py:58`/`:231`/`:319`), fallback (`kore_network.py:579`), `proxy_chain.py:359`.
- **Fallback de modelo**: `model_fallback.py:40`/`:96`/`:161`, acionado em `zen_guard.py:544-620`.
- **Retomada de conversas**: `zen_guard.py:424-636`, `auto_resume.py:43`/`:318`/`:515`, `kore_network.py:546`.
- **Watchers/estado**: `wall_watch.py:53`, `zen_guard.py:159`/`:2088`, `kore_network.py:304`.

> **Não ficou claro no diff:** se a ausência desses recursos no fork foi intencional ou efeito colateral do port para Linux — os commits do fork não explicam. Também não há explicação para a escolha dos 7 endpoints Anycast nem para o cooldown de 20 s do `warp_embedded.rotate()`; ambos existem apenas como constantes.

## 7. Mudanças por versão — frontend / TypeScript / Electron

**Escopo:** 16 arquivos, **+830 / −210** linhas. Convenção: o prefixo `Opencode/opencode-dev/` é omitido nas referências; todas as linhas citadas são do conteúdo final em `origin/main`.

**Constatação importante:** **nenhum handler/canal IPC novo** foi adicionado. `registerKoreBridgeHandlers()` expõe exatamente os três canais do v1.0.9 — `kore:get-token` (`kore-bridge.ts:421`), `kore:ensure-daemon` (`:422`), `kore:fetch` (`:423`). As mudanças são de lógica interna de inicialização/verificação do daemon e do serviço CLI.

### 7.1 v1.0.10 (`4b75f3b5`) — maior impacto na camada frontend

**Ponte Electron (`packages/desktop/src/main/kore-bridge.ts`)**
- Novas constantes exportadas: `KORE_PROXY_PORT = 41987` (`:17`) e `KORE_PROXY_URL` = `http://127.0.0.1:${KORE_PROXY_PORT}` (`:18`), ao lado de `DAEMON_HOST`, `DAEMON_PORT = 41990`, `DAEMON_BASE` (`:14-16`).
- `readKoreEgressMode(): string` (`:255`) — lê `<koreBaseDir()>/lane/egress_mode.json`, campo `mode`, em minúsculas; default `"warp"` em qualquer erro.
- `egressModeUsesProxy(mode = readKoreEgressMode()): boolean` (`:267`) — `mode !== "clean" && mode !== "vpn"` (`:268`): qualquer modo que não seja `clean`/`vpn` exige proxy.
- `buildKoreProxyEnv(proxyUrl = KORE_PROXY_URL)` (`:271`) — injeta 6 variáveis: `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY` e minúsculas `http_proxy`, `https_proxy`, `all_proxy`, todas para `:41987`; `NO_PROXY`/`no_proxy` = `"127.0.0.1,localhost,::1"` (`:272-282`).
- `ensureKoreProxyReady(timeoutMs = 10_000)` (`:391`) — se `egressModeUsesProxy()` for falso retorna `{useProxy:false, proxyUrl:"", mode}`; senão testa `:41987` com `isPortOpen(host, port, 350)`, chama `ensureKoreDaemonRunning()` e faz polling de 250 ms até o timeout.
- Marker de proxy em disco (`ServiceProxyMarker { pid, proxyUrl, updatedAt }`, `:284`): `serviceProxyMarkerPath()` → `<koreBaseDir()>/run/service_proxy.json` (`:290`); `readServiceProxyMarker()` valida `pid: number` + `proxyUrl: string` (`:294`); `writeServiceProxyMarker()` faz `mkdirSync(run, {recursive:true})` + `writeFileSync`, erro não-fatal (`:308`).

**Serviço de background (`packages/desktop/src/main/service/background-service.ts`)**
- `RegisteredService` ganha campo **`pid: Schema.optional(Schema.Number)`** (`:29-32`).
- `probe` (`:79-98`) chama `adopt(setup, service, true)` **antes** de decidir; se `egressModeUsesProxy()` e (`!adopted.runningPid` **ou** marker ausente **ou** `marker.pid !== runningPid` **ou** `marker.proxyUrl !== KORE_PROXY_URL`), loga `"probed CLI lacks Kore egress proxy; forcing proxied restart"` e retorna `undefined`, forçando restart (`:85-95`):
  ```ts
  if (egressModeUsesProxy()) {
    const marker = readServiceProxyMarker()
    if (!adopted.runningPid || !marker || marker.pid !== adopted.runningPid ||
        marker.proxyUrl !== KORE_PROXY_URL) return undefined
  }
  ```
- `ensure` (`:100`) aguarda `ensureKoreProxyReady(10_000)` (`:106`), calcula `proxyEnv` (`:107`), lê o `pid` registrado (`:111-116`), compara com `desiredProxyUrl = proxy.useProxy ? proxy.proxyUrl : ""` (`:118`) e, se divergir, para o CLI com `setup.client.Service.stop({ file, pty: "handoff" })` (`:128-130`) para respawn com o env de proxy. `env: proxyEnv` em `Service.ensure` (`:145`); log `onStart` ganha `koreProxy: desiredProxyUrl || "direct"` (`:151`); após `adopt`, grava `writeServiceProxyMarker(ready.runningPid, desiredProxyUrl)` (`:165-166`).
- `adopt` (`:233`) decodifica o registro inteiro em vez de só `version`; extrai `runningVersion` e **`runningPid`** (`:237-241`), incluídos no log (`:246`) e no retorno (`:254`).

**Host de plugins (`packages/app/src/kore/plugin-host.tsx`) — corrigindo o tema do v1.0.9**
- `export { registeredPanels }` (`:38`) — sinal passa a ser consumido fora do módulo.
- `openKorePluginsHub(pluginId?)` (`:49`) ganha guarda `if (pluginId && !installedPlugins().some(p => p.id === pluginId && p.enabled)) return` (`:50`).
- `registerPanelInternal()` (`:65`) reforça validação: `if (!id || !installedPlugins().some(p => p.id === pluginId && p.enabled)) return` (`:68`).
- `syncKorePlugins()` (`:107`): endpoint `"/api/plugins/installed"` → **`"/api/plugins"`** (`:117`); lista filtrada por `p.installed` (`:120`); limpeza estrita `prev.filter(p => enabledIds.has(p.pluginId))` (`:125`), removido o escape que mantinha painéis órfãos; scripts só executam se habilitados (`:137`); SDK escopado força `registerPanel: panel => registerPanelInternal({...panel, pluginId: item.id})` (`:184`), impedindo spoofing de `pluginId`; erros em `setHubNote("Não foi possível atualizar os plugins: …")` (`:205-206`), sucesso limpa a nota (`:204`).
- `mountContainer` de `let` para signal `createSignal<HTMLDivElement>()` (`:211`), usado em `ref={setMountContainer}` (`:513`) e `const container = mountContainer()` no `createEffect` (`:286`); `selectedPanel` (`:279`) exige `selectedPlugin()?.enabled`.
- A11y/UI: `role="dialog"`, `aria-modal`, `aria-label="Plugins instalados"` e `data-floating-overlay` movidos do backdrop para `.kore-hub-modal` (`:358-361`); `hubNote` com `role="status"` (`:449`); rótulo `"Catálogo / UI"` → **`"Painel"`** (`:381`).
- CSS (`plugin-host.css`): `min-width:0` em `.kore-hub-main`, `.kore-hub-main-title-wrap`, `.kore-hub-plugin-canvas` (`:279-281`), focus-visible em `.kore-hub-nav-item`/`.kore-hub-close` (`:292-295`), breakpoint `@media (max-width:720px)` com nav horizontal e modal em coluna única (`:297+`).

**Settings / i18n**
- `home/projects/view.tsx`: import de `registeredPanels` (`:24`); `"Seus Plugins"` → **`"Plugins instalados"`** (`:440`); `<For each={registeredPanels()}>` cria botões que chamam `openKorePluginsHub(panel.pluginId)` (`:442-452`).
- `settings-kore.tsx`: novo estado `section = createSignal("usage")` (`:227`) e array `sections` com 6 entradas — `usage` "Uso e tokens", `network` "Rede", `relay` "Relay", `prompt` "Instruções do chat", `gateway` "Gateway", `diagnostics` "Diagnóstico" (`:228-235`); nav `<nav class="kore-section-nav" aria-label="Seções da Kore">` com `aria-pressed`/`aria-controls` (`:719-731`); painéis com `id="kore-section-*"` + `hidden={section() !== "*"}` (`:734`, `:739`, `:922`, `:1134`, `:1188`, `:1269`); cabeçalho `"Kore · Rede & Limite"` → `"Kore"` (`:653-656`).
- `settings-kore.css`: novas regras `.kore-settings-section[hidden]`, `.kore-section-nav`, `.kore-section-button` (com `[aria-pressed="true"]` e `:focus-visible`) em `:548-582`, ajustes responsivos em `:609`.
- `settings-plugins.tsx`: `"Plugins"` → `"Loja de plugins"` (`:206`), `"Seus Plugins"` → `"Plugins instalados"` (`:214`), notice de instalação atualizada (`:156`).
- i18n: `br.ts:781` `settings.tab.plugins` = `"Loja de plugins"`; `en.ts:1003` = `"Plugin store"`.
- `kore/background.tsx`: `LIMIT_PATTERNS` (`:15`) ganha `"free messages for today"` (`:25`), `"mensagens gratuitas de hoje"` (`:26`) e `"serão redefinidas"` (`:27`), ampliando a detecção de limite que alimenta a rotação (uso em `:187`).

### 7.2 v1.0.11 (`5bdcf0f6`) — dedupe por sessão e relay opt-in

**Tipos do relay (`kore-relay/src/daemon.ts`)**
- `KoreNetwork` (`:3-18`) ganha `verified_ip`, `verified_by` (`:6-7`), `proxy_foreign_owner: { pid, name?, exe?, cmdline? } | null` (`:12`), `last_error`, `last_rotate_ok: boolean | null`, `pending_chats` (`:15-17`).
- `KoreRotate` (`:26-32`) ganha `verified_by?` (`:29`) e `error?` (`:31`).
- Constante `TIMEOUT_MS = 8000` substituída por `STATUS_TIMEOUT_MS = 10_000` (`:34`) e `ROTATE_TIMEOUT_MS = 130_000` (`:35`), usadas em `readStatus` (`:40`) e `requestRotate` (`:51`).
- `requestRotate` (`:46`) propaga erro do corpo (`body.message ?? body.error` ou `HTTP ${status}`, `:54`) e retorna `verified_by` (`:55`).

**Rotação automática (`packages/app/src/kore/api.ts`)**
- `let lastAutoRotateAt = 0` (debounce global de 30 s) substituído por `seenAutoRotateWalls = new Map<string, number>()` + `autoRotateInFlight = false` (`:397-398`).
- `triggerKoreAutoRotate(reason = "limit", opts?: { sessionId?, wallAt? })` (`:406`): dedupe por chave `sid:wallAt` ou `sid:floor(now/10_000)`, com evicção FIFO quando `size > 100` (`:418-422`), trava `autoRotateInFlight` liberada no `.finally()` (`:448`). Toasts: sucesso `"Kore: nova rota confirmada — ${ip}${via}"` (`:433-437`), falha `"Kore: rota esgotada — ${err}"` (`:439-440`), exceção `"Kore: falha ao trocar IP — ${msg}"` (`:443-446`).
- `KoreStatusResponse` ganha `verified_ip`, `verified_by` (`:462-463`), `day_hops?`, `backoff_until?`, `last_wall_at?`, `last_rotate_ok?`, `pending_chats?` (`:469-476`), `proxy_owner?`, `proxy_foreign_owner?` (`:479-480`); `keeper_port_owner` ganha `exe?` (`:482`).

**Relay (`packages/app/src/kore/relay.ts`)**
- Removidos `DEBOUNCE_MS = 15_000` e `lastRelayAt`; adicionado `seenWalls = new Map<string, number>()` (`:7`) com a mesma chave `sid:wallAt` e limite de 100 (`:42-47`).
- `notifyKoreRelay(reason, explicitPrompt?, opts?)` (`:33`): se **`!relayCfg.enabled`, chama `triggerKoreAutoRotate(reason, opts)` e retorna** (`:51-53`) — relay passa a ser **opt-in**; quando habilitado e inalcançável, também cai para `triggerKoreAutoRotate(reason, opts)` (`:88`). `MAX_PROMPT_CHARS = 4000` e `PROBE_TIMEOUT_MS = 1500` permanecem (`:4-5`).

**Settings (`settings-kore.tsx`)**
- Banner de porta ocupada trocado: condição `!keeper_running && proxy_running && keeper_port_owner` → **`net()?.proxy_foreign_owner`** (`:703`), texto "Porta :41987 ocupada por outra cópia (PID …)" (`:706-708`).
- Novo banner condicionado a **`net()?.last_rotate_ok === false && net()?.last_error`**: "Última rotação falhou: …" (`:713-716`).

### 7.3 v1.0.12 (`686e7bd2`)

Sem alterações nesta camada: mudou apenas `latest.json`, `src/zen_proxy.py` e `tests/test_wall_rotation.py`.

### 7.4 v1.0.13 (`e8c7eb2a`) — auto-upgrade do daemon e coalescência

**Electron (`kore-bridge.ts`)**
- Novos imports `spawnSync` (`:1`) e `createHash` de `node:crypto` (`:2`); removido `statSync`.
- **`EXPECTED_DAEMON_VERSION = "1.0.13"`** (`:16`), depois `1.0.14` no v1.0.14.
- Estado: `cachedBundledHash: {path, sha256} | null` (`:20`) e `daemonVerifiedThisSession = false` (`:21`); helpers `fileSha256()` (`:23`) e `bundledSha256()` com cache (`:32-38`). Verificação por **tamanho** (`statSync().size`) substituída por **SHA-256** (`:118-120`).
- `stopInstalledDaemonProcesses(installedExe)` (`:61`) — POST `/api/shutdown` com `X-Kore-Token`, timeout 1200 ms (`:64-75`); no Windows mata via PowerShell `Get-CimInstance Win32_Process -Filter "Name='Kore.exe'"` filtrando `ExecutablePath -ieq` (`:77-88`).
- `probeRunningDaemonVersion()` (`:91`) — GET `/health` com token, timeout 1200 ms, lê `version`.
- `resolveAndUpgradeRunnableKoreExe(portOpen)` (`:108`) substitui `resolveRunnableKoreExe()`; retorna `{ exe, restarted }`; compara `wantHash` vs `haveHash` e, se a porta está aberta e a sessão ainda não verificou, compara `liveVer !== EXPECTED_DAEMON_VERSION` (`:122-125`); em divergência para processos e recopia o binário em **10 tentativas com 250 ms** (`:133-140`).
- `ensureKoreDaemonRunning()` (`:173`): fast-path exige `daemonVerifiedThisSession` (`:177`); marca `true` no caminho "já ok" (`:183`) e após spawn (`:204`); loop de espera **32 → 40 iterações** de 250 ms e mensagem "8s" → "10s" (`:201`, `:211`).
- `ensureKoreProxyReady()` (`:391`): fast-path da porta `:41987` condicionado à verificação da sessão — removido o `void ensureKoreDaemonRunning()` otimista:
  ```ts
  // Fast path only after this Electron session verified the running daemon binary matches our bundled release
  if (daemonVerifiedThisSession && (await isPortOpen(DAEMON_HOST, KORE_PROXY_PORT, 350))) {
  ```
  (`:403-404`). Caminho lento (garantir daemon + polling) permanece (`:406-414`).

**Rotação / coalescência**
- `koreApi` (`:357-362`, `:387-392`): erro passa a aceitar `data.message` como fallback de `data.error` antes de `HTTP ${status}`.
- Novo `let lastAutoRotateAt = 0` (`:399`) em paralelo ao `seenAutoRotateWalls`. Em `triggerKoreAutoRotate`: supressão de **15 s para `sid === "global"`** (`:413-414`), janela de dedupe do wall key **10_000 → 12_000 ms** (`:415` — *inferência*: ajuste para não colidir com a supressão de 15 s), `lastAutoRotateAt = now` ao disparar (`:425`). POST `/api/rotate` com `body: { reason, session_id: sid === "global" ? "" : sid }` (`:429`).
- `notifyKoreRelay` (`relay.ts:33`) aceita assinatura sobrecarregada `promptOrOpts?: string | { prompt?, sessionId?, wallAt? }, maybeOpts?` (`:35-36`).
- `usage-exceeded-dialogs.tsx:54-57`: no listener `session.step.failed`, para `provider.free-limit`, `provider.go-limit` e `chatgpt.usage-limit`, chamada `notifyKoreRelay(errType)` → **`notifyKoreRelay(errType, { sessionId: evt.data.sessionID, wallAt: Date.now() })`** (`:57`) — habilita a dedupe por sessão e evita duplo disparo DOM.

### 7.5 v1.0.14 (`f7a9c3eb`) — provider `xingchi` e version gate

- `EXPECTED_DAEMON_VERSION` **"1.0.13" → "1.0.14"** (`kore-bridge.ts:16`), forçando auto-upgrade do daemon instalado na inicialização.
- Import `renameSync` de `node:fs` (`:3`); estado `extraProvidersSynced = false` (`:318`); constante `KORE_EXTRA_PROVIDERS` (`:320-340`) com a chave isolada `xingchi`: `name "XingChi (OpenAI Responses)"`, `package "@ai-sdk/openai"`, `settings.baseURL "https://api.xingchiapi.com/v1"` (`:325`), **`settings.apiKey` com valor literal embutido no código** (`:326` — valor sensível omitido deste documento; ver o arquivo), `headers["x-openai-actor-authorization"] = "local-image-extension"` (`:329`) e modelos `gpt-6.1-sol`/`gpt-6-astra` (`:331-338`).
- `ensureKoreExtraProviders(): void` (`:346-385`): guarda de execução única (`:347-348`), lê `~/.config/opencode/opencode.json` (`:350-365`), não sobrescreve estrutura não-objeto (`:360-363`), mescla providers sem destruir os existentes (`:366-376`) e grava atomicamente via `${cfgPath}.kore.tmp` + `renameSync` (`:379-381`); erros não-fatais (`:382-384`).
- Chamadas em `ensureKoreProxyReady()` (`:396`) e `registerKoreBridgeHandlers()` (`:420`) — provider injetado tanto no caminho do CLI quanto no startup da ponte IPC.

### 7.6 v1.0.15 (`845b7bf1`, `35f2461a`)

Nenhuma alteração TypeScript/Electron: `845b7bf1` tocou build e Python (incluindo o gerador de UI `src/kore_ui_js.py`, +126 linhas, documentado na §5); `35f2461a` apenas `latest.json`.

### 7.7 Síntese transversal (estado final em `origin/main`)

| Tema | Antes (v1.0.9) | Depois (v1.0.15) |
|---|---|---|
| Canais IPC | `kore:get-token`, `kore:ensure-daemon`, `kore:fetch` | **Inalterados** (`kore-bridge.ts:421-423`) |
| Egress do CLI | spawn sem env de proxy | `HTTP(S)/ALL_PROXY` → `:41987`, marker PID+URL em `run/service_proxy.json`, CLI sem marker é descartado (`background-service.ts:85-95, 105-118, 145, 165`) |
| Daemon Electron | verificação por tamanho de arquivo | SHA-256 + `/health` + `/api/shutdown` + `EXPECTED_DAEMON_VERSION` + `daemonVerifiedThisSession` (`kore-bridge.ts:16, 20-38, 61-140, 177-204`) |
| Pipeline de plugins | `/api/plugins/installed`, painéis órfãos, `pluginId` spoofável | `/api/plugins` + filtro `installed`, dedupe estrita, `pluginId` forçado, erros em `hubNote` (`plugin-host.tsx:117, 120, 125, 137, 184, 204-206`) |
| Hot-reload/render | `mountContainer` variável simples | signal + `ref={setMountContainer}`, `selectedPanel` exige plugin habilitado (`plugin-host.tsx:211, 279, 286, 513`) |
| Rotação | debounce global de 30 s / 15 s | dedupe por `sessionId:wallAt` com FIFO(100), trava `inFlight`, supressão global 15 s, janela 12 s (`api.ts:397-425`; `relay.ts:7, 42-47`) |
| Relay | fallback automático | **opt-in** (`relayCfg.enabled`), senão chama o daemon direto (`relay.ts:51-53`) |
| UI | tudo em uma página; "Seus Plugins" | 6 seções com `hidden`/`aria-pressed`; "Plugins instalados"/"Loja de plugins" (`settings-kore.tsx:227-235, 719-731`; `br.ts:781`; `en.ts:1003`) |
| Testes | sem teste de lifecycle | `kore-plugin-lifecycle.test.ts` (58 linhas) cobrindo install/enable/force/uninstall e a troca de endpoint |

## 8. Divergências com o fork — matriz de conflitos

Verificado com `git apply --check --3way` e `git merge-tree --write-tree HEAD origin/main` (árvore resultante `bd734db38e4105ac4f2da106a66cc59b1dc6339b`). **11 arquivos** foram tocados pelos dois lados; **7 entram em conflito**, 4 mesclam automaticamente.

| Arquivo tocado por ambos | Situação | Natureza dominante |
|---|---|---|
| `src/kore_common.py` | **Conflito** (1 região) | `VERSION` com valores distintos |
| `src/kore_daemon.py` | **Conflito** (1 região) | Bloco de imports adjacente |
| `src/kore_network.py` | **Conflito** (1 região) | `_worker_running` reescrito + efeito colateral fora do marcador |
| `src/kore_ui_js.py` | **Conflito** (4 regiões) | Fecho de template, `loadMemory`, `openModal`, troca de aba |
| `src/tor_manager.py` | **Conflito** (1 região) | `start_portable_tor`: spawn × lock/bootstrap |
| `src/warp_keeper.py` | **Conflito** (1 região) | Killswitch + `warp_embedded.ensure()` |
| `tests/test_kore.py` | **Conflito** (2 regiões) | Imports e append no fim do arquivo |
| `Kore.spec` | Mescla limpa | Oficial empacota `usque`; fork empacota runtime Linux |
| `src/model_fallback.py` | Mescla limpa | Oficial muda descoberta de modelos/drafts; fork muda ports |
| `src/opennexus_gateway.py` | Mescla limpa | Oficial injeta memória/egress; fork muda rotas de tema |
| `src/ouc_common.py` | Mescla limpa | Oficial adiciona `trace_service_proxy`/`rotate_lock_ctx`; fork muda caminhos |

Blobs dos estágios `merge-tree` (1 = base, 2 = `HEAD`, 3 = `origin/main`): `kore_common 5c8e58f2/f8f53d38/91672e31`, `kore_daemon c845f275/eabd2927/3792c4d0`, `kore_network 300201c0/037482d9/697cb8ae`, `kore_ui_js 62a3e555/93cfa4ce/bd25fe5a`, `tor_manager 0d091b7c/0d57b2e9/7aee7089`, `warp_keeper 0e58fa63/484093ed/4a9ec353`, `tests/test_kore 70ac778f/c163516f/905c3131`.

### 8.1 `src/kore_common.py` — `VERSION`

- **Oficial:** `VERSION = "1.0.1"` → `"1.0.15"` (`:18`); `EMBEDDED_RELAY_PORT`/`EMBEDDED_USQUE_PORT` (`:23-24`); `MEMORY_DIR` (`:41`); 6 chaves em `DEFAULT_SETTINGS` (`:62-67`); `ensure_dirs()` inclui `MEMORY_DIR` (`:77-78`).
- **Fork:** `VERSION = "1.1.0"`; raiz de estado multiplataforma XDG (`:30-37`); `find_opencode_desktop(skip_shadow=False)` (`:181`), `find_opencode_asar(skip_shadow=False)` com overrides `KORE_ASAR_PATH`/`KORE_REAL_APP` e layouts nix/flox (`:204`), `find_opencode_cli()` com `KORE_OPENCODE_CLI`/`OUC_REAL_BIN` (`:243`); `_opencode_process_names()`/`_is_opencode_cmdline()` (`:288`); `_linux_autostart()` e alias `set_windows_autostart` (`:384`); `daemon_launch_argv()` (`:431`), `daemon_launch_command()` (`:447`), `spawn_detached(args, pdeathsig=False, env=None)` (`:455-459`).
- **Conflito:** apenas a linha 18 — mesma constante, valores `1.1.0` × `1.0.15` (base `1.0.1`). Todo o resto é auto-mesclado.
- **Resolução:** manter portabilidade + settings oficiais; a decisão de release adotada depois foi **`1.0.15` em tudo** (ver §10). **Não descartar** a assinatura estendida de `spawn_detached` — `kore_network.py:168` do fork depende de `pdeathsig`/`env`.

### 8.2 `src/kore_daemon.py` — imports adjacentes

- **Oficial:** `threading` (`:11`), `opennexus_memory` (`:36`), `warp_embedded` (`:41`); `/api/status` com `warp_embedded.status()` (`:170`); GET `/api/warp-embedded` (`:172-175`) e `/api/memory` (`:176-178`); `/api/rotate` com `reason`/`session_id` (`:213-216`); POST `/api/shutdown` (`:218-222`); POST `/api/warp-embedded` (`:226+`) e `/api/memory` (`:240+`); `warp_embedded.stop()` no `finally` (`:420-423`).
- **Fork:** `hashlib` (`:6`), `threading` + `time` (`:12-13`), `ensure_workers_running` (`:33`); cache de bundle com `_bundle_with_etag()`/ETag 304 em `/kore.js` (`:49-60`, `:100`, `:149`); rotas de tema `/wallpaper/image`, `/themes/state`, `/themes/ascii_scenes.js`, `save_prism` (`:170-183`, `:279`); `flock` de instância única (`:334-351`) e watchdog de workers 15 s (`:406-417`).
- **Conflito:** linhas 13–16 da árvore — base não tinha `threading`; fork adicionou `threading` + `time`, oficial adicionou só `threading`. Mesmo símbolo, blocos adjacentes.
- **Resolução:** escrever `import threading` e `import time`; o restante é auto-mesclado. Validar `opennexus_themes.save_prism` nos dois lados (`origin/main:788`, `HEAD:865`).

### 8.3 `src/kore_network.py` — `_worker_running` e armadilha pós-merge

- **Oficial:** imports de `GUARD_DIR`, `MUTEX_GUARD`, `MUTEX_KEEPER`, `is_mutex_held`, `next_free_reset`, `normalize_v6_64`, `rotate_lock_ctx`, `trace_service_proxy`; constantes `HEARTBEAT_MAX_AGE = 90.0`, `MAX_ROTATE_ATTEMPTS = 8`, `MAX_ROTATE_TOTAL_SECONDS = 120.0` (`:54-56`); `_find_tcp_listener_owner` com `exe`/cmdline 200 chars (`:132`); `_is_our_proxy_owner` (`:158`), `_foreign_proxy_owner` (`:180`), `_worker_mutex_name` (`:190`); `_worker_running` (`:194`) rejeita dono estrangeiro, usa mutex como liveness e só então aceita owner nosso (`:214-217`); `ensure_workers_running()` (`:237`) não duplica com mutex tomado; `_rotate_cond` (`:282`), watchdog (`:304`), `_record_hop` (`:328`), `_blacklist_burned_ip` (`:351`); `status()` com `verified_*`/`pending_chats`/`proxy_foreign_owner` (`:436-472`); `_start_tor_bootstrap_and_switch_async` (`:524`), `_trigger_limit_resume` (`:546`), `_fallback_to_tor_rotation` (`:579`); `rotate_now(reason="", session_id="")` (`:614`) com coalescência via `Condition.wait(130)`, lock distribuído `rotate_lock_ctx(135)`, até 8 tentativas verificadas por proxy e fallback Tor; `finally` publica resultado e `notify_all()` (`:867-871`).
- **Fork:** apagou `_PORT_WARN_CACHE` (presente na base em `959040c0:78`); `_worker_running` (`:141`) com limiar de heartbeat 25 s e `return True` comentado sobre o tick de 45 s (`:149-156`); `ensure_workers_running()` (`:160`) chama `spawn_detached(..., pdeathsig=True)` (`:168`).
- **Conflito:** árvore 215–243 — a condição `role == "keeper"` e porta aberta foi reescrita pelos dois lados (comentário/`return True` do fork × `owner`/`_is_our_proxy_owner`/log do oficial).
- **Acoplamento crítico (fora do marcador):** o oficial continua usando `_PORT_WARN_CACHE` em dois pontos do blob mesclado (`bd734db:201-202`, `:231-232`), mas o fork removeu a definição. **`[inferência]`** `NameError` nesses caminhos; restaurar `_PORT_WARN_CACHE: dict[tuple[int, int], float] = {}`.
- **Resolução:** manter a ordem do oficial (estrangeiro → mutex → owner nosso → `return True`) e anexar o comentário do fork; restaurar `_PORT_WARN_CACHE`; manter `pdeathsig=True` **com** a assinatura estendida de `spawn_detached`; manter `rotate_now(reason, session_id)` pois `kore_daemon:213-216` já passa os kwargs.

### 8.4 `src/kore_ui_js.py` — quatro fusões

- **Oficial:** estado `memoryData`/`memoryKey` (`:211-212`); `we = state.warp_embedded` e `mem*` (`:420-425`); cards "WARP embutido" (`:462`) e "Memória por projeto" (`:504`), `<select data-cfg="warp_backend">` (`:468`), switches `memory_*` (`:510-514`); handlers `#krMemProject`/`#krMemAdd`/`#krMemClearProj`/`[data-mem-del]` (`:548+`); handler `[data-cfg]` sensível a `select` (`:628-634`):
  ```js
  const val = el.type === 'checkbox' ? el.checked : el.value;
  await api('/api/settings', { method: 'POST', body: { [el.dataset.cfg]: val } });
  ```
  `loadMemory(key='')` (`:907-914`), chamado em `openModal()` (`:922`) e na troca de aba (`:935`).
- **Fork:** `requestIdleCallback` para Prism/Spotify (`:31+`); CSS de paridade de temas e remoção de `backdrop-filter`; ARIA e token na URL (`:202`); `scheduleRender()` (`:364`), `setBody()` com preservação de scroll/foco (`:379`) substituindo os cinco `body.innerHTML =`; `themeApi()` (`:675`); `refresh()` com assinatura de estado (`:837-841`); `queueChrome()` + timer 1 s (`:851`, `:926`); `openModal(trigger)`/`closeModal()` com evento `kore-modal-toggle` (`:857-879`); `idleWork` (`:936`).
- **Conflitos (linhas da árvore mesclada):**
  1. `592–634` — fecho do template literal do fork (linha terminando em `);`) × linha terminando em `;` + ~40 linhas de handlers oficiais.
  2. `963–981` — fork já reescreveu as 4 linhas `load*` (`:844-847`); oficial inseriu `render()` + `loadMemory` no mesmo hunk (`:903-914`).
  3. `999–1017` — `openModal`: fork `loadLogs(); scheduleRender()` + foco/evento (`:865-871`) × oficial `loadLogs(); loadMemory(memoryKey); render()` (`:922-923`).
  4. `1028–1034` — troca de aba, mesmo padrão (`:889-890` × `:935-936`).
- **Compatível:** handler `[data-cfg]` da aba Network não colide com o da aba Configurações do fork; ambos sobrevivem (`bd734db:679` e `:938`).
- **Resolução:** (1) manter o fecho do fork (`);`) e colar os handlers depois; (2) manter os `scheduleRender()` e adicionar `loadMemory` trocando `render()` por `scheduleRender()` dentro dele **`[inferência]`** para não reintroduzir reflow; (3)/(4) fundir `loadLogs(); loadMemory(memoryKey);` com foco/evento do fork. **Manter o handler `select-aware`** — sem ele, o `<select warp_backend>` salvaria `undefined`.

### 8.5 `src/tor_manager.py` — spawn × bootstrap

- **Oficial:** `_TOR_START_LOCK`/`_LAST_NEWNYM_AT` (`:34-35`), `_find_geoip_files()` (`:38-55`), `is_tor_bootstrapped()` via `GETINFO status/bootstrap-phase` com `PROGRESS >= 100` (`:58+`); `start_portable_tor()` reescrita (`:231-299`) com lock, `--GeoIPFile`/`--GeoIPv6File` (`:273-276`) e espera de 40 s pelo bootstrap (`:288-299`); `signal_tor_newnym()` com rate limit 10,2 s e timeout 1,5 s (`:319-332`).
- **Fork:** `find_tor_exe()` com `tor` no Linux e candidatos `/usr/bin/tor` etc. (`:56+`); `bundle_os = "linux-x86_64"` (`:106`); `chmod(... | 0o111)` (`:185`); `start_portable_tor()` com `kwargs = {"close_fds": True}` + `start_new_session=True` no Linux (`:239-244`).
- **Conflito:** árvore 276–305 — mesma região reescrita: fork muda o mecanismo de spawn; oficial reestrutura em lock + geoip + bootstrap mantendo `Popen(creationflags=...)` Windows-only. **`[inferência]`** se prevalecer o lado oficial, `creationflags` falha no Linux; se prevalecer o fork, perdem-se lock, geoip e espera por 100%.
- **Resolução:** manter a estrutura do oficial e, dentro dela, o bloco `kwargs` do fork no `Popen`. Manter `find_tor_exe`/`bundle_os`/`chmod` do fork e `signal_tor_newnym` do oficial.

### 8.6 `src/warp_keeper.py` — killswitch rootless × `warp_embedded`

- **Oficial:** `HEARTBEAT_SECONDS = 5.0` (`:39`) e `_heartbeat_loop()` (`:50-54`) iniciado em `main()` (`:355`); `_embedded_watch()` (`:324-338`, tick 15 s) e `ensure()` no tick warp/clean (`:400-406`).
- **Fork:** removeu `is_admin` dos imports (`:15-27`) e reescreveu o killswitch para rootless (`:361-368`): `if (os.environ.get("OUC_FIREWALL_KILLSWITCH") == "1" or is_killswitch_installed()): ...` com comentário explicando bubblewrap em `zen_lane`.
- **Conflito:** árvore 393–416 — base `if is_admin() and (...)`; fork sem `is_admin`; oficial com `is_admin()` **mais** `try: import warp_embedded ... ensure()`.
- **Acoplamento crítico:** o blob mesclado mantém `is_admin()` em `bd734db:403` mas não tem o import. **`[inferência]`** `NameError` a cada tick no Linux.
- **Resolução:** manter a condição rootless do fork e acrescentar o `try/except` de `warp_embedded.ensure()` do oficial logo abaixo; manter heartbeat e `_embedded_watch`. Se quiser preservar a checagem de admin no Windows, usar `if os.name == "nt" and is_admin()` com import condicional **`[inferência]`**.

### 8.7 `tests/test_kore.py` — união de suítes

- **Oficial:** imports `opennexus_memory` (`:28`) e `warp_embedded` (`:31`); helper `_isolate_memory()` (`:270-274`), 8 testes de memória e 3 de WARP embutido (`status_without_binary` `:398`, `relay_returns_502`, `stop_refuses_foreign_pid_mismatch` `:456`) — +210 linhas.
- **Fork:** imports `base64`, `re`, `opennexus_themes`, `build_kore_bundle_js`, `PRISM_JS`, `SPOTIFY_JS`, `THEME_JS`; monkeypatches `SHADOW_ASAR`/`SHADOW_DESKTOP_LAUNCHER`, `find_opencode_asar(skip_shadow=False)`, assert de `win_job.preexec_fn()`, `_theme_sandbox()` (`:284`) e ~15 testes de temas/performance — +421 linhas.
- **Conflito:** imports (árvore 30–38) e fim do arquivo (289–898) — ambos fizeram `append` no mesmo hunk terminal; é conflito de **ordenação**, não de conteúdo sobreposto.
- **Resolução:** concatenar as suítes (temas do fork primeiro, memória/WARP do oficial depois) e unir os imports. Os testes de memória exigem `MEMORY_DIR` e os módulos novos; os do fork exigem `win_job.preexec_fn()` e `kore_asar.SHADOW_*` — esses arquivos não conflitam e são preservados pelo auto-merge.

### 8.8 Acoplamentos "invisíveis" ao 3-way

| Dependência | Situação observada | Impacto se ignorada |
|---|---|---|
| `src/warp_embedded.py`, `src/opennexus_memory.py` | Existem em `origin/main`, **ausentes no fork** | `kore_daemon` (imports `:36`, `:41`), `warp_keeper` (`:327`, `:401`) e testes quebram. Trazer os arquivos novos |
| `ouc_common.trace_service_proxy`, `rotate_lock_ctx` | Existem em `origin/main:770`/`:1051`, ausentes no fork | `kore_network` falha no import; o fallback `except TypeError` cobre só a assinatura estendida de `hop_once` (`:1158` × `HEAD:1132`) |
| `spawn_detached(..., pdeathsig, env)` | Só em `HEAD:455`; oficial mantém `spawn_detached(args)` (`:329`) | `kore_network.py:168` quebra se prevalecer a versão oficial de `kore_common` |
| `_PORT_WARN_CACHE` | Definição apagada pelo fork; oficial usa em 2 pontos | `NameError` (§8.3) |
| `is_admin` | Import apagado pelo fork; oficial chama em `warp_keeper:403` | `NameError` (§8.6) |
| `creationflags` no `Popen` | Oficial incondicional; fork condiciona a win32 | Falha no Linux (§8.5) |
| `opennexus_themes.save_prism` / `ascii_scenes_bytes` | Presentes nos dois lados (`origin/main:788/184`, `HEAD:865/184`) | Compatível — nenhuma ação |
| `win_job.preexec_fn`, `kore_asar.SHADOW_*` | Só no fork | Testes do fork dependem deles; auto-merge preserva |

### 8.9 Ordem sugerida de integração

1. Trazer os arquivos **novos** do oficial (`warp_embedded.py`, `opennexus_memory.py`) e garantir as adições de `ouc_common.py` (o merge desse arquivo é limpo, mas conferir `trace_service_proxy`/`rotate_lock_ctx`).
2. `kore_common`: união de settings/XDG/spawn; decidir `VERSION`.
3. `kore_daemon`: `import threading` + `import time`.
4. `kore_network`: guarda de owner do oficial + comentário do fork; restaurar `_PORT_WARN_CACHE`; manter `pdeathsig=True`.
5. `kore_ui_js`: 4 fusões; preservar handler `select-aware`.
6. `tor_manager`: lock/geoip/100% do oficial + bloco `kwargs` do fork.
7. `warp_keeper`: rootless do fork + `warp_embedded.ensure()` do oficial + heartbeat thread.
8. `tests`: concatenar suítes e unir imports.
9. Rodar `pytest`, `compileall` e checar explicitamente os pontos de `NameError`/`ValueError` acima.

## 9. Síntese, riscos e observações finais

**O que o fork não tem (por divergir da base v1.0.9, não por reversão explícita):** os arquivos `src/warp_embedded.py`, `src/opennexus_memory.py`, `src/wall_watch.py`, `tests/test_wall_rotation.py` e o teste de lifecycle de plugins; as portas `:41992`/`:41993`, o bloco `<learned_memory>`, o watcher SQLite, a rotação verificada por proxy com coalescência/lock/blacklist, o backend WARP embutido, o auto-upgrade do daemon por SHA-256 e os endpoints `/api/shutdown`, `/api/memory`, `/api/warp-embedded`. Em particular, o fork mantém o comportamento fail-closed antigo do `zen_proxy` que o v1.0.12 corrigiu — **`[inferência]`** usuários sem WARP podem voltar a sofrer o loop `503 ERR_PROXY_TUNNEL` descrito no commit `686e7bd2`.

**Riscos observados no código oficial:**
- `Opencode/opencode-dev/packages/desktop/src/main/kore-bridge.ts:326` contém uma **chave de API literal** embutida no provider `xingchi`. O valor foi deliberadamente **omitido deste documento**; recomenda-se tratá-lo como credencial e movê-lo para config segura.
- `assets/usque.exe` **não está versionado** (`git ls-tree origin/main assets/` só lista `README.md` e `usque.sha256`). O build falha explicitamente sem o binário provisionado (`build_kore.ps1:29-31`), e `warp_embedded.locate_binary()` valida o SHA antes de spawnar.
- `src/model_fallback.py:40` (`_draft_db_paths()`) não inclui `~/.local/share/opencode/drafts.sqlite`, ao contrário de `auto_resume.clear_opencode_free_limit()`. Lacuna observada, não corrigida no oficial.
- `src/zen_proxy.py:564-565`: docstring de `NoRealIpError` ("Never fall back to a direct connection") ficou desatualizada após a correção do v1.0.12.
- `latest.json` e `version_info.txt` apontam para o instalador **Windows** (`KoreSetup.exe`) e versão `1.0.15`; antes da integração, `kore_common.VERSION` no fork era `1.1.0` (decisão adotada: `1.0.15` — §10).

**Inferências assinaladas ao longo do documento:** motivações de commits deduzidas do código, escolha de `VERSION` como política de release, troca de `render()` por `scheduleRender()` em `loadMemory`, gating de `is_admin` por `os.name == "nt"`, e os diagnósticos de `NameError`/`ValueError` pós-merge. Todo o restante foi lido diretamente dos diffs/blobs.

**Verificação realizada:** apenas comandos Git de inspeção (`fetch`, `log`, `diff`, `merge-base`, `apply --check`, `merge-tree`, `cat-file`); nenhum merge, commit, push ou alteração de arquivo de código foi executado. Não houve necessidade de rodar `pytest`/typecheck/build porque esta tarefa é documental — os testes de integração listados na §8.9 são recomendações para quem aplicar o merge, não resultados já obtidos.

**Estado do workspace na ocasião do mapa:** este `.md` era o único arquivo novo; as modificações pré-existentes (`CHANGELOG.md`, `docs/electron-performance.md`, `src/opennexus_themes.py` e os três arquivos em `scripts/`/`tests/`) permaneciam intactas. Elas foram commitadas em `54f07dcf` antes da integração descrita na §10.

## 10. Desfecho da integração (2026-12-10)

A integração foi aplicada sobre `54f07dcf`, preservando as modificações do fork. **As 41 alterações oficiais foram trazidas**, com as 7 conflitos resolvidos conforme as recomendações acima, mais três ajustes de compatibilidade:

| Ajuste | Motivo |
|---|---|
| `_PORT_WARN_CACHE` restaurado em `src/kore_network.py` | O fork apagara a definição usada pelo guardião de porta oficial |
| `opennexus_memory._project_key_and_name()` usa `PureWindowsPath` para caminhos com `\` | Dois testes oficiais falhavam no Linux (`Path` POSIX não extrai `Comp500` de `C:\...\Comp500`) |
| `flake.nix` copia `scripts/` e inclui `$PWD/scripts` no `PYTHONPATH` | Nix não encontrava `perf_trace_report` do commit de performance do fork |

Decisões tomadas explicitamente:

1. **Versionamento:** `VERSION = "1.0.15"` em `src/kore_common.py`, `version = "1.0.15"` e `--subst-var-by version "1.0.15"` em `flake.nix`; `latest.json`/`version_info.txt` já vinham com `1.0.15`. Histórico (CHANGELOG/docs) mantido como registro.
2. **WARP embutido:** `assets/usque.exe` v4.2.1 provisionado a partir do release upstream. ZIP validado por SHA-256 (`f6f7f0a1…` = `checksums.txt` upstream) e binário validado contra `assets/usque.sha256` (`122f2e40…`, 13.038.080 bytes). O arquivo está no diretório de build, mas permanece **ignorado pelo git** (`.gitignore:7` — mesma política do oficial); para versioná-lo seria preciso uma exceção explícita no `.gitignore`.
3. **Provider `xingchi`:** chave literal em `kore-bridge.ts:326` mantida conforme decisão do usuário (valor não reproduzido neste documento).

Verificação executada após a integração:

```bash
git diff --cached --check                       # OK
.venv/bin/python -m compileall -q src tests     # OK
.venv/bin/python -m pytest tests -q             # 89 passed, 1 skipped
node --check /tmp/.../kore.js                   # OK (bundle gerado)
node --check kore_shim/main.js                  # OK
nix build .#checks.x86_64-linux.tests .#kore .#koreDesktop --no-link   # EXIT=0
```

Typecheck/lint da árvore `Opencode/opencode-dev/**/*.tsx` **não foi executado**: não há toolchain local instalada para esse subprojeto. Nenhum commit, merge state (`MERGE_HEAD`) ou worktree temporário permaneceu; as mudanças ficaram staged para revisão.

### 10.1 Compatibilidade Linux da camada v1.0.15

Varredura adicional das premissas Windows do código oficial, com correções **cross-platform** (Windows continua usando seus caminhos e binários):

| Incompatibilidade | Correção |
|---|---|
| `warp_embedded.locate_binary()` procurava apenas `assets/usque.exe` (PE), que não executa no Linux | `_binary_names()` seleciona `usque.exe`/`usque.sha256` no Windows e `usque`/`usque-linux.sha256` nos demais; binário Linux v4.2.1 provisionado (SHA-256 `a3ad4dce…` validado contra o release upstream), empacotado por `Kore.spec`/`flake.nix` e verificado em `_inspect_tracked_usque()` pelo nome do processo |
| `_is_our_proxy_owner()` só reconhecia binários em `%LOCALAPPDATA%`/`Programs\Kore` | Passa a reconhecer também `kore`/`kore-daemon`/`kore-setup` com `--worker keeper`, incluindo caminhos do store Nix |
| `_find_geoip_files()` procurava GeoIP só em `TOR_DIR` (portátil Windows) | Passa a procurar também em `/usr/share/tor`, `/etc/tor`, `/var/lib/tor` e junto do binário Tor (`share/tor`) |
| `model_fallback._draft_db_paths()` ignorava `$XDG_DATA_HOME/opencode/drafts.sqlite` | Inclui o caminho XDG (já usado por `auto_resume.clear_opencode_free_limit()`) |
| `opennexus_memory` usava `Path` POSIX para caminhos `C:\...` | `PureWindowsPath` quando há `\` (corrigido na integração, §10) |

Regressões adicionadas em `tests/test_v1015_linux_compat.py` (6 casos): seleção e validação do par binário/checksum por plataforma, nome do processo usque, dono de porta no store Nix, GeoIP do sistema e drafts XDG.

Verificação intermediária: `git diff --cached --check` OK, `compileall` OK, pytest → 96 passed, `node --check` OK, `nix build …` EXIT=0, com `assets/usque` executável e íntegro no store Nix. O binário Linux responde a `register --accept-tos` e `http-proxy -p … --always-reconnect [--http2]`, confirmado via `--help`.

Uma auditoria posterior (concluída após a verificação em execução) encontrou e corrigiu mais pontos, também de forma cross-platform:

| Incompatibilidade | Correção |
|---|---|
| `kore-bridge.ts` descobria o daemon só como `Kore.exe`/`KoreSetup.exe` | `findDaemonCommand()` procura `kore-daemon` no PATH, `~/.nix-profile/bin` e `/run/current-system/sw/bin` em não-Windows; Windows mantém os `.exe`; spawn no Linux não repete `--daemon` (o wrapper já o inclui) |
| `EXPECTED_DAEMON_VERSION = "1.0.14"` vs daemon 1.0.15 | Atualizado para `1.0.15` |
| Updater baixava/executava `KoreSetup.exe` em qualquer plataforma | `kore-github.ts` ignora manifests `.exe` fora do Windows e bloqueia o spawn por extensão |
| `usque` era spawnado sem `preexec_fn` no Linux | `preexec_fn=win_job.preexec_fn()` (None no Windows) em `register` e `http-proxy` |
| `_is_our_relay_owner` só reconhecia nomes Windows | Inclui `kore`/`kore-daemon`/`kore-setup` e `kore-daemon` no cmdline |
| `rotate_now()` e `zen_guard` só rotacionavam via `warp-cli` | Passam a usar `warp_embedded.rotate()` quando `ready_for_egress()` (backend embutido) |
| `rotate_lock_ctx` era no-op no Linux | flock com polling até `timeout`, com semântica de `waited` igual à do mutex Windows |
| `zen_guard` montava `sys.path` com `LOCALAPPDATA` vazio (`.` relativo) no Linux | Usa `ouc_common.SCRIPTS_DIR` (XDG) fora do Windows |
| literais `Kore.exe`/`pythonw.exe` em fallback | Nomes escolhidos por `os.name`, com os mesmos fallbacks |
| rótulo "Iniciar serviço Kore com o Windows" | "Iniciar serviço Kore com o sistema" |

Novas regressões: `test_is_our_relay_owner_recognizes_nix_daemon`, `test_rotate_lock_ctx_serializes_on_posix` e `test_preexec_fn_matches_platform`. Verificação final: **98 passed, 1 skipped**; `node --experimental-strip-types --check` nos dois `.ts` alterados OK; `node --check` no bundle/shim OK; `git diff --cached --check` OK; `nix build .#checks.x86_64-linux.tests .#kore .#koreDesktop --no-link` → **EXIT=0**.

### 10.2 Bridge genérico de providers e mudanças TS órfãs

O provider `xingchi` do v1.0.14 vivia **somente** em `kore-bridge.ts:349-413`. O desktop Linux carrega o `app.asar` upstream via shim e o Windows deste repo só empacota o exe Python (`build_kore.ps1:46`), então aquele código nunca rodava. A ponte foi reescrita de forma **genérica**:

- `src/kore_providers.py` conhece apenas o formato `providers` do OpenCode (`packages/schema/src/config/provider.ts:113-122`): um bloco por ID com `name`, `package`, `settings`, `headers`, `models`. O Kore não implementa autenticação, seleção de modelo nem runtime — apenas mescla blocos em `~/.config/opencode/opencode.json`.
- **Registro editável:** `KORE_DIR/providers.json`, criado na primeira execução a partir de `src/kore_providers_defaults.json` (dados padrão do XingChi, empacotados também no `Kore.spec`). Para adicionar outro provider ou vários, basta editar esse JSON — nenhuma função é específica de provider.
- **Ids e chaves:** qualquer id `[A-Za-z0-9][A-Za-z0-9._-]*`; `KORE_PROVIDER_API_KEY_<ID>` define a chave na injeção; chaves existentes nunca são sobrescritas.
- **Apagar chave:** `kore-setup --provider-clear-key <id>`, `POST /api/providers` com `{"action":"clear_key","id":"…"}` ou botão na UI; o bloco permanece com `apiKey: ""`, então `ensure_all()` não restaura o padrão e o usuário pode editar o JSON com a própria chave.
- **Outras operações:** `--providers`, `--provider-set-key <id> <chave>`, `--provider-test <id>`; na UI, botão "Testar endpoint" por provider.
- **Endpoints:** `GET /api/providers` e `POST /api/providers` (`ensure`, `clear_key`, `set_key`, `test`), todos por `id`.
- **Status seguro:** `key_mode` (`default`/`custom`/`empty`), modelos e baseURL, sem expor chaves.
- **Teste de endpoint:** `GET <baseURL>/models` com `Authorization: Bearer …`, headers extras do bloco e, quando disponível, o proxy Kore `:41987`. Teste real com a chave padrão do XingChi: HTTP **200**, modelo **`gpt-6.1-sol`** listado. O registro também declara `gpt-6-astra`, mas ele não apareceu em `/models` (provedor Responses pode não listá-lo); fato registrado, não inferido.

Outras mudanças TS órfãs portadas: os padrões de limite de `background.tsx:25-27` entraram na detecção do bundle (`kore_ui_js.py:291`); rótulo da aba de plugins → "Loja de plugins". Itens não portáveis por desenho: 6 seções do `settings-kore.tsx`, lifecycle do `plugin-host.tsx` (o daemon já filtra instalados/habilitados), auto-upgrade por SHA do `kore-bridge.ts` (Linux usa perfil Nix) e handlers IPC do app empacotado.

Regressões em `tests/test_kore_providers.py` usam ids fictícios (`alpha`, `beta`) para provar genericidade: múltiplos providers, idempotência, chave por provider, override por env, não exposição, teste de endpoint com resposta falsa e endpoints do daemon. Verificação final: **108 passed**, `compileall`, `node --check`, `git diff --cached --check` e `nix build …` EXIT=0.
