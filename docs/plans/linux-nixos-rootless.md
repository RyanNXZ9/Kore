# Plano — Simplificação e qualidade do port Linux/NixOS (rootless)

## Objetivo

Simplificar e elevar a qualidade do port Linux/NixOS do Kore, sem alterar o comportamento
existente no Windows, usando `llm-agents#opencode2-desktop` no flake, pacotes Python
pré-compilados do nixpkgs e **nenhum passo com sudo**.

## Requisitos

- Usar `github:numtide/llm-agents.nix#opencode2-desktop` como fonte do OpenCode Desktop.
- Usar cache binário da Numtide e nixpkgs 25.11; nada de `pip` nem compilação.
- Substituir o killswitch Linux com `iptables`/root por sandbox rootless com `bubblewrap`.
- Instalação, daemon, autostart e integração desktop sem sudo.
- Preservar o commit `07ee3d70`, a autoria do port original e os caminhos Windows.

## Decisão técnica: sandbox rootless

`bwrap` (unprivileged, user namespaces) + network namespace + relay UNIX socket:

```text
opencode (netns isolado)
  HTTP_PROXY=127.0.0.1:41987
        │
  relay TCP 127.0.0.1:41987
        │  (UNIX socket 0600)
  bridge no processo pai/supervisor
        │
  proxy local do Kore (WARP/Tor/custom)
```

Evidências:

- `bubblewrap 0.13.1` funciona sem sudo.
- `--unshare-net --unshare-pid` bloqueia `1.1.1.1:80` com `Network is unreachable`.
- Relay TCP → UNIX socket → proxy funciona (`PROXIED:ping`).
- `systemd-run --user -p IPAddressDeny=any` não bloqueou o tráfego externo; não será usado.
- `iptables`/`nftables` no namespace do host exigem root; dentro de um user namespace só
  isolam o próprio sandbox, que é o que o `bwrap` já faz.

O sandbox isola **rede**, não filesystem: o app mantém acesso ao `$HOME` e ao `/nix/store`.

## Fases

### Fase 0 — Baseline

- Branch `feat/linux-nixos-rootless`, sem reescrever `07ee3d70`.
- Baseline: `pytest` (6 testes) e `git status` limpo.

### Fase 1 — Flake e empacotamento

Arquivos: `flake.nix`, `flake.lock`.

- Input separado `inputs.llm-agents.url = "github:numtide/llm-agents.nix";` sem `follows`.
- `nixConfig` com `https://cache.numtide.com` e a chave pública da Numtide.
- `opencodeDesktop = llm-agents.packages.${system}.opencode2-desktop`.
- Expor `KORE_DESKTOP_ENTRY`, `KORE_REAL_APP` e `KORE_OPENCODE_CLI`.
- `runtimePaths`: adicionar `bubblewrap`; remover `iptables`.
- Manter `python312.withPackages` (`psutil`, `curl-cffi`, `pillow`); `pytest` no devShell/check.
- `meta.homepage`, `meta.mainProgram`, `checks`, `formatter`.
- Critério: `nix build .#` e `nix flake check` passam usando cache.

### Fase 2 — Sandbox rootless

Arquivos: `src/kore_sandbox.py` (novo), `src/zen_lane.py`, `src/ouc_firewall.py`,
`src/warp_keeper.py`, `src/doctor.py`, `src/kore_setup.py`, `tests/test_sandbox.py`.

- Corrigir `creationflags` no Linux em `tor_manager.py` e `account_pool.py`.
- `sandbox_supported()`: valida `bwrap`, `--unshare-net --unshare-pid` e userns.
- `ProxyBridge`: UNIX socket → `127.0.0.1:<porta>`.
- `build_bwrap_command()` e `launch_sandboxed()` (foreground e supervisor destacado).
- Modo interno `--sandbox-child` para o relay dentro do namespace.
- `zen_lane` usa o sandbox e remove `systemd-run`.
- `ouc_firewall` Linux vira flag + sandbox; caminho Windows com `netsh` intacto.
- `warp_keeper` sem guard `is_admin()` no Linux.
- `doctor` reporta sandbox/userns e remove mensagem de iptables.
- Critério: CLI roda em `bwrap`, proxy funciona, conexão direta falha, sem sudo/iptables.

### Fase 3 — Desktop, shim e autostart

Arquivos: `kore_shim/opencode-desktop-kore.sh`, `kore_shim/main.js`,
`src/kore_setup.py`, `src/kore_common.py`, `src/kore_asar.py`, `flake.nix`.

