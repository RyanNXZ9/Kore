#!/usr/bin/env bash
# Stable Linux build entry point; dependencies come from the caller's environment.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PY="${PYTHON:-python3}"
if ! command -v "$PY" >/dev/null 2>&1; then
  echo "Nenhum Python 3 encontrado. Ative seu ambiente ou defina PYTHON." >&2
  exit 1
fi
exec "$PY" "$root/scripts/build/linux.py" "$@"
