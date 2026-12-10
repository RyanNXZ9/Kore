# Auditoria de Miguel B. P. e distribuição Linux

Referência: branch `feat/linux-nixos-rootless`, HEAD `deaa29c6`, base comum
`959040c0` (v1.0.9). Inventário consultado em 2026-12-10 com `git log --all
--author='Miguel'`, `git show` e `git diff 959040c0..deaa29c6`. O delta acumulado
contém **85 arquivos, 12.670 inserções e 1.006 remoções**, além do binário usque.
O commit de integração também incorpora trabalho do autor oficial: autoria do
commit não implica autoria original de todas as suas linhas.

## Os oito commits

| Commit | Data | Arquivos no commit | Mudança e contrato preservado |
|---|---|---:|---|
| `07ee3d70` | 09/12 | 26 | Port Linux: XDG, subprocessos sem flags Windows, descoberta do desktop/CLI, Tor, VPN, flake, shim e testes. Windows continua com seus ramos próprios. |
| `8291790e` | 09/12 | 24 | Runtime Electron composto, loader sem alterar ASAR, sandbox de rede sem root, mutexes, vida dos workers, diagnóstico e instalação CLI. |
| `e83c02b4` | 09/12 | 1 | Launcher aplica proxy `:41987` e substitui instâncias antigas do desktop. O teste do AppImage usa um namespace de processos separado. |
| `0ca2bcf4` | 09/12 | 15 | Temas/Spotify no Linux, watchdog de workers, identidade do gateway e tratamento de limites. |
| `bef3a8aa` | 09/12 | 9 | Paridade de temas, modal, menções e correções visuais. |
| `1ec3eac5` | 10/12 | 11 | Evita reflow e mudanças de layout, reduz o trabalho do runtime injetado e corrige recarga do loader. |
| `54f07dcf` | 10/12 | 7 | Orçamentos de desempenho verificáveis, testes e relatório de traces. |
| `deaa29c6` | 10/12 | 55 | Integra oficial v1.0.15, usque Linux, memória, retomada/rotação, plugins e providers genéricos no daemon. |

As contagens por commit se sobrepõem. As versões antigas citadas nos títulos
dos primeiros commits são históricas; a versão distribuída continua **1.0.15**.

## Inventário dos 85 arquivos do delta

Os caminhos abreviados de TypeScript abaixo são relativos a
`Opencode/opencode-dev/`; os demais são relativos à raiz.

| Área | Arquivos |
|---|---|
| Build, versão e distribuição (9) | `.gitignore`, `CHANGELOG.md`, `Kore.spec`, `README.md`, `build_kore.ps1`, `build_kore.sh`, `flake.lock`, `flake.nix`, `latest.json` |
| Recurso e versão (5) | `assets/README.md`, `assets/usque`, `assets/usque-linux.sha256`, `assets/usque.sha256`, `version_info.txt` |
| Shim (3) | `kore_shim/main.js`, `kore_shim/opencode-desktop-kore.sh`, `kore_shim/package.json` |
| Integração e UI Python (10) | `src/doctor.py`, `src/kore_asar.py`, `src/kore_common.py`, `src/kore_daemon.py`, `src/kore_loader.js`, `src/kore_network.py`, `src/kore_providers.py`, `src/kore_providers_defaults.json`, `src/kore_setup.py`, `src/kore_ui_js.py` |
| Rede, processo e retomada (17) | `src/account_pool.py`, `src/auto_resume.py`, `src/kore_sandbox.py`, `src/model_fallback.py`, `src/ouc_common.py`, `src/ouc_firewall.py`, `src/ouc_migrate.py`, `src/proxy_chain.py`, `src/tor_manager.py`, `src/vpn_detect.py`, `src/wall_watch.py`, `src/warp_embedded.py`, `src/warp_keeper.py`, `src/win_job.py`, `src/zen_guard.py`, `src/zen_lane.py`, `src/zen_proxy.py` |
| Gateway, memória, temas e mídia (7) | `src/opennexus_gateway.py`, `src/opennexus_memory.py`, `src/opennexus_prism_js.py`, `src/opennexus_spotify.py`, `src/opennexus_spotify_audio.py`, `src/opennexus_spotify_js.py`, `src/opennexus_themes.py` |
| App vendorizado: relay e integração (7) | `kore-relay/src/daemon.ts`, `packages/app/src/home/projects/view.tsx`, `packages/app/src/kore/api.ts`, `packages/app/src/kore/background.tsx`, `packages/app/src/kore/relay.ts`, `packages/desktop/src/main/kore-bridge.ts`, `packages/desktop/src/main/service/background-service.ts` |
| App vendorizado: plugins e configurações (7) | `packages/app/src/kore/plugin-host.css`, `packages/app/src/kore/plugin-host.tsx`, `packages/app/src/kore/settings-kore.css`, `packages/app/src/kore/settings-kore.tsx`, `packages/app/src/kore/settings-plugins.tsx`, `packages/app/test-browser/kore-plugin-lifecycle.test.ts`, `packages/gui-plugins/src/updater/kore-github.ts` |
| App vendorizado: idioma e limites (3) | `packages/app/src/runtime/i18n/br.ts`, `packages/app/src/runtime/i18n/en.ts`, `packages/app/src/session/usage-exceeded-dialogs.tsx` |
| Verificação (8) | `scripts/perf_trace_report.py`, `tests/test_kore.py`, `tests/test_kore_providers.py`, `tests/test_linux_rootless.py`, `tests/test_perf_trace_report.py`, `tests/test_performance_budget.py`, `tests/test_v1015_linux_compat.py`, `tests/test_wall_rotation.py` |
| Documentação (9) | `docs/diagnostico-ui-kore.md`, `docs/diagnostico-visual-temas.md`, `docs/electron-performance.md`, `docs/gateway-reset-e-429.md`, `docs/linux-nixos.md`, `docs/mapa-divergencias-oficial-v1.0.15.md`, `docs/performance-trace-analysis.md`, `docs/plans/linux-nixos-rootless.md`, `docs/relatorio-testes-finais-linux.md` |