- Launcher prefere `KORE_DESKTOP_ENTRY`/`KORE_REAL_APP`; usa o wrapper `opencode2-desktop`
  como entry e passa o shim como app path, sem `grep` de store paths.
- Exportar `HTTP_PROXY`/`HTTPS_PROXY`/`NO_PROXY` para `127.0.0.1:41987`.
- Sandbox do desktop opt-in (`KORE_SANDBOX_DESKTOP=1`), com fallback env-only.
- `daemon_launch_command()` prefere o wrapper `kore-daemon` estável do perfil.
- Autostart XDG aponta para comando estável; doctor avisa sobre path transitório de `nix run`.
- `kore_asar._electron_bin`/`_ensure_shadow` usam `KORE_DESKTOP_ENTRY`.
- Critério: `nix run .#` e `nix run .#opencode-desktop-kore` abrem o app sem sudo.

### Fase 4 — Simplificação e qualidade

Arquivos: `src/ouc_common.py`, `src/kore_asar.py`, `kore_shim/main.js`,
`src/kore_loader.js` (novo template), `src/doctor.py`, `src/zen_lane.py`, `tests/`.

- Consolidar o loader JS em uma única fonte usada pelo patch e pelo shim.
- Simplificar `_find_opencode_desktop_linux` com lista única e helper de validação.
- Doctor com mensagens Linux corretas; sem `install.bat`, `schtasks`, `warp-cli.exe`.
- Auditoria de `creationflags`, `windll`, `wintypes`, `powershell`, `netsh`, `.exe`.
- Testes de loader, descoberta, autostart, doctor e guards de plataforma.
- Critério: suíte completa passando, doctor sem mensagens Windows, loader idêntico.

### Fase 5 — Documentação e créditos

Arquivos: `README.md`, `docs/linux-nixos.md`, `CHANGELOG.md`.

- README NixOS sem `pip`; `nix profile install` para persistência; `nix run` é efêmero.
- Explicar llm-agents/cache, sandbox rootless, userns, DNS e fallback.
- Manter instruções Windows.
- `CHANGELOG` com crédito ao autor do port Linux/NixOS e ao projeto Kore original.
- Critério: documentação reproduzível em máquina limpa, sem sudo.

## Dependências

- `nixpkgs` 25.11 e input separado `llm-agents`.
- `llm-agents#opencode2-desktop` 2.5.0 (cache Numtide).
- `bubblewrap` 0.13.1 com user namespaces.
- Python 3.12 do nixpkgs com `psutil`, `curl-cffi`, `pillow`, `pytest`.
- `tor`, `zenity`, `opencode`; opcionais `xdotool`, `dbus-send`, `pactl`.
- Windows: `netsh`/registro/PyInstaller permanecem inalterados.

## Riscos

- **HIGH — userns indisponível:** doctor detecta, lane cai para proxy cooperativo, nunca pede root.
- **HIGH — Electron no bwrap:** sandbox do desktop opt-in, fallback env-only.
- **MEDIUM — DNS não tunelado:** opção `blocked|host`; default conservador até validar.
- **MEDIUM — `--server`/`--standalone`:** detectar `--server` e não sandboxar, com aviso.
- **MEDIUM — cache/pin do llm-agents:** pin no `flake.lock` e `nix build` antes de mesclar.
- **MEDIUM — autostart com path de `nix run`:** recomendar perfil e avisar no doctor.
- **MEDIUM — bugs Linux escondidos:** auditoria de plataforma + testes.
- **LOW — refatoração do loader/descoberta:** testes e fallbacks.
- **LOW — percepção sobre o autor original:** commits pequenos, sem reescrever histórico, créditos.

## Complexidade estimada

**HIGH** — 6 a 8 dias; sandbox do Electron opcional adiciona ~2 dias.

## Critérios de sucesso

- [ ] `nix build .#` e `nix flake check` passam usando cache, sem compilar Python/C/Node.
- [ ] `kore-doctor` no Linux reporta bwrap/userns, desktop do llm-agents, proxy e autostart.
- [ ] Killswitch ativo: CLI em `bwrap`, conexão direta falha, proxy funciona, sem sudo/iptables.
- [ ] Desktop abre com a UI do Kore e o CLI embutido herda o proxy.
- [ ] Testes atuais e novos passam.
- [ ] Doctor sem comandos Windows no Linux.
- [ ] README sem `pip` no NixOS e com instalação persistente sem sudo.
- [ ] Commit `07ee3d70` e autoria original intactos; créditos no changelog.
- [ ] Caminhos Windows inalterados.
