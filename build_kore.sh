# Kore build for Linux (x86_64): validates deps, compiles, and packs KoreSetup via PyInstaller.
# Windows equivalent: build_kore.ps1
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$root"

PY="${PYTHON:-python3}"

if ! command -v "$PY" >/dev/null 2>&1; then
  echo "Nenhum Python 3 encontrado. Defina PYTHON=/caminho/para/python3." >&2
  exit 1
fi

"$PY" - <<'EOF'
import sys
try:
    import PyInstaller, psutil, PIL, curl_cffi  # noqa: F401
except ImportError as exc:
    sys.exit(f"Dependência ausente ({exc}). Rode: pip install -r requirements.txt")
print("Dependências OK:", sys.version.split()[0])
EOF

"$PY" -m compileall -q src
"$PY" -m PyInstaller --noconfirm --clean --distpath dist --workpath build Kore.spec
echo "Binário gerado em dist/KoreSetup"
