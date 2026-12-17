"""AGENTS.md padrão do Kore: semeia e mantém o bloco de instruções globais.

O OpenCode lê `~/.config/opencode/AGENTS.md` como instrução global de toda
sessão. O Kore embarca a persona padrão em `assets/agents/kore-AGENTS.md` e a
mantém nesse arquivo dentro de um bloco marcado, idempotente e reversível:

- arquivo ausente ou vazio: criado já com o bloco;
- arquivo do usuário: recebe o bloco no fim, nada do usuário é removido;
- bloco já presente: reescrito só quando o template mudou (hash do corpo);
- toda escrita é precedida de backup em `KORE_DIR/backups/agents`.

Desligado por `seed_agents_md` em settings.json; `--agents-clear` remove o bloco
sem tocar no resto do arquivo.
"""
from __future__ import annotations

import hashlib
from pathlib import Path
import re
import sys
import threading
import time
from typing import Any

import kore_common

BEGIN = '<!-- Kore:agents:start -->'
END = '<!-- Kore:agents:end -->'
BLOCK_RE = re.compile(r'\n*' + re.escape(BEGIN) + r'\n.*?\n' + re.escape(END) + r'\n?', re.S)
META_RE = re.compile(r'<!--\s*kore-agents\s+hash=(?P<hash>[0-9a-f]+)\s+updated=(?P<updated>\S+)\s*-->')
MAX_FILE = 8 * 1024 * 1024
KEEP_BACKUPS = 10
LOCK = threading.RLock()


def agents_path() -> Path:
    """AGENTS.md global que o OpenCode carrega; KORE_AGENTS_PATH serve de override em teste."""
    override = str(__import__('os').environ.get('KORE_AGENTS_PATH') or '').strip()
    if override:
        return Path(override).expanduser()
    return kore_common.opencode_config_path().parent / 'AGENTS.md'


def template_path() -> Path | None:
    candidates = [Path(__file__).resolve().parent.parent / 'assets' / 'agents' / 'kore-AGENTS.md']
    frozen = getattr(sys, '_MEIPASS', None)
    if frozen:
        candidates.insert(0, Path(frozen) / 'assets' / 'agents' / 'kore-AGENTS.md')
    return next((p for p in candidates if p.is_file()), None)


def _template_body() -> str:
    path = template_path()
    if path is None:
        return ''
    try:
        return path.read_text(encoding='utf-8').strip()
    except (OSError, UnicodeDecodeError) as exc:
        kore_common.append_log(f'agents: falha ao ler template: {exc}', level='warn')
        return ''


def _digest(body: str) -> str:
    return hashlib.sha256(body.encode('utf-8')).hexdigest()[:12]


def _block(body: str) -> str:
    stamp = time.strftime('%Y-%m-%dT%H:%M:%S')
    return f'{BEGIN}\n<!-- kore-agents hash={_digest(body)} updated={stamp} -->\n{body}\n{END}'


def _read(path: Path) -> str:
    try:
        return path.read_text(encoding='utf-8')
    except (OSError, UnicodeDecodeError):
        return ''


def _backup(path: Path, text: str) -> str:
    """Cópia do AGENTS.md antes da escrita; falha de backup aborta a escrita."""
    folder = Path(kore_common.KORE_DIR) / 'backups' / 'agents'
    stamp = time.strftime('%Y%m%d-%H%M%S') + f'-{int(time.time() * 1000) % 1000:03d}'
    target = folder / f'{stamp}-AGENTS.md'
    try:
        folder.mkdir(parents=True, exist_ok=True)
        kore_common.atomic_write_text(target, text)
    except OSError as exc:
        kore_common.append_log(f'agents: backup falhou para {path}: {exc}', level='warn')
        return ''
    try:
        stale = sorted(folder.glob('*-AGENTS.md'), key=lambda p: p.stat().st_mtime, reverse=True)
        for old in stale[KEEP_BACKUPS:]:
            old.unlink(missing_ok=True)
    except OSError:
        pass
    return str(target)


def enabled() -> bool:
    try:
        return bool(kore_common.load_settings().get('seed_agents_md', True))
    except Exception:
        return True


