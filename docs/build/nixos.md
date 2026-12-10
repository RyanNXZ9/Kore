# Kore no Linux/NixOS (rootless)

Este documento descreve o port Linux do Kore depois da simplificação rootless:
sem `sudo`, sem `iptables`, sem `systemd-run` e sem `pip`. O Windows continua
exatamente como antes (`netsh`, registro, PyInstaller).

## O que o flake fornece

- `opencode2-desktop` de `github:numtide/llm-agents.nix` (repack do `.deb`
  oficial, servido pelo cache binário da Numtide).
- Python 3.12, `psutil`, `curl-cffi` e `Pillow` pré-compilados pelo nixpkgs.
- `tor`, `zenity`, `opencode` e `bubblewrap` no `PATH` dos wrappers.
- `kore-setup`, `kore-daemon`, `kore-doctor`, `kore-lane` e
  `opencode-desktop-kore`.
- `checks` (`pytest`) e `formatter` (`nixfmt-rfc-style`).

```bash
nix profile install .#      # persistente (recomendado)
kore-setup                  # integra, sobe o daemon e abre o desktop
kore-doctor                 # diagnóstico
```

### Build local sem Docker

```bash
nix build .#kore .#koreDesktop --out-link result-nixos
./result-nixos/bin/kore-setup
```

Em 10/12/2026, o build nativo dos dois pacotes passou neste NixOS. O executável
`result-nixos/bin/kore-setup --version` respondeu `1.0.15`. Os checks do flake
passaram com 114 testes e 1 skip; no Python do host, 115 testes passaram.
Durante o desenvolvimento, o build usou um snapshot local com os arquivos novos,
pois o flake Git omite arquivos ainda não adicionados ao repositório.

O fluxo de empacotamento usa `bash build_kore.sh` para gerar o backend
`dist/KoreSetup/` e o AppImage com desktop. Flox é uma opção para fornecer as
dependências (`flox activate -- bash build_kore.sh`). `--backend-only`
gera somente o backend. O diretório PyInstaller completo é necessário. Esse
build nativo conserva dependências do ambiente em que foi gerado; não comprova
portabilidade para outras distros. Dependências e uso em [appimage.md](appimage.md).

A descoberta de modelos agora usa `OPENCODE_DB=:memory:` somente no subprocesso
de consulta e reaproveita o cache quando outra consulta está em andamento.
Isso evita a disputa observada com as migrações SQLite do desktop no primeiro
uso; a configuração e o banco de conversas do usuário continuam no runtime
normal. A opção foi confirmada no CLI 2.5.1 com consulta offline sem criar `.db`.

`nix run .#` funciona sem instalar, mas o executável fica em um path transitório
do `/nix/store`. Se o autostart for criado nesse modo, ele deixa de funcionar
depois de um `nix-collect-garbage`. O doctor detecta e avisa; para uso diário,
instale no perfil e rode `kore-setup` de novo.

## Integração com o desktop

O launcher `opencode-desktop-kore` executa o wrapper oficial
`opencode2-desktop` passando o diretório do shim Electron como *app path*. O
shim (`kore_shim/main.js`):

1. lê `KORE_REAL_APP` (o `app.asar` read-only do llm-agents);
2. carrega o app real via `require()`, sem alterar o asar;
3. injeta o loader do Kore (`src/kore_loader.js`) nos renderers;
4. lê o token do daemon do disco a cada boot e autentica `/kore.js`.

O mesmo template de loader é usado pelo patch de `app.asar` em instalações
graváveis, então Python e Electron não divergem. Logs em
`~/.local/share/Kore/logs/shim.log`.

Em instalações read-only **sem** o launcher do flake, o Kore usa uma cópia
shadow em `~/.local/share/Kore/desktop/`. `kore-setup --uninstall` reverte o
patch/shim e remove o autostart.

## Sandbox de rede rootless

O killswitch do Linux não mexe no firewall do host. Ele liga uma flag em
`~/.local/share/Kore/killswitch.flag`; enquanto a flag existe, `zen_lane` inicia
o CLI dentro de um network namespace criado por `bwrap` (user namespaces, sem
root):

```text
opencode (netns isolado)
  HTTP_PROXY=127.0.0.1:41987
        │
  relay TCP 127.0.0.1:41987
        │  UNIX socket 0600
  ProxyBridge (processo pai/supervisor)
        │
  proxy efêmero do Kore → WARP / Tor / proxy custom
```

Dentro do namespace só existe `lo`. Uma conexão direta para a internet falha
com `ENETUNREACH`; o único caminho é o relay, que o processo pai liga ao proxy
real. O filesystem **não** é isolado (`--bind / /`), então `$HOME`, o nix store,
áudio e GPU continuam funcionando.

### DNS

- `KORE_SANDBOX_DNS=host` (padrão): mantém o `/etc/resolv.conf` do host. O
  proxy resolve os nomes; é o modo mais compatível.
- `KORE_SANDBOX_DNS=blocked`: monta `/dev/null` em `/etc/resolv.conf` e um
  `tmpfs` em `/run/systemd/resolve`. Resolução de nomes passa a ser
  responsabilidade exclusiva do proxy upstream.

### Fail-closed e fallback

Com o killswitch ativo, se `bwrap`/user namespaces não estiverem disponíveis, o
lane **recusa executar** (fail-closed) em vez de cair silenciosamente para
tráfego direto. Para aceitar o modo apenas-proxy:

