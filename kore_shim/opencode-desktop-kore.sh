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

# Passa o diretório do shim como app path: o Electron carrega main.js do Kore,
# que por sua vez carrega o app real sem modificar o asar.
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
