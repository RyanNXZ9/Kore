# Relatório final de testes — paridade Windows → Linux (v1.0.15)

Gerado em 2026-12-10. Base: fork Linux/NixOS `54f07dcf` + integração oficial v1.0.15 (41 arquivos) + correções de compatibilidade documentadas em `docs/mapa-divergencias-oficial-v1.0.15.md` §10/§10.1.

**Invariante adotado:** toda mudança precisa funcionar nos dois sistemas; onde o oficial assumia Windows, a correção é feita com guarda de plataforma (`os.name`/`sys.platform`/`process.platform`), preservando o caminho Windows original.

## 1. Inventário de funcionalidades (pesquisa)

Fonte: `README.md:48-69` (same list in `origin/main:README.md`), rotas em `src/kore_daemon.py:194-231` e endpoints POST em `:249-375`.

| Recurso (Windows) | Equivalente Linux | Como foi verificado |
|---|---|---|
| Troca automática de IP (WARP/Tor/Proxy/VPN/Clean) | mesmos modos; WARP CLI **ou** backend embutido `usque` | live: `mode=warp`, `warp_connected=true`; proxy `:41987` e relay `:41992` com `warp=on`; testes de rotação em `tests/test_wall_rotation.py` |
| Guard + detector de limite | `zen_guard` + `wall_watch` (SQLite read-only) | worker PID ativo; `/api/status` com `guard_running=true`; 12 testes de wall/rotação |
| Gateway local `:4199` com impersonation | idem (`curl_cffi`) | start/stop manual via POST `/api/gateway`; porta aberta e fechada; `impersonate_available=true` |
| 53 cenas ASCII, temas, mascotes | mesmos módulos,untados por `/kore.js` | `GET /api/themes`: 11 temas, 53 cenas, 3 mascotes; `/appearance` 200; `/themes/ascii_scenes.js` 123 KB; `POST /api/themes/select` idempotente (tema preservado) |
| 415 skills offline | pacote do app; no repo há 9 diretórios de exemplo em `Opencode/opencode-dev/.opencode/skills` | **parcial**: contagem de 415 não é verificável no runtime Linux porque o shim usa o `app.asar` upstream; sinalizado como não verificado |
| Auto JB | implementado em `settings-kore.tsx:1133` do app TS | **não disponível no shim Linux** (o app TS não é o runtime Linux); o bundle injetado não contém esse controle |
| Loja de plugins | daemon + `kore_plugins.py` | `GET /api/plugins` → 6 plugins do registry `kore-plugins.vercel.app`, `registry_ok=true`; `/api/plugins/bundle` 200 |
| Perfil, badges, Discord Rich Presence | código no app TS / bridge Electron | **não exercitável no shim Linux**; ponte IPC do app empacotado não é usada pelo runtime Nix |
| Atualizações automáticas | updater ignora `.exe` fora do Windows | guarda estática em `kore-github.ts` (manifest `.exe` ignorado e spawn bloqueado) |
| Instalador `KoreSetup.exe` | flake Nix / `build_kore.sh` | `nix build .#kore .#koreDesktop` EXIT=0 |
| Autostart via registry | XDG `~/.config/autostart/kore.desktop` | arquivo presente, atualizado em 14:54 |
| Job Objects / mutexes nomeados | `pdeathsig` + `flock` | testes `test_preexec_fn_matches_platform`, `test_rotate_lock_ctx_serializes_on_posix` |
| Killswitch `netsh` | bubblewrap rootless (`zen_lane`) | `install_killswitch()` retorna ramo Linux sem `is_admin()`; código inspecionado |

## 2. Testes manuais realizados no sistema em execução

Todas as chamadas usaram `127.0.0.1:41990`; o token local foi lido apenas em memória, nunca exibido.

