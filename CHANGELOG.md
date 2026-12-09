# Changelog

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
