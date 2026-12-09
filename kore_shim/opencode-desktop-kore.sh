#!/usr/bin/env bash
# Kore — launcher do OpenCode Desktop integrado (shim Electron), NixOS/Linux.
# Descobre a instalação real do OpenCode Desktop em runtime (nix store, perfis
# nix, .deb/.rpm) e lança o runtime Electron com o shim do Kore, que injeta a
# UI do Kore sem modificar o app.asar original.
set -u

SHIM_DIR='@SHIM_DIR@'
KORE_DIR="${KORE_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/Kore}"
LOG_DIR="$KORE_DIR/logs"
mkdir -p "$LOG_DIR" 2>/dev/null

fail() { echo "kore: $*" >&2; exit 1; }

# --- 1. achar o executável "de entrada" do OpenCode Desktop -------------------
find_entry() {
  local p
  for name in opencode-desktop opencode2-desktop; do
    p="$(command -v "$name" 2>/dev/null)" && { readlink -f "$p"; return 0; }
  done
  local d
  for d in "$HOME/.nix-profile/bin" "/etc/profiles/per-user/${USER:-}/bin" \
           "/run/current-system/sw/bin" \
           "${XDG_STATE_HOME:-$HOME/.local/state}/nix/profiles/profile/bin"; do
    for name in opencode-desktop opencode2-desktop; do
      if [ -x "$d/$name" ]; then readlink -f "$d/$name"; return 0; fi
    done
  done
  # envs do flox (projeto ou home)
  local base
  for base in "$PWD" "$HOME"; do
    for p in "$base"/.flox/run/*/bin/opencode-desktop "$base"/.flox/run/*/bin/opencode2-desktop; do
      if [ -x "$p" ]; then readlink -f "$p"; return 0; fi
    done
  done
  return 1
}

entry="$(find_entry)" || fail "OpenCode Desktop não encontrado (procurei opencode-desktop/opencode2-desktop no PATH e nos perfis nix)."

# --- 2. runtime Electron + app.asar da instalação real ------------------------
rt=''
asar=''

# (a) wrapper makeCWrapper do nix: bin/opencode-desktop embute o caminho do
#     electron e do app.asar no próprio binário.
rt="$(grep -aoE "/nix/store/[a-z0-9.-]+-electron[^'\"[:space:]\\\\]*/bin/electron" "$entry" 2>/dev/null | head -n1)"
asar="$(grep -aoE "/nix/store/[a-zA-Z0-9._/+~-]+/resources/app\.asar" "$entry" 2>/dev/null | head -n1)"

# (b) runtime próprio do pacote (libexec/<app>/ai.opencode) referenciado pelo wrapper
if [ -z "$rt" ]; then
  c="$(grep -aoE "/nix/store/[a-zA-Z0-9._/+~-]+/ai\.opencode" "$entry" 2>/dev/null | head -n1)"
  [ -n "$c" ] && rt="$c"
fi

# (c) o executável já é o runtime electron (deb/rpm/AppImage): asar ao lado
if [ -z "$rt" ]; then
  for d in "$(dirname "$entry")" "$(dirname "$(dirname "$entry")")"; do
    if [ -f "$d/resources/app.asar" ]; then rt="$entry"; asar="$d/resources/app.asar"; break; fi
  done
fi

# (d) layout nix bin/ + libexec|opt: procura o runtime e o asar no pacote
if [ -z "$rt" ] || [ -z "$asar" ]; then
  pkg="$(dirname "$(dirname "$entry")")"
  if [ -z "$rt" ]; then
    for c in "$pkg"/libexec/*/ai.opencode "$pkg"/opt/*/ai.opencode; do
      if [ -x "$c" ]; then rt="$c"; break; fi
    done
  fi
  if [ -z "$asar" ]; then
    for c in "$pkg"/libexec/*/resources/app.asar "$pkg"/opt/*/resources/app.asar \
             "$pkg"/lib/*/resources/app.asar "$pkg"/resources/app.asar; do
      if [ -f "$c" ]; then asar="$c"; break; fi
    done
  fi
fi

[ -n "$rt" ] && [ -x "$rt" ] || fail "runtime Electron não encontrado para $entry"
[ -n "$asar" ] && [ -f "$asar" ] || fail "app.asar não encontrado para $entry"

export KORE_REAL_APP="$asar"
export KORE_REAL_RESOURCES="$(dirname "$asar")"
export KORE_SHIM_LOG="$LOG_DIR/shim.log"

exec "$rt" "$SHIM_DIR" "$@"