| Teste | Comando/endpoint | Resultado |
|---|---|---|
| Saúde/versão | `GET /health` | `{"ok":true,"product":"Kore","version":"1.0.15"}` |
| Status completo | `GET /api/status` | `version=1.0.15`, chaves incluem `warp_embedded`; `mode=warp`, IP público ativo, `keeper/guard/proxy=true` |
| WARP embutido | `GET /api/warp-embedded` | `backend=embedded`, `enabled=true`, `ready=true`, `usque_pid` ativo, `binary_ok=true`, `registered=true` |
| Portas | `ss -ltnp` | `:41990`, `:41987`, `:41992`, `:41993` escutando |
| Túnel clássico | `curl -x :41987 https://1.1.1.1/cdn-cgi/trace` | `ip=…`, `colo=GRU`, `warp=on` |
| Relay embutido | `curl -x :41992 https://1.1.1.1/cdn-cgi/trace` | `warp=on`, `colo=GRU` |
| Binário Linux | `assets/usque --help`, `register --help`, `http-proxy --help` | subcomandos e flags `-c`, `-p`, `--always-reconnect`, `--http2`, `--accept-tos` presentes; SHA validado |
| Memória CRUD | POST `/api/memory` `add`→`delete`→`clear_project` com chave temporária | `add ok`, `count=1`; listagem 1; `removed`; `cleared`; pasta final só `index.json` |
| Gateway | POST `/api/gateway` `start`→`stop` | `running=true` e `:4199` aberta; depois `running=false`, porta fechada, config restaurada |
| Tema | POST `/api/themes/select` com tema atual | `ok=true`, `selected=ascii:aurora` antes e depois |
| Catálogos/IO | `GET` de `/api/themes`, `/api/plugins`, `/api/plugins/bundle`, `/api/logs`, `/api/doctor`, `/api/selftest`, `/api/gateway`, `/usage/stats`, `/spotify/state`, `/api/memory`, `/appearance`, `/themes/state`, `/themes/ascii_scenes.js` | todos **200**; selftest `exit_code=0` e 5 itens sem falha; doctor `ok=true` |
| Wallpaper sem imagem | `GET /wallpaper/image` | 404 esperado (`opennexus_themes.wallpaper_bytes()` vazio) |
| UI injetada | `GET /kore.js?t=…` | 262 KB, 6 marcadores de `api/memory`/`warp_embedded`/`learned_memory` |
| Shim Electron | `~/.local/share/Kore/logs/shim.log` | lane `:41987` aplicada, loader injetado em `oc://renderer/index.html` |
| Logs do daemon | `~/.local/share/Kore/logs/kore.log` | desde o restart: apenas startup limpo; sem `stale keeper heartbeat` |

Não foram executados ao vivo: `/api/rotate`, `/api/heal-warp`, troca de modo de egress e `/api/shutdown`, para não interromper chats/túnel ativos. Esses fluxos são cobertos pelos testes de rotação e pela leitura dos endpoints.

## 3. Gates do projeto (executados via shell)

| Comando | Resultado |
|---|---|
| `.venv/bin/python -m compileall -q src tests` | OK |
| `.venv/bin/python -m pytest tests -q` (5 execuções consecutivas) | **99 passed** em todas |
| `node --experimental-strip-types --check` em `kore-bridge.ts` e `kore-github.ts` | OK |
| `node --check` no `/kore.js` gerado e `kore_shim/main.js` | OK |
| `git diff --cached --check` | OK |
| `nix build .#checks.x86_64-linux.tests .#kore .#koreDesktop --no-link` | **EXIT=0** |

Typecheck completo do subprojeto `Opencode/opencode-dev` **não executado** (sem `node_modules`/`tsc` no checkout); foi usado o parser de tipos do Node 26 apenas para sintaxe.

## 4. Regressão encontrada e corrigida durante os testes

Os testes `test_wall_rotation.py` passaram a falhar de forma dependente da ordem: com `warp_backend=embedded` e relay pronto no perfil real, o novo caminho de rotação embutida interceptava testes que simulavam `warp-cli`. Correções:

1. `kore_network.rotate_now` e `zen_guard._rotate`: backend embutido só é usado quando **não há `warp-cli`** ou quando o backend foi explicitamente configurado como `embedded` — antes da correção, o estado ambiente decidia o caminho.
2. `tests/test_wall_rotation.py`: fixture `autouse` desliga `warp_embedded.ready_for_egress()` por padrão, tornando a suíte determinística; a funcionalidade embutida continua ativa em produção e foi validada manualmente na §2.

Após isso, 5 rodadas completas consecutivas: 99 passed em todas.

## 5. Estado de deployed

- Perfil e desktop: `kore-1.0.15` / `kore-desktop-2.5.1`.
- Daemon em execução: store `cjja9lc…‑kore‑1.0.15` (anterior ao último ajuste de gating).
- Build final gerado neste relatório: `8f0nip…‑kore‑1.0.15` (contém o gating corrigido e a fixture).
- Para rodar exatamente o código final, é necessário `nix profile upgrade Kore` e reiniciar o daemon mais uma vez. Nenhuma dessas ações foi executada nesta rodada de testes.

## 6. Conclusão

Todas as funcionalidades verificáveis no runtime Linux estão operacionais, incluindo WARP embutido com binário Linux e gateway. Os únicos itens sem paridade no Linux são recursos implementados exclusivamente no app TypeScript empacotado do Windows (Auto JB, perfil/badges, Discord RPC, updater `.exe`) e a contagem exata das 415 skills, que depende do `app.asar` upstream. Nenhum desses impedimentos é uma falha do daemon Linux; são diferenças de superfície de UI/empacotamento.