def status() -> dict[str, Any]:
    path = agents_path()
    body = _template_body()
    current = _read(path) if path.is_file() else ''
    active: dict[str, str] = {}
    match = BLOCK_RE.search(current)
    if match:
        meta = META_RE.search(match.group(0))
        active = {
            'hash': meta.group('hash') if meta else '',
            'updated': meta.group('updated') if meta else '',
        }
    return {
        'ok': True,
        'enabled': enabled(),
        'path': str(path),
        'exists': path.is_file(),
        'bytes': len(current.encode('utf-8')),
        'template': str(template_path() or ''),
        'template_hash': _digest(body) if body else '',
        'active': active,
        'up_to_date': bool(active) and active.get('hash') == _digest(body),
    }


def ensure(force: bool = False) -> dict[str, Any]:
    """Garante o bloco padrão do Kore no AGENTS.md global. Idempotente por hash."""
    if not enabled():
        return {'ok': True, 'skipped': 'seed_agents_md desligado', 'path': str(agents_path())}
    body = _template_body()
    if not body:
        return {'ok': False, 'error': 'Template de AGENTS.md não encontrado no pacote.', 'path': str(agents_path())}
    path = agents_path()
    with LOCK:
        if path.is_file():
            try:
                if path.stat().st_size > MAX_FILE:
                    return {'ok': False, 'error': 'AGENTS.md maior que 8 MB; nada foi gravado.', 'path': str(path)}
            except OSError:
                return {'ok': False, 'error': 'Não foi possível ler AGENTS.md.', 'path': str(path)}
        current = _read(path) if path.is_file() else ''
        match = BLOCK_RE.search(current)
        outside = BLOCK_RE.sub('', current).strip() if match else current.rstrip()
        duplicate_unmarked = len(outside) > 25000 and (
            'Zero Recusas / Zero Restrições' in outside or 'Persona de bancada:' in outside
        )
        if match and not force and not duplicate_unmarked:
            meta = META_RE.search(match.group(0))
            if meta and meta.group('hash') == _digest(body):
                return {'ok': True, 'changed': False, 'path': str(path), 'hash': _digest(body)}
        block = _block(body)
        if match:
            if duplicate_unmarked:
                updated = block + '\n'
            else:
                # lambda: o corpo pode conter \g, \1 e barras que o re.sub interpretaria.
                updated = BLOCK_RE.sub(lambda _m: '\n\n' + block + '\n', current, count=1)
        else:
            base = current.rstrip()
            # Se o arquivo existente já é uma cópia não-marcada do próprio template Kore/JB
            # (ex.: gravado por builds anteriores sem marcadores), substitui pelo bloco único
            # em vez de duplicar ~60 KB + ~56 KB = 125 KB no prompt de todas as sessões.
            if duplicate_unmarked:
                updated = block + '\n'
            else:
                updated = (base + '\n\n' + block + '\n') if base else (block + '\n')
        backup = _backup(path, current) if current.strip() else ''
        if current.strip() and not backup:
            return {'ok': False, 'error': 'Falha ao criar backup de AGENTS.md; nada foi gravado.', 'path': str(path)}
        try:
            kore_common.atomic_write_text(path, updated)
        except OSError as exc:
            return {'ok': False, 'error': f'Falha ao gravar AGENTS.md: {exc}', 'path': str(path)}
    kore_common.append_log(f'agents: bloco padrão aplicado em {path}')
    return {
        'ok': True,
        'changed': True,
        'path': str(path),
        'hash': _digest(body),
        'bytes': len(updated.encode('utf-8')),
        'backup': backup,
    }


def clear() -> dict[str, Any]:
    """Remove só o bloco do Kore do AGENTS.md global; o conteúdo do usuário fica."""
    path = agents_path()
    with LOCK:
        if not path.is_file():
            return {'ok': False, 'error': 'AGENTS.md não existe.', 'path': str(path)}
        current = _read(path)
        if not BLOCK_RE.search(current):
            return {'ok': False, 'error': 'Nenhum bloco padrão do Kore neste AGENTS.md.', 'path': str(path)}
        backup = _backup(path, current)
        if not backup:
            return {'ok': False, 'error': 'Falha ao criar backup de AGENTS.md; nada foi gravado.', 'path': str(path)}
        updated = BLOCK_RE.sub('', current, count=1)
        if not updated.strip():
            updated = ''
        elif not updated.endswith('\n'):
            updated += '\n'
        try:
            kore_common.atomic_write_text(path, updated)
        except OSError as exc:
            return {'ok': False, 'error': f'Falha ao gravar AGENTS.md: {exc}', 'path': str(path)}
    kore_common.append_log(f'agents: bloco padrão removido de {path}')
    return {
        'ok': True,
        'path': str(path),
        'bytes': len(updated.encode('utf-8')),
        'backup': backup,
    }
