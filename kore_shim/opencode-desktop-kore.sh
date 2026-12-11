#!/usr/bin/env bash
# Kore — launcher do OpenCode Desktop integrado (shim Electron), NixOS/Linux.
#
# O runtime ai.opencode do pacote oficial IGNORA o app path passado por argv
# (carrega sempre o resources/app.asar embutido nele mesmo), então o shim
# precisa de um Electron puro — que honra o caminho do app em argv[1]. No
# flake, @ELECTRON_BIN@ é o electron_44 do nixpkgs (mesmo major do Electron
# embutido no app oficial) e @REAL_APP@ aponta para o app.asar do
# opencode2-desktop (llm-agents), reaproveitando os recursos do pacote.
# Fora do flake, o launcher descobre electron e app.asar em runtime; sem um
# Electron puro, cai no wrapper oficial (comportamento antigo, pode abrir o
# app sem a UI do Kore dependendo do runtime).
set -u

SHIM_DIR='@SHIM_DIR@'
ELECTRON_BIN='@ELECTRON_BIN@'
DESKTOP_ENTRY='@DESKTOP_ENTRY@'
REAL_APP='@REAL_APP@'
COMPOSED='@COMPOSED@'

KORE_DIR="${KORE_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/Kore}"
LOG_DIR="$KORE_DIR/logs"
mkdir -p "$LOG_DIR" 2>/dev/null

fail() { echo "kore: $*" >&2; exit 1; }

# Overrides explícitos (ambiente) têm precedência sobre os valores do flake.
[ -n "${KORE_ELECTRON:-}" ] && ELECTRON_BIN="$KORE_ELECTRON"
[ -n "${KORE_DESKTOP_ENTRY:-}" ] && DESKTOP_ENTRY="$KORE_DESKTOP_ENTRY"
[ -n "${KORE_REAL_APP:-}" ] && REAL_APP="$KORE_REAL_APP"

find_electron() {
  local p d
  p="$(command -v electron 2>/dev/null)" && { readlink -f "$p"; return 0; }
  for d in "$HOME/.nix-profile/bin" "/etc/profiles/per-user/${USER:-}/bin" \
           "/run/current-system/sw/bin" \
           "${XDG_STATE_HOME:-$HOME/.local/state}/nix/profiles/profile/bin"; do
    if [ -x "$d/electron" ]; then readlink -f "$d/electron"; return 0; fi
  done
  return 1
}

find_entry() {
  local p
  for name in opencode2-desktop opencode-desktop; do
    p="$(command -v "$name" 2>/dev/null)" && { readlink -f "$p"; return 0; }
  done
  local d
  for d in "$HOME/.nix-profile/bin" "/etc/profiles/per-user/${USER:-}/bin" \
           "/run/current-system/sw/bin" \
           "${XDG_STATE_HOME:-$HOME/.local/state}/nix/profiles/profile/bin"; do
    for name in opencode2-desktop opencode-desktop; do
      if [ -x "$d/$name" ]; then readlink -f "$d/$name"; return 0; fi
    done
  done
  local base
  for base in "$PWD" "$HOME"; do
    for p in "$base"/.flox/run/*/bin/opencode2-desktop "$base"/.flox/run/*/bin/opencode-desktop; do
      if [ -x "$p" ]; then readlink -f "$p"; return 0; fi
    done
  done
  return 1
}

# Electron puro (honra argv). Sem ele, resolve o wrapper oficial como fallback.
if [ -z "$ELECTRON_BIN" ] || [ ! -x "$ELECTRON_BIN" ]; then
  ELECTRON_BIN="$(find_electron 2>/dev/null)" || ELECTRON_BIN=''
fi
if [ -z "$ELECTRON_BIN" ] && [ -z "$DESKTOP_ENTRY" ]; then
  DESKTOP_ENTRY="$(find_entry)" || fail "nem Electron puro nem OpenCode Desktop encontrados (procurei electron/opencode2-desktop no PATH e nos perfis nix)."