```bash
KORE_SANDBOX_FALLBACK=1 kore-lane ...
```

`--server` e `--standalone` nunca são sandboxados: o host precisa alcançar o
servidor. O lane avisa e mantém o proxy explícito.

### Desktop

O desktop recebe `HTTP_PROXY`/`HTTPS_PROXY` apontando para o proxy local. O
sandbox do Electron é opt-in porque GPU/áudio/IPC variam por driver:

```bash
KORE_SANDBOX_DESKTOP=1 kore-setup
```

Sem a variável, o desktop roda apenas com as variáveis de proxy.

## Variáveis de ambiente

| Variável | Uso |
| --- | --- |
| `KORE_DESKTOP_ENTRY` | wrapper oficial do OpenCode Desktop |
| `KORE_REAL_APP` | caminho do `app.asar` real |
| `KORE_DESKTOP_RUNTIME` | binário Electron por trás do wrapper |
| `KORE_DESKTOP_SHIM` | launcher `opencode-desktop-kore` |
| `KORE_OPENCODE_CLI` | CLI real do OpenCode (ignora shims do Kore) |
| `KORE_BWRAP` | caminho do `bwrap` |
| `KORE_SANDBOX_DNS` | `host` (padrão) ou `blocked` |
| `KORE_SANDBOX_FALLBACK` | `1` permite rodar sem sandbox quando indisponível |
| `KORE_SANDBOX_DESKTOP` | `1` ativa o sandbox do desktop |
| `KORE_SANDBOX_PORT` | porta do relay dentro do namespace (padrão `41987`) |
| `KORE_DAEMON_BIN` | binário/wrapper usado pelo autostart e `spawn_detached` |

## Requisitos do kernel

O `bwrap` precisa de user namespaces não privilegiados:

```bash
cat /proc/sys/kernel/unprivileged_userns_clone   # 1
cat /proc/sys/user/max_user_namespaces          # > 0
```

Em NixOS, o padrão já habilita. Em kernels endurecidos (por exemplo, alguns
perfis do Debian/Ubuntu ou `kernel.unprivileged_userns_clone=0`), o doctor
mostra o motivo e o lane falha fechado; não há tentativa de usar root.

Teste rápido:

```bash
bwrap --unshare-net --unshare-pid --dev-bind /dev /dev --proc /proc \
      --bind / / -- sh -c 'ip addr 2>/dev/null || true'
```

## Temas e cores (paridade Windows)

No Windows, temas, paletas ASCII e fontes são aplicados nativamente pelo app
Kore em `Opencode/opencode-dev/packages/app/src/kore/`. No Linux/NixOS, o
OpenCode Desktop é o pacote stock e a UI do Kore entra por injeção: o loader
(`kore_loader.js`) carrega `/kore.js` do daemon e o `THEME_JS` aplica o CSS.

Fluxo:

```text
Ctrl+Shift+K → Aparência & Temas → POST /api/themes/*
  → ~/.local/share/Kore/desktop_theme.json
  → GET /appearance?rev=<revision> (alias: /themes/state)
  → THEME_JS.paint() → <style> + data-tc-theme + data-color-scheme
  → #nx-ascii-bg (cena ASCII) / #nx-wp-bg (wallpaper)
```

O estado fica em `desktop_theme.json`; o cache do renderer em
`localStorage['opennexus.desktop.theme.v2']`. Trocar de tema leva até 2 s
(poll do daemon). `catalog_state()['ready']` considera o modo de integração:
no flake, o shim Electron conta como integrado (`KORE_DESKTOP_ENTRY` /
`~/.nix-profile/bin/opencode-desktop-kore`).

Diagnóstico:

```bash
curl -s http://127.0.0.1:41990/appearance | head -c 200
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:41990/themes/state
kore-doctor
tail -f ~/.local/share/Kore/logs/shim.log
```

Se o modal abrir mas as cores não mudarem, confirme que o daemon em execução é
o build atual (`nix profile install .#` e rode `kore-setup` de novo): as rotas
`/themes/state`, `/themes/wallpaper` e `/themes/ascii_scenes.js` só existem na
versão corrigida. Erros `libEGL.so.1` no log vêm do Chromium em fallback de GPU
(`--use-gl=disabled`); o canvas 2D continua funcionando em software.

## Troubleshooting

- **`bubblewrap (bwrap) não encontrado`**: use o wrapper do flake
  (`KORE_BWRAP` já aponta para o store) ou instale `bubblewrap`.
- **`bwrap não conseguiu criar o sandbox`**: user namespaces bloqueados por
  sysctl/AppArmor/seccomp. Ajuste o kernel ou use `KORE_SANDBOX_FALLBACK=1`.
- **Desktop abre sem a UI do Kore**: confira `KORE_REAL_APP` e o log do shim;
  rode `kore-doctor`.
- **Autostart morre após `nix-collect-garbage`**: instale com
  `nix profile install .#` e rode `kore-setup`.
- **Proxy não sobe**: veja `~/.local/share/Kore/logs/` e `kore-doctor`.

## Créditos

- Projeto Kore original: RyanNXZ9.
- Port Linux/NixOS v1.1.0 (XDG, shim Electron, flake): Miguel B. P.
- Esta simplificação rootless preserva o commit original `07ee3d70` e os
  caminhos Windows.