## Resultado da revisão para portabilidade

O Linux já estava implementado no backend. O obstáculo principal era reunir o
runtime e seus executáveis fora do Nix. O AppImage mantém a composição existente:
desktop oficial **2.5.1** + shim + daemon Python do fork. Os módulos de temas,
plugins, desempenho, gateway, memória, providers e rede continuam sendo os do
repositório.

| Problema encontrado | Tratamento no empacotamento portátil |
|---|---|
| `dict(pyz, a.scripts, ...)` na spec não é uma chamada Python válida para montar os argumentos do `EXE` | Argumentos posicionais e opções separados; mantém onefile Windows e onedir Linux. |
| Linux usava `exclude_binaries=True` sem `COLLECT` | Distribui o diretório completo do PyInstaller, incluindo bibliotecas, Pillow, loader, defaults e usque. |
| Instalador copiava somente o executável congelado, com nome `Kore.exe` | Cópia do `.exe` restrita ao Windows; o Linux conserva o bundle completo. |
| Daemon/autostart poderiam ficar em uma montagem temporária do AppImage | Runtime completo copiado para XDG, identificado pelo conteúdo e protegido por lock antes do primeiro processo. |
| Workers, lane, uninstall e sandbox assumiam interpretador Python ou arquivo `.py` | Pontos de entrada explícitos no executável congelado; wrapper persistente compartilhado. |
| Autostart usava quoting de shell em `Exec` XDG | Escape conforme Desktop Entry Specification, incluindo espaço, `$`, aspas e `%`. |
| Bibliotecas e ferramentas eram fornecidas por wrappers Nix | O build atual usa Flox para compilar e conserva dependências nativas do store; não herda a portabilidade do artefato Docker anterior. |
| Desktop também resolve CLI e sidecars ao lado do executável Electron | Espelha recursos com links relativos, conforme a composição Nix; mantém a versão upstream nos metadados do shim e a versão Kore na UI/daemon. |
| O nome portátil `kore-desktop` não era reconhecido pela detecção de processos | Incluído na descoberta compartilhada, coberto por teste com processo real. |
| Consultas concorrentes de modelos iniciavam servidores standalone sobre o SQLite do desktop durante as migrações | Descoberta usa banco em memória por subprocesso e lock sem bloquear os demais leitores do cache; incluído no build AppImage atual. |
| Build no host NixOS usa as bibliotecas locais | Build direto com Flox e auditoria ELF informativa no manifesto. O fluxo Ubuntu/Docker foi removido a pedido do usuário. |
| Atualizador do desktop upstream poderia tentar trocar o pacote Kore | Remove configuração de atualização upstream e metadados `APPIMAGE` dos processos do desktop. |

O sandbox de rede continua dependendo dos namespaces permitidos pelo kernel.
O sandbox do Chromium também precisa de suporte do host; o launcher distribuído
não acrescenta `--no-sandbox`.

## Diferenças de superfície já existentes

O build da raiz **não compila o app TypeScript vendorizado**. Logo, recursos
implementados somente nessa árvore (Auto JB, perfil/badges e Discord RPC) não
passam a existir no AppImage. A contagem de 415 skills também não foi confirmada
no desktop upstream. Esses limites já estavam registrados no relatório Linux
anterior e devem continuar explícitos.

O provider genérico Python segue o formato do OpenCode e preserva remoção/troca
de chaves; o default XingChi permanece nos dados. O bridge TypeScript ainda
contém a integração original específica e não é executado por este pacote.
Consultar `/models` com sucesso não comprova geração nem ativação no seletor.

Ver comandos de build, matriz efetivamente testada e limitações atuais em
[appimage.md](../build/appimage.md).