fi

if [ -n "$DESKTOP_ENTRY" ]; then
  [ -x "$DESKTOP_ENTRY" ] || fail "entrypoint do OpenCode Desktop não é executável: $DESKTOP_ENTRY"
fi

# O flake injeta o app.asar real. Sem ele, procura ao lado do pacote/wrapper.
if [ -z "$REAL_APP" ] || [ ! -f "$REAL_APP" ]; then
  if [ -z "$DESKTOP_ENTRY" ]; then
    DESKTOP_ENTRY="$(find_entry)" || fail "OpenCode Desktop não encontrado (procurei opencode2-desktop/opencode-desktop no PATH e nos perfis nix)."
  fi
  pkg="$(dirname "$(dirname "$DESKTOP_ENTRY")")"
  for c in "$pkg"/libexec/*/resources/app.asar "$pkg"/opt/*/resources/app.asar \
           "$pkg"/lib/*/resources/app.asar "$pkg"/resources/app.asar; do
    if [ -f "$c" ]; then REAL_APP="$c"; break; fi
  done
fi
if [ -z "$REAL_APP" ] && [ -n "$DESKTOP_ENTRY" ]; then
  # Wrapper do nix pode embutir o caminho do asar no próprio binário.
  REAL_APP="$(grep -aoE "/nix/store/[a-zA-Z0-9._/+~-]+/resources/app\.asar" "$DESKTOP_ENTRY" 2>/dev/null | head -n1)"
fi
[ -n "$REAL_APP" ] && [ -f "$REAL_APP" ] || fail "app.asar não encontrado para o OpenCode Desktop"

export KORE_REAL_APP="$REAL_APP"
export KORE_REAL_RESOURCES="$(dirname "$REAL_APP")"
export KORE_DIR="$KORE_DIR"
export KORE_TOKEN_FILE="$KORE_DIR/run/daemon.token"
export KORE_SHIM_LOG="$LOG_DIR/shim.log"

# Fluxo de conexão do Kore: o tráfego do app (e do CLI opencode que ele
# engendra) precisa passar pelo proxy do lane do Kore — o mesmo env que
# kore_setup._desktop_env aplica. Deve casar com ouc_common.SERVICE_PROXY_PORT
# (41987). Sem o proxy no ar, segue só com a UI e registra o aviso.
PROXY_PORT="${KORE_PROXY_PORT:-41987}"
DAEMON_PORT="${KORE_DAEMON_PORT:-41990}"
proxy_up() {
  (exec 3<>"/dev/tcp/127.0.0.1/$PROXY_PORT") 2>/dev/null
}
daemon_up() {
  (exec 3<>"/dev/tcp/127.0.0.1/$DAEMON_PORT") 2>/dev/null
}
if ! proxy_up; then
  # Kore instalado (token existe) merece espera longa: o keeper pode levar
  # ~1 min para subir o WARP. Sem instalação, espera curta e segue.
  max_wait=4
  [ -f "$KORE_TOKEN_FILE" ] && max_wait=60
  # Sem daemon no ar, tenta subir o nosso (embutido no flake, ao lado do
  # launcher); o daemon é quem gera o keeper/proxy do lane.
  if ! daemon_up; then
    LAUNCHER_DIR="$(dirname "$(readlink -f "$0")")"
    if [ -x "$LAUNCHER_DIR/kore-daemon" ]; then
      echo "kore: daemon do Kore não está no ar; subindo…"
      log_shim "daemon ausente; iniciando kore-daemon para o lane"
      # Preferir systemd-run: o daemon sobrevive ao fim da sessão do launcher
      # e reinicia sozinho em crash (um daemon morto = lane morta = requests
      # do desktop com ECONNREFUSED). setsid é o fallback sem systemd user.
      if command -v systemd-run >/dev/null 2>&1 && [ -d "${XDG_RUNTIME_DIR:-/run/user/$(id -u)}/systemd" ]; then
        systemctl --user reset-failed kore-daemon 2>/dev/null || true
        systemd-run --user --unit=kore-daemon \
          --property=Restart=on-failure --property=RestartSec=3 \
          "$LAUNCHER_DIR/kore-daemon" >/dev/null 2>&1 \
          || setsid "$LAUNCHER_DIR/kore-daemon" >/dev/null 2>&1 </dev/null &
      else
        setsid "$LAUNCHER_DIR/kore-daemon" >/dev/null 2>&1 </dev/null &
      fi
    fi
  fi
  if [ "$max_wait" -gt 4 ]; then
    echo "kore: aguardando o lane do Kore (WARP) subir em 127.0.0.1:$PROXY_PORT…"
  fi
  i=0
  while [ "$i" -lt $((max_wait * 2)) ] && ! proxy_up; do
    sleep 0.5
    i=$((i + 1))
  done
fi
if proxy_up; then
  HTTP_PROXY="http://127.0.0.1:$PROXY_PORT"
  HTTPS_PROXY="$HTTP_PROXY"
  http_proxy="$HTTP_PROXY"
  https_proxy="$HTTP_PROXY"
  NO_PROXY="127.0.0.1,localhost,::1"
  no_proxy="$NO_PROXY"
  export HTTP_PROXY HTTPS_PROXY http_proxy https_proxy NO_PROXY no_proxy
  msg="lane do Kore ativo em 127.0.0.1:$PROXY_PORT (proxy env aplicado)"
else
  msg="AVISO: lane do Kore (127.0.0.1:$PROXY_PORT) inacessível; tráfego sem proxy/rotação (reset de limite free NÃO vai funcionar)"
fi
printf '[%s] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$msg" >>"$LOG_DIR/shim.log"
echo "kore: $msg"

# Passa o diretório do shim como app path: o Electron carrega main.js do Kore,
# que por sua vez carrega o app real sem modificar o asar.

# O OpenCode Desktop 2.x não usa single-instance lock: se já existe uma
# instância viva, a nova morre com "Managed service port ... already in use"
# (fechar a janela não resolve — o serviço v2 continua em background). Encerra
# a anterior antes de subir a nova; sessões ficam em ~/.local/share/opencode.
stale_main_pids() {
  local p cmd
  pgrep -f "ai\.opencode" 2>/dev/null | while read -r p; do
    cmd="$(tr '\0' ' ' <"/proc/$p/cmdline" 2>/dev/null)"
    case "$cmd" in
      *"--type="*|*crashpad*) ;; # processos filho do Electron
      *"ai.opencode"*) echo "$p" ;;
    esac
  done
}

stale="$(stale_main_pids)"
if [ -n "$stale" ]; then
  printf '[%s] instância anterior do OpenCode Desktop em execução (pid %s); encerrando\n' \
    "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$(echo "$stale" | tr '\n' ' ')" >>"$LOG_DIR/shim.log"
  kill $stale 2>/dev/null
  i=0
  while [ "$i" -lt 10 ] && [ -n "$(stale_main_pids)" ]; do
    sleep 0.5
    i=$((i + 1))
  done
  stale="$(stale_main_pids)"
  [ -n "$stale" ] && kill -9 $stale 2>/dev/null
  sleep 0.3
fi

if [ -n "$COMPOSED" ]; then
  # Modo composto (flake): o wrapper do runtime já aponta para resources/app
  # (Electron) e define KORE_REAL_APP/KORE_REAL_RESOURCES; não passa o SHIM_DIR.
  exec "$DESKTOP_ENTRY" "$@"
fi

if [ -n "$ELECTRON_BIN" ]; then
  exec "$ELECTRON_BIN" "$SHIM_DIR" "$@"
fi
# Fallback: wrapper oficial — só funciona se o runtime dele honrar o argv.
exec "$DESKTOP_ENTRY" "$SHIM_DIR" "$@"
