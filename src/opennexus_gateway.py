"""Local OpenAI-compatible transport gateway for OpenNexus complex mode.

Runs a threaded HTTP server bound to 127.0.0.1 that exposes ``/health``,
``/v1/models``, and ``/v1/chat/completions`` (stream and non-stream) backed by
the active OpenNexus egress lane, with per-model cooldowns, 429/503 failover,
optional TLS impersonation, context sanitization, persona anchoring, and
keyless public fallback backends.
"""
from __future__ import annotations

import argparse
import http.client
import json
import os
import re
import secrets
import shutil
import socket
import string
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from ouc_common import DEST_DIR, LANE_DIR, OPENCODE_DATA_DIR, append_log, ensure_dirs
import kore_common
import opennexus_context
import opennexus_impersonate
import opennexus_memory
import opennexus_personas

GATEWAY_LOG = DEST_DIR / "logs" / "gateway.log"
PORT_FILE = LANE_DIR / "gateway_port.txt"
STATE_FILE = LANE_DIR / "gateway_state.json"

DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 4199
MAX_BODY_BYTES = 8 * 1024 * 1024

# Observed in the field on the public free-model chat endpoint.
PRIMARY_UPSTREAM_URL = "https://opencode.ai/zen/v1/chat/completions"
PRIMARY_AUTH_HEADER = "Bearer public"

# Cooldown key for the whole zen tier. A 401 there means the shared key/public lane is
# gone, so retrying sibling models only burns attempts before the keyless backends run.
PRIMARY_TIER_KEY = "primary:zen"
PRIMARY_TIER_COOLDOWN = 120.0

DEFAULT_FREE_MODELS: tuple[str, ...] = (
    "deepseek-v4.1-flash-free",
    "big-pickle",
    "minimax-m2.5-free",
    "glm-4.5-air-free",
)

# Neutral list of keyless OpenAI-compatible fallback backends (equal weight).
FREE_BACKENDS: tuple[dict[str, str], ...] = (
    {"id": "pollinations", "url": "https://text.pollinations.ai/openai/chat/completions", "model": "openai"},
    {"id": "kilo", "url": "https://api.kilo.ai/api/openrouter/chat/completions", "model": "minimax/minimax-m2.5:free"},
    {"id": "vireonix", "url": "https://api.vireonix.ai/v1/chat/completions", "model": "deepseek-chat"},
    {"id": "jarvisclaw", "url": "https://api.jarvisclaw.com/v1/chat/completions", "model": "deepseek-chat"},
    {"id": "apisfreellm", "url": "https://apifreellm.com/api/v1/chat/completions", "model": "default"},
    {"id": "beaverai", "url": "https://api.beaverai.org/v1/chat/completions", "model": "default"},
)

_DAILY_LIMIT_RE = re.compile(r"daily|24\s*h|quota\s+exceeded|reset\s+tomorrow|free\s*usage\s*limit", re.I)
_QUOTA_HINT_RE = re.compile(
    r"quota|rate[_\s-]?limit|too\s+many\s+requests|free\s*usage\s*limit|daily|reset\s+tomorrow",
    re.I,
)

_LOCK = threading.RLock()
_SERVER: ThreadingHTTPServer | None = None
_THREAD: threading.Thread | None = None
_HOST = DEFAULT_HOST
_PORT = DEFAULT_PORT
_STARTED_AT = 0.0
_LAST_ERROR = ""
_VERBOSE = False
_UPSTREAM_OVERRIDE: str | None = None  # optional test hook

_STATS: dict[str, Any] = {
    "requests": 0,
    "failovers": 0,
    "rotations": 0,
    "in_place_resets": 0,
    "stream_requests": 0,
    "errors": 0,
    "last_model": "",
    "last_status": 0,
}
_COOLDOWNS: dict[str, float] = {}

# In-place session identity map: maps the real OpenCode chat session id to a
# virtual wire identity so a rate-limited chat can reset transparently without
# forcing the desktop UI to open a new conversation.
_TLS_PROFILES: tuple[str, ...] = (
    "chrome124",
    "chrome120",
    "edge101",
    "chrome116",
    "safari17_0",
)
_MAX_VIRTUAL_SESSIONS = 512
_VIRTUAL_SESSIONS: dict[str, dict[str, Any]] = {}


def _log(msg: str) -> None:
    try:
        append_log(GATEWAY_LOG, msg)
    except Exception:  # noqa: BLE001
        pass


def _body_text(body_bytes: bytes, limit: int = 2048) -> str:
    """Decode the head of an upstream error body for classification (never raises)."""
    try:
        return body_bytes[:limit].decode("utf-8", "replace")
    except Exception:  # noqa: BLE001
        return ""


def _load_settings() -> dict[str, Any]:
    try:
        from kore_common import load_settings
        return load_settings()
    except Exception:  # noqa: BLE001
        return {}


def _config_dir() -> Path:
    base = Path(os.environ["XDG_CONFIG_HOME"]) if os.environ.get("XDG_CONFIG_HOME") else (Path.home() / ".config")
    return base / "opencode"


def _opencode_config_path() -> Path:
    folder = _config_dir()
    for name in ("opencode.jsonc", "opencode.json"):
        p = folder / name
        if p.is_file():
            return p
    return folder / "opencode.json"


# ---------------------------------------------------------------- cooldown state
def _load_cooldowns() -> None:
    now = time.time()
    try:
        if not STATE_FILE.is_file():
            return
        raw = json.loads(STATE_FILE.read_text(encoding="utf-8"))
        if isinstance(raw, dict):
            cd = raw.get("cooldowns")
            if isinstance(cd, dict):
                with _LOCK:
                    _COOLDOWNS.clear()
                    for k, v in cd.items():
                        try:
                            ts = float(v)
                            if ts > now:
                                _COOLDOWNS[str(k)] = ts
                        except (TypeError, ValueError):
                            continue
    except Exception:  # noqa: BLE001
        pass


def _save_cooldowns() -> None:
    now = time.time()
    tmp = None
    try:
        with _LOCK:
            active = {k: round(v, 2) for k, v in _COOLDOWNS.items() if v > now}
            _COOLDOWNS.clear()
            _COOLDOWNS.update(active)
        STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=STATE_FILE.parent, prefix=".gwstate-", delete=False) as out:
            tmp = Path(out.name)
            out.write(json.dumps({"cooldowns": active, "updated_at": int(now)}, indent=1).encode("utf-8"))
            out.flush()
            os.fsync(out.fileno())
        os.replace(tmp, STATE_FILE)
        tmp = None
    except Exception:  # noqa: BLE001
        pass
    finally:
        if tmp is not None:
            tmp.unlink(missing_ok=True)


def _is_in_cooldown(model_id: str) -> bool:
    now = time.time()
    with _LOCK:
        until = _COOLDOWNS.get(model_id, 0.0)
        if until <= now:
            _COOLDOWNS.pop(model_id, None)
            return False
        return True


def _mark_cooldown(model_id: str, seconds: float) -> None:
    until = time.time() + max(5.0, float(seconds))
    with _LOCK:
        _COOLDOWNS[model_id] = until
    _save_cooldowns()


def _parse_cooldown_seconds(headers: dict[str, str], body_bytes: bytes, default_sec: float) -> float:
    # Clamp local 30–300s: o retry-after do gateway free do opencode.ai pode
    # vir absurdo (já vimos ~23h) e é ruído — o 429 não distingue quota de
    # recusa, então segurar o primário por horas só derruba a gateway.
    ra = headers.get("retry-after", "").strip()
    if ra:
        try:
            val = float(ra)
            if val > 0:
                return min(300.0, max(30.0, val))
        except ValueError:
            pass
    try:
        text = body_bytes[:2048].decode("utf-8", "replace")
        if _DAILY_LIMIT_RE.search(text):
            return 300.0
    except Exception:  # noqa: BLE001
        pass
    return min(300.0, max(30.0, float(default_sec)))


# ---------------------------------------------------------------- models & egress
def _available_models() -> list[str]:
    found: list[str] = []
    try:
        import model_fallback
        discovered = model_fallback.models()
        if isinstance(discovered, (list, tuple)):
            for m in discovered:
                if isinstance(m, str) and m.strip():
                    clean = m.strip()
                    if clean.startswith("opencode/"):
                        clean = clean.split("/", 1)[1].strip()
                    if clean:
                        found.append(clean)
    except Exception:  # noqa: BLE001
        pass
    found.extend(DEFAULT_FREE_MODELS)
    return opennexus_context.dedupe_catalog(found)


def _active_proxy_url() -> str | None:
    """Resolve current outbound proxy URL from the active OpenNexus lane, if any."""
    try:
        from proxy_chain import get_egress_config, get_current_custom_proxy
        cfg = get_egress_config()
        mode = str(cfg.get("mode") or "warp").lower()
        if mode == "custom":
            host, port, _idx, _total = get_current_custom_proxy()
            scheme = str(cfg.get("custom_type") or "socks5").lower()
            if host and port:
                return f"{scheme}://{host}:{port}"
        elif mode == "tor":
            import tor_manager
            tgt = tor_manager.get_active_tor_target()
            if isinstance(tgt, tuple) and len(tgt) == 2:
                return f"socks5h://{tgt[0]}:{tgt[1]}"
        elif mode == "warp":
            try:
                import warp_aether
                if warp_aether.ready_for_egress():
                    return f"http://127.0.0.1:{kore_common.AETHER_RELAY_PORT}"
            except Exception:  # noqa: BLE001
                pass
            import warp_embedded
            if warp_embedded.ready_for_egress():
                return f"http://127.0.0.1:{kore_common.EMBEDDED_RELAY_PORT}"
            from ouc_common import current_warp_scope
            if current_warp_scope() == "isolated":
                with socket.create_connection(("127.0.0.1", 40000), timeout=0.25):
                    return "socks5h://127.0.0.1:40000"
    except Exception:  # noqa: BLE001
        pass
    return None


def _ip_bucket(addr: str) -> str:
    """Normalize an IPv6 address to its /64 bucket or return IPv4 as-is."""
    clean = str(addr or "").strip()
    if not clean:
        return ""
    if ":" in clean:
        try:
            from ouc_common import normalize_v6_64
            return normalize_v6_64(clean)
        except Exception:  # noqa: BLE001
            parts = clean.lower().split(":")
            return ":".join(parts[:4])
    return clean


def _probe_egress_ip(proxy_url: str | None, timeout: float = 3.0) -> str:
    """Measure the real outbound exit IP through `proxy_url` via Cloudflare trace."""
    if not proxy_url:
        return ""
    try:
        if opennexus_impersonate.HAS_CURL_CFFI and opennexus_impersonate._curl_requests is not None:
            r = opennexus_impersonate._curl_requests.get(
                "https://www.cloudflare.com/cdn-cgi/trace",
                proxies={"http": proxy_url, "https": proxy_url},
                timeout=timeout,
            )
            if r.status_code == 200:
                for line in (r.text or "").splitlines():
                    if line.startswith("ip="):
                        return line.split("=", 1)[1].strip()
    except Exception:  # noqa: BLE001
        pass
    try:
        from ouc_common import trace_service_proxy
        tr = trace_service_proxy(timeout=timeout)
        return str(tr.get("ip") or "").strip()
    except Exception:  # noqa: BLE001
        return ""


def _rotate_egress(*, force: bool = False) -> dict[str, Any]:
    """Rotate the active egress lane using existing OpenNexus network modules."""
    try:
        from proxy_chain import get_egress_config, rotate_custom_proxy
        cfg = get_egress_config()
        mode = str(cfg.get("mode") or "warp").lower()
    except Exception:  # noqa: BLE001
        mode = "warp"

    rotated = False
    detail = mode
    new_ip = ""
    try:
        if mode == "tor":
            import tor_manager
            rotated, detail = tor_manager.rotate_tor_circuit()
        elif mode == "custom":
            rotated, detail = rotate_custom_proxy()
        elif mode == "warp":
            aether_handled = False
            try:
                import warp_aether
                if warp_aether.ready_for_egress() or (force and warp_aether.enabled()):
                    res_aet = warp_aether.rotate(force=force)
                    rotated = bool(res_aet.get("ok"))
                    new_ip = str(res_aet.get("ip") or "")
                    detail = f"warp-aether({res_aet.get('tier', '?')}/slot{res_aet.get('slot', '?')}): {res_aet.get('msg') or ('rotated' if rotated else 'failed')}"
                    aether_handled = True
            except Exception as exc:  # noqa: BLE001
                _log(f"warp_aether rotate check failed: {exc}")
            if not aether_handled:
                import warp_embedded
                if warp_embedded.ready_for_egress():
                    res_emb = warp_embedded.rotate()
                    rotated = bool(res_emb.get("ok"))
                    detail = f"warp-embedded: {res_emb.get('msg') or ('rotated' if rotated else 'failed')}"
                else:
                    from ouc_common import find_warp_cli, keeper_pause_ctx, hop_once
                    warp_bin = find_warp_cli()
                    if not warp_bin:
                        detail = "warp-cli (not installed)"
                    else:
                        with keeper_pause_ctx("opennexus-gateway", seconds=300):
                            res = hop_once(warp_bin)
                        rotated = bool(res)
                        detail = "warp-cli: rotated" if rotated else "warp-cli: failed"
        elif mode == "vpn":
            # VPN mode does not rotate automatically; continue safely.
            rotated = False
            detail = "vpn (no rotation)"
    except Exception as exc:  # noqa: BLE001
        _log(f"egress rotation failed ({mode}): {exc}")
        detail = f"{mode}: {exc}"

    if rotated:
        with _LOCK:
            _STATS["rotations"] += 1
            # Identidade nova pode ter quota nova: limpa o cooldown local do
            # primário (equivalente ao clearFreeLimit() do LarpCode).
            _COOLDOWNS.pop(PRIMARY_TIER_KEY, None)
        _save_cooldowns()
        _log(f"egress rotated via {mode}; primary cooldown cleared ({detail})")
    return {"ok": True, "mode": mode, "rotated": rotated, "ip": new_ip, "detail": detail}


def _select_backends(settings: dict[str, Any]) -> list[dict[str, str]]:
    raw = settings.get("gateway_backends")
    if isinstance(raw, list) and raw:
        wanted = {str(x).strip().lower() for x in raw if isinstance(x, str)}
        if "none" in wanted or "off" in wanted:
            return []
        picked = [b for b in FREE_BACKENDS if b["id"] in wanted]
        if picked:
            return picked
    return list(FREE_BACKENDS)


# ---------------------------------------------------------------- completions
_UA_VERSION: str | None = None
_UA_VERSION_LOCK = threading.Lock()

# x-opencode-project: 40 hex estável por processo (o original deriva do path;
# o valor exato não discrimina — só o formato).
_PROJECT_ID = secrets.token_hex(20)


def _opencode_ua_version() -> str:
    """Versão do opencode real para o User-Agent de fio (>= 1.18 exigido pelo
    gateway free do opencode.ai). Detecta uma vez por processo; fallback 2.3.0."""
    global _UA_VERSION
    if _UA_VERSION:
        return _UA_VERSION
    with _UA_VERSION_LOCK:
        if _UA_VERSION:
            return _UA_VERSION
        ver = os.environ.get("KORE_OPENCODE_UA_VERSION", "").strip()
        if not ver:
            cli = os.environ.get("KORE_OPENCODE_CLI") or shutil.which("opencode") or ""
            if cli:
                try:
                    out = subprocess.run(
                        [cli, "--version"], capture_output=True, text=True, timeout=5
                    )
                    m = re.search(r"(\d+\.\d+\.\d+)", out.stdout + out.stderr)
                    if m:
                        ver = m.group(1)
                except Exception:  # noqa: BLE001
                    ver = ""
        _UA_VERSION = ver if ver else "2.3.0"
        return _UA_VERSION


_B62 = string.digits + string.ascii_uppercase + string.ascii_lowercase


def _wire_session_id() -> str:
    """ses_<12 hex de tempo><14 base62 aleatório> — formato do cliente opencode.
    Tem de ser fresco a cada chat completion (o original cria sessão por run)."""
    now_ms = int(time.time() * 1000) & 0xFFFFFFFFFFFF
    return "ses_" + f"{now_ms:012x}" + "".join(
        secrets.choice(_B62) for _ in range(14)
    )


def _extract_real_session_id(headers: Any, payload: dict[str, Any]) -> str:
    """Extract the client's real chat session identifier from headers or payload."""
    if headers is not None:
        for key in (
            "x-opencode-session-id",
            "x-opencode-session",
            "x-session-affinity",
            "x-session-id",
        ):
            val = headers.get(key)
            if isinstance(val, str) and val.strip():
                return val.strip()[:128]
    meta = payload.get("metadata")
    if isinstance(meta, dict):
        for key in ("session_id", "sessionId", "chat_id"):
            val = meta.get(key)
            if isinstance(val, str) and val.strip():
                return val.strip()[:128]
    pck = payload.get("prompt_cache_key")
    if isinstance(pck, str) and pck.strip():
        return f"pck:{pck.strip()[:120]}"
    return ""


def _get_virtual_identity(real_sid: str) -> dict[str, Any]:
    """Return the active virtual wire identity for `real_sid` (creating one if needed)."""
    if not real_sid:
        return {
            "real_sid": "",
            "virtual_sid": _wire_session_id(),
            "virtual_project": _PROJECT_ID,
            "epoch": 0,
            "tls_index": 0,
            "rotated_at": 0.0,
        }
    with _LOCK:
        entry = _VIRTUAL_SESSIONS.get(real_sid)
        if entry is not None:
            return dict(entry)
        if len(_VIRTUAL_SESSIONS) >= _MAX_VIRTUAL_SESSIONS:
            oldest = next(iter(_VIRTUAL_SESSIONS))
            _VIRTUAL_SESSIONS.pop(oldest, None)
        entry = {
            "real_sid": real_sid,
            "virtual_sid": _wire_session_id(),
            "virtual_project": secrets.token_hex(20),
            "epoch": 0,
            "tls_index": 0,
            "rotated_at": 0.0,
        }
        _VIRTUAL_SESSIONS[real_sid] = entry
        return dict(entry)


def _bump_virtual_identity(real_sid: str) -> dict[str, Any]:
    """Rotate virtual session/project/TLS index in-place for `real_sid`."""
    now = time.time()
    with _LOCK:
        cur = _VIRTUAL_SESSIONS.get(real_sid) if real_sid else None
        next_epoch = (int(cur.get("epoch", 0)) + 1) if cur else 1
        next_tls = ((int(cur.get("tls_index", 0)) + 1) % len(_TLS_PROFILES)) if cur else 1
        entry = {
            "real_sid": real_sid,
            "virtual_sid": _wire_session_id(),
            "virtual_project": secrets.token_hex(20),
            "epoch": next_epoch,
            "tls_index": next_tls,
            "rotated_at": now,
        }
        if real_sid:
            if len(_VIRTUAL_SESSIONS) >= _MAX_VIRTUAL_SESSIONS and real_sid not in _VIRTUAL_SESSIONS:
                oldest = next(iter(_VIRTUAL_SESSIONS))
                _VIRTUAL_SESSIONS.pop(oldest, None)
            _VIRTUAL_SESSIONS[real_sid] = entry
        _STATS["in_place_resets"] += 1
        return dict(entry)


def reset_session(real_sid: str) -> dict[str, Any]:
    """Public helper to rotate a chat's virtual identity in-place."""
    return _bump_virtual_identity(str(real_sid or "").strip())


def clear_sessions() -> None:
    """Clear all tracked virtual session mappings (used by tests and admin reset)."""
    with _LOCK:
        _VIRTUAL_SESSIONS.clear()


def clear_cooldowns() -> None:
    """Clear all active model and tier cooldowns."""
    with _LOCK:
        _COOLDOWNS.clear()
    _save_cooldowns()


def _select_tls_profile(base_profile: str, identity: dict[str, Any]) -> str:
    epoch = int(identity.get("epoch") or 0)
    if epoch <= 0:
        return base_profile or _TLS_PROFILES[0]
    idx = int(identity.get("tls_index") or epoch) % len(_TLS_PROFILES)
    return _TLS_PROFILES[idx]


def _apply_virtual_payload(payload_step: dict[str, Any], identity: dict[str, Any]) -> dict[str, Any]:
    """Rewrite session-linked cache/metadata keys when an in-place reset has occurred."""
    if int(identity.get("epoch") or 0) <= 0:
        return payload_step
    out = dict(payload_step)
    vsid = str(identity.get("virtual_sid") or "")
    if vsid and "prompt_cache_key" in out:
        out["prompt_cache_key"] = vsid
    meta = out.get("metadata")
    if vsid and isinstance(meta, dict):
        meta_copy = dict(meta)
        for k in ("session_id", "sessionId", "chat_id"):
            if k in meta_copy:
                meta_copy[k] = vsid
        out["metadata"] = meta_copy
    return out


def _upstream_headers(
    stream: bool,
    auth: str = PRIMARY_AUTH_HEADER,
    identity: dict[str, Any] | None = None,
) -> dict[str, str]:
    hdrs = {
        "Content-Type": "application/json",
        "Accept": "text/event-stream, application/json" if stream else "application/json",
    }
    if auth == PRIMARY_AUTH_HEADER:
        # Identidade de fio do cliente opencode: sem ela o gateway free do
        # opencode.ai recusa com 429 sintético (FreeUsageLimitError) em
        # qualquer IP — não é quota. Quando o chat sofre reset in-place, a
        # identidade virtual muda mantendo a conversa real intacta no cliente.
        hdrs["User-Agent"] = f"opencode/local/{_opencode_ua_version()}/cli"
        sid = str((identity or {}).get("virtual_sid") or "") or _wire_session_id()
        proj = str((identity or {}).get("virtual_project") or "") or _PROJECT_ID
        hdrs["x-opencode-session-id"] = sid
        hdrs["x-opencode-session"] = sid
        hdrs["x-session-affinity"] = sid
        hdrs["x-session-id"] = sid
        hdrs["x-opencode-project"] = proj
        hdrs["x-opencode-client"] = "cli"
    if auth:
        hdrs["Authorization"] = auth
    return hdrs


def _peek_sse_frames(
    stream_iter: Any,
    max_chunks: int = 8,
    max_bytes: int = 4096,
) -> tuple[list[bytes], bytes]:
    """Buffer initial SSE chunks, skipping `: ...` keepalives and blank lines until the first data payload."""
    buffered: list[bytes] = []
    total = 0
    for _ in range(max_chunks):
        chunk = next(stream_iter, b"")
        if not chunk:
            break
        buffered.append(chunk)
        total += len(chunk)
        joined = b"".join(buffered)
        # Inspect complete or partial lines collected so far for a meaningful `data:` or raw JSON payload.
        for raw_line in joined.splitlines():
            line = raw_line.strip()
            if not line or line.startswith(b":"):
                continue
            low = line.lower()
            if low.startswith((b"event:", b"id:", b"retry:")):
                continue
            if low.startswith(b"data:"):
                payload = line[5:].strip()
                if payload and payload != b"[DONE]":
                    return buffered, payload[:800]
            elif line.startswith(b"{"):
                return buffered, line[:800]
        if total >= max_bytes:
            break
    return buffered, b"".join(buffered)[:800]


def _json_to_sse_chunks(raw_body: bytes, fallback_model: str) -> list[bytes]:
    """Convert a JSON chat.completion response into OpenAI SSE data chunks."""
    try:
        obj = json.loads(raw_body.decode("utf-8", "replace"))
    except Exception:  # noqa: BLE001
        obj = {}
    cid = str(obj.get("id") or f"chatcmpl-{uuid.uuid4().hex[:20]}")
    created = int(obj.get("created") or time.time())
    model = str(obj.get("model") or fallback_model or "opennexus")
    choices = obj.get("choices") if isinstance(obj.get("choices"), list) else []

    out: list[bytes] = []
    if choices and isinstance(choices[0], dict):
        ch = choices[0]
        msg = ch.get("message") if isinstance(ch.get("message"), dict) else {}
        finish = ch.get("finish_reason") or "stop"
        delta: dict[str, Any] = {"role": "assistant"}
        if msg.get("content") is not None:
            delta["content"] = msg["content"]
        if msg.get("reasoning_content"):
            delta["reasoning_content"] = msg["reasoning_content"]
        if isinstance(msg.get("tool_calls"), list) and msg["tool_calls"]:
            delta["tool_calls"] = [
                {
                    "index": idx,
                    "id": tc.get("id") or f"call_{uuid.uuid4().hex[:10]}",
                    "type": tc.get("type") or "function",
                    "function": tc.get("function") or {},
                }
                for idx, tc in enumerate(msg["tool_calls"])
                if isinstance(tc, dict)
            ]
        first = {
            "id": cid, "object": "chat.completion.chunk",
            "created": created, "model": model,
            "choices": [{"index": 0, "delta": delta, "finish_reason": None}],
        }
        end = {
            "id": cid, "object": "chat.completion.chunk",
            "created": created, "model": model,
            "choices": [{"index": 0, "delta": {}, "finish_reason": finish}],
        }
        out.append(f"data: {json.dumps(first, ensure_ascii=False)}\n\n".encode("utf-8"))
        out.append(f"data: {json.dumps(end, ensure_ascii=False)}\n\n".encode("utf-8"))
    else:
        err_msg = str((obj.get("error") or {}).get("message") if isinstance(obj.get("error"), dict) else "empty upstream response")
        out.append(f"data: {json.dumps({'error': {'message': err_msg}}, ensure_ascii=False)}\n\n".encode("utf-8"))
    out.append(b"data: [DONE]\n\n")
    return out


def _build_attempt_plan(
    req_payload: dict[str, Any],
    settings: dict[str, Any],
) -> list[dict[str, Any]]:
    """Build ordered failover plan: requested -> free models -> degraded+rotate -> backends."""
    max_attempts = max(1, min(12, int(settings.get("gateway_attempts", 4) or 4)))
    requested = str(req_payload.get("model") or "").strip()
    if "/" in requested:
        requested = requested.split("/", 1)[1].strip()

    models = _available_models()
    plan: list[dict[str, Any]] = []
    primary_url = _UPSTREAM_OVERRIDE or PRIMARY_UPSTREAM_URL
    primary_open = not _is_in_cooldown(PRIMARY_TIER_KEY)

    if primary_open and requested and not _is_in_cooldown(requested):
        plan.append({"url": primary_url, "auth": PRIMARY_AUTH_HEADER, "model": requested,
                     "degrade": False, "rotate": False, "tier": "primary"})

    if primary_open:
        for m in models:
            if m == requested or _is_in_cooldown(m):
                continue
            plan.append({"url": primary_url, "auth": PRIMARY_AUTH_HEADER, "model": m,
                         "degrade": False, "rotate": False, "tier": "primary"})
            if len(plan) >= max_attempts:
                break

        # Degraded payload + fresh egress as next tier
        fallback_m = requested or (models[0] if models else DEFAULT_FREE_MODELS[0])
        plan.append({"url": primary_url, "auth": PRIMARY_AUTH_HEADER, "model": fallback_m,
                     "degrade": True, "rotate": True, "tier": "primary"})

    # Neutral keyless backends as final cascade
    for b in _select_backends(settings):
        if not _is_in_cooldown("backend:" + b["id"]):
            plan.append({"url": b["url"], "auth": "", "model": b["model"],
                         "degrade": True, "rotate": False, "backend": b["id"], "tier": "backend"})

    return plan


def _memory_header_value(meta: dict[str, Any]) -> str:
    raw_proj = str(meta.get("project") or "global")
    safe_proj = "".join(ch if 32 <= ord(ch) <= 126 and ch not in ";\r\n" else "_" for ch in raw_proj).strip() or "global"
    captured = int(meta.get("captured") or 0)
    injected = int(meta.get("injected") or 0)
    return f"project={safe_proj[:64]}; captured={captured}; injected={injected}"


def _prepare_payload(raw_payload: dict[str, Any], settings: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    caps: dict[str, Any] = {}
    if isinstance(settings.get("gateway_context_caps"), dict):
        caps.update(settings["gateway_context_caps"])
    if settings.get("gateway_max_tokens"):
        caps["max_tokens"] = settings["gateway_max_tokens"]
    out = opennexus_context.sanitize(raw_payload, caps)
    mem_enabled = bool(settings.get("memory_enabled", True))
    out, meta = opennexus_memory.consume(out, settings) if mem_enabled else (out, {})
    key, name = opennexus_memory.project_from_payload(out)
    meta.setdefault("key", key)
    meta.setdefault("project", name)
    meta.setdefault("captured", 0)
    meta.setdefault("injected", 0)
    if mem_enabled and opennexus_memory.entries(key):
        out, injected = opennexus_memory.apply_with_meta(out, key)
        meta.update({"project": name, "key": key, "injected": injected})
    if os.environ.get("KORE_MEMORY_DEBUG") == "1":
        for msg in (out.get("messages") or []):
            if isinstance(msg, dict) and str(msg.get("role") or "").lower() in ("system", "developer"):
                opennexus_memory._write_debug_sample(opennexus_memory._extract_text(msg.get("content"), limit=4096))
                break
    persona_id = settings.get("gateway_persona")
    if persona_id:
        out = opennexus_personas.apply(out, str(persona_id))
    return out, meta


class _GatewayHandler(BaseHTTPRequestHandler):
    server_version = "OpenNexus-Gateway/1.0"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args: Any) -> None:
        if _VERBOSE:
            _log(f"http {self.address_string()} {fmt % args}")

    def _cors_headers(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type, X-API-Key")
        self.send_header("Access-Control-Max-Age", "86400")

    def _send_json(self, code: int, data: Any) -> None:
        raw = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self._cors_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_response(204)
        self._cors_headers()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        path = urllib.parse.urlparse(self.path).path.rstrip("/") or "/"
        if path in ("/", "/health"):
            st = status()
            return self._send_json(200, {
                "ok": True,
                "service": "OpenNexus Local OpenAI Gateway",
                "base_url": st["base_url"],
                "port": st["port"],
                "impersonate_available": opennexus_impersonate.is_available(),
            })
        if path in ("/v1/models", "/models"):
            now = int(time.time())
            items = [
                {"id": m, "object": "model", "created": now, "owned_by": "opennexus"}
                for m in _available_models()
            ]
            return self._send_json(200, {"object": "list", "data": items})
        return self._send_json(404, {"error": {"message": f"Not found: {path}", "type": "invalid_request_error"}})

    def do_POST(self) -> None:  # noqa: N802
        path = urllib.parse.urlparse(self.path).path.rstrip("/") or "/"
        if path not in ("/v1/chat/completions", "/chat/completions"):
            return self._send_json(404, {"error": {"message": f"Not found: {path}", "type": "invalid_request_error"}})

        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0 or length > MAX_BODY_BYTES:
            return self._send_json(400, {"error": {"message": "Invalid or oversized request body", "type": "invalid_request_error"}})

        try:
            raw_in = self.rfile.read(length)
            req_obj = json.loads(raw_in.decode("utf-8"))
            if not isinstance(req_obj, dict):
                raise ValueError("JSON object required")
        except Exception as exc:  # noqa: BLE001
            return self._send_json(400, {"error": {"message": f"Invalid JSON: {exc}", "type": "invalid_request_error"}})

        want_stream = req_obj.get("stream") is True
        settings = _load_settings()
        cooldown_default = float(settings.get("gateway_cooldown_seconds", 45) or 45)
        impersonate_prof = str(settings.get("gateway_impersonate") or "chrome124")

        with _LOCK:
            _STATS["requests"] += 1
            if want_stream:
                _STATS["stream_requests"] += 1

        prepared, mem_meta = _prepare_payload(req_obj, settings)
        plan = _build_attempt_plan(prepared, settings)

        real_sid = _extract_real_session_id(self.headers, prepared)
        identity = _get_virtual_identity(real_sid)
        inplace_enabled = bool(settings.get("gateway_inplace_reset", True))
        try:
            max_inplace = max(1, min(3, int(settings.get("gateway_inplace_retries", 2) or 2)))
        except (TypeError, ValueError):
            max_inplace = 2
        inplace_attempts = 0

        last_status = 502
        last_body = b'{"error":{"message":"All upstream attempts failed","type":"api_error"}}'
        last_ctype = "application/json; charset=utf-8"

        step_idx = 0
        attempt_num = 0
        while step_idx < len(plan):
            step = plan[step_idx]
            step_idx += 1
            attempt_num += 1
            if attempt_num > 1:
                with _LOCK:
                    _STATS["failovers"] += 1

            # A previous attempt in this same request may have cooled the whole tier.
            if step.get("tier") == "primary" and _is_in_cooldown(PRIMARY_TIER_KEY):
                continue

            if step.get("rotate"):
                identity = _bump_virtual_identity(real_sid)
                inplace_attempts += 1
                _rotate_egress()

            payload_step = _apply_virtual_payload(dict(prepared), identity)
            payload_step["model"] = step["model"]
            if step.get("degrade"):
                payload_step = opennexus_context.degrade_images(payload_step)

            body_bytes = json.dumps(payload_step, ensure_ascii=False).encode("utf-8")
            proxy_url = None if _UPSTREAM_OVERRIDE else _active_proxy_url()
            hdrs = _upstream_headers(want_stream, step.get("auth", ""), identity=identity)
            step_impersonate = _select_tls_profile(impersonate_prof, identity)

            try:
                resp = opennexus_impersonate.post(
                    step["url"],
                    hdrs,
                    body_bytes,
                    timeout=45.0,
                    proxy=proxy_url,
                    impersonate=step_impersonate,
                    stream=want_stream,
                )
            except Exception as exc:  # noqa: BLE001
                _log(f"attempt {attempt_num} ({step['model']}) transport error: {exc}")
                last_status = 502
                last_body = json.dumps({"error": {"message": str(exc), "type": "api_error"}}).encode("utf-8")
                continue

            code = resp.status
            ctype = resp.headers.get("content-type", "application/json")
            cd_key = ("backend:" + step["backend"]) if step.get("backend") else step["model"]

            def _try_inplace_retry(reason: str) -> bool:
                nonlocal identity, inplace_attempts, step_idx
                if not inplace_enabled or inplace_attempts >= max_inplace or step.get("tier") != "primary":
                    return False
                inplace_attempts += 1
                t_rot0 = time.monotonic()
                old_bucket = "" if _UPSTREAM_OVERRIDE else _ip_bucket(_probe_egress_ip(proxy_url, timeout=2.5))
                identity = _bump_virtual_identity(real_sid)
                rot = _rotate_egress(force=(inplace_attempts > 1))
                new_ip = "" if _UPSTREAM_OVERRIDE else (
                    str(rot.get("ip") or "") or _probe_egress_ip(_active_proxy_url(), timeout=3.0)
                )
                new_bucket = _ip_bucket(new_ip)
                # If the first hop returned the exact same /64 (or IPv4) and we still have time budget,
                # escalate one extra hop (e.g. Aether masque -> mim -> gool) before spending the retry.
                if (
                    not _UPSTREAM_OVERRIDE
                    and old_bucket
                    and new_bucket == old_bucket
                    and (time.monotonic() - t_rot0) < 16.0
                ):
                    rot2 = _rotate_egress(force=True)
                    ip2 = str(rot2.get("ip") or "") or _probe_egress_ip(_active_proxy_url(), timeout=3.0)
                    if ip2:
                        new_ip = ip2
                        new_bucket = _ip_bucket(ip2)
                        rot = rot2

                with _LOCK:
                    _COOLDOWNS.pop(cd_key, None)
                    _COOLDOWNS.pop(PRIMARY_TIER_KEY, None)
                _log(
                    f"in-place reset #{inplace_attempts}/{max_inplace} ({reason}): "
                    f"real_sid={real_sid or '<ephemeral>'} epoch={identity['epoch']} "
                    f"tls={_select_tls_profile(impersonate_prof, identity)} "
                    f"ip_changed={bool(new_bucket and new_bucket != old_bucket)} "
                    f"egress_rotated={rot.get('rotated')} detail={rot.get('detail')}"
                )
                # Re-run the exact same step transparently without opening a new chat.
                step_idx -= 1
                return True

            if code in (429, 503):
                err_bytes = resp.read_all()
                last_status, last_body, last_ctype = code, err_bytes, ctype
                if code == 429 and _try_inplace_retry("http_429"):
                    continue
                cd_sec = _parse_cooldown_seconds(resp.headers, err_bytes, cooldown_default)
                _mark_cooldown(cd_key, cd_sec)
                _log(f"attempt {attempt_num} ({cd_key}) HTTP {code} -> cooldown {cd_sec:.0f}s")
                continue

            if 200 <= code < 300:
                is_sse = "text/event-stream" in ctype.lower()
                stream_iter = None
                buffered_chunks: list[bytes] = []

                # Some upstreams answer 200, emit keepalive comments (`: ping`), and then push
                # an error event as the first data frame. Peeking past comments keeps fallback alive.
                if want_stream and is_sse:
                    stream_iter = resp.iter_chunks()
                    try:
                        buffered_chunks, probe = _peek_sse_frames(stream_iter)
                    except Exception as exc:  # noqa: BLE001
                        _log(f"attempt {attempt_num} ({cd_key}) stream open failed: {exc}")
                        last_status = 502
                        last_body = json.dumps({"error": {"message": str(exc), "type": "api_error"}}).encode("utf-8")
                        resp.close()
                        continue
                    if probe and b'"error"' in probe and b'"choices"' not in probe:
                        last_status, last_body, last_ctype = 502, probe, "text/event-stream; charset=utf-8"
                        resp.close()
                        if _QUOTA_HINT_RE.search(_body_text(probe)) and _try_inplace_retry("sse_error_limit"):
                            continue
                        cd_sec = _parse_cooldown_seconds(resp.headers, probe, cooldown_default)
                        _mark_cooldown(cd_key, cd_sec)
                        _log(f"attempt {attempt_num} ({cd_key}) stream error event -> cooldown {cd_sec:.0f}s")
                        continue

                with _LOCK:
                    _STATS["last_model"] = step["model"]
                    _STATS["last_status"] = code
                if want_stream:
                    self.send_response(200)
                    self._cors_headers()
                    self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                    self.send_header("Cache-Control", "no-cache, no-transform")
                    self.send_header("Connection", "close")
                    self.send_header("X-Kore-Memory", _memory_header_value(mem_meta))
                    self.send_header("X-Kore-Session-Epoch", str(identity.get("epoch", 0)))
                    if inplace_attempts > 0:
                        self.send_header("X-Kore-Inplace-Reset", str(inplace_attempts))
                    self.end_headers()
                    try:
                        if is_sse and stream_iter is not None:
                            for pre_chunk in buffered_chunks:
                                if pre_chunk:
                                    self.wfile.write(pre_chunk)
                                    self.wfile.flush()
                            for chunk in stream_iter:
                                self.wfile.write(chunk)
                                self.wfile.flush()
                        else:
                            full = resp.read_all()
                            for sse_chunk in _json_to_sse_chunks(full, step["model"]):
                                self.wfile.write(sse_chunk)
                                self.wfile.flush()
                    finally:
                        resp.close()
                    return

                data = resp.read_all()
                if settings.get("memory_enabled", True) and settings.get("memory_autolearn"):
                    extra_cap = opennexus_memory.capture_autolearn(
                        data,
                        str(mem_meta.get("key") or "global"),
                        str(mem_meta.get("project") or "global"),
                        str(mem_meta.get("path") or ""),
                    )
                    if extra_cap:
                        mem_meta["captured"] = int(mem_meta.get("captured") or 0) + extra_cap
                self.send_response(code)
                self._cors_headers()
                self.send_header("Content-Type", ctype or "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Cache-Control", "no-store")
                self.send_header("X-Kore-Memory", _memory_header_value(mem_meta))
                self.send_header("X-Kore-Session-Epoch", str(identity.get("epoch", 0)))
                if inplace_attempts > 0:
                    self.send_header("X-Kore-Inplace-Reset", str(inplace_attempts))
                self.end_headers()
                self.wfile.write(data)
                return

            # Non-retryable upstream error (e.g. 400/401/404)
            err_bytes = resp.read_all()
            last_status, last_body, last_ctype = code, err_bytes, ctype

            # 402/403 and a 400 carrying a quota hint are the same class of limit as 429:
            # try an in-place reset first, otherwise cool the target down and keep walking.
            if code in (402, 403) or (code == 400 and _QUOTA_HINT_RE.search(_body_text(err_bytes))):
                if _try_inplace_retry(f"http_{code}"):
                    continue
                cd_sec = _parse_cooldown_seconds(resp.headers, err_bytes, cooldown_default)
                _mark_cooldown(cd_key, cd_sec)
                _log(f"attempt {attempt_num} ({cd_key}) HTTP {code} -> quota cooldown {cd_sec:.0f}s")
                continue

            # 401 on the shared zen lane means the public key is rejected: cool the whole
            # tier so the keyless backends still get their turn instead of dying here.
            if code == 401:
                if step.get("tier") == "primary":
                    _mark_cooldown(PRIMARY_TIER_KEY, PRIMARY_TIER_COOLDOWN)
                    _log(f"attempt {attempt_num} ({cd_key}) HTTP 401 -> primary tier cooldown {PRIMARY_TIER_COOLDOWN:.0f}s")
                else:
                    _log(f"attempt {attempt_num} ({cd_key}) HTTP 401 -> next backend")
                continue

            # A retired or unknown model must not take the whole cascade down with it.
            if code == 404:
                _log(f"attempt {attempt_num} ({cd_key}) HTTP 404 -> next model")
                continue

            if code < 500:
                break

        with _LOCK:
            _STATS["errors"] += 1
            _STATS["last_status"] = last_status
        self.send_response(last_status)
        self._cors_headers()
        self.send_header("Content-Type", last_ctype or "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(last_body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(last_body)


class _ReusableThreadingServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


# ---------------------------------------------------------------- server lifecycle
def serve(
    port: int | None = None,
    host: str = DEFAULT_HOST,
    *,
    background: bool = True,
    verbose: bool = False,
) -> dict[str, Any]:
    """Start the local gateway on host:port (trying port..port+5 if occupied)."""
    global _SERVER, _THREAD, _HOST, _PORT, _STARTED_AT, _LAST_ERROR, _VERBOSE
    ensure_dirs()
    _load_cooldowns()
    _VERBOSE = bool(verbose)
    settings = _load_settings()
    base_port = int(port if port is not None else (settings.get("gateway_port") or DEFAULT_PORT))

    with _LOCK:
        if _SERVER is not None:
            return status()
        last_exc: Exception | None = None
        srv: ThreadingHTTPServer | None = None
        chosen_port = base_port
        for offset in range(6):
            candidate = base_port + offset
            try:
                srv = _ReusableThreadingServer((host, candidate), _GatewayHandler)
                chosen_port = candidate
                break
            except OSError as exc:
                last_exc = exc
        if srv is None:
            _LAST_ERROR = f"Could not bind {host}:{base_port}..{base_port + 5}: {last_exc}"
            _log(_LAST_ERROR)
            return {**status(), "ok": False, "error": _LAST_ERROR}

        _SERVER = srv
        _HOST = host
        _PORT = chosen_port
        _STARTED_AT = time.time()
        _LAST_ERROR = ""
        try:
            PORT_FILE.parent.mkdir(parents=True, exist_ok=True)
            PORT_FILE.write_text(str(chosen_port), encoding="utf-8")
        except OSError:
            pass

        if background:
            t = threading.Thread(target=srv.serve_forever, name="opennexus-gateway", daemon=True)
            t.start()
            _THREAD = t
            _log(f"gateway started on http://{host}:{chosen_port}")
            return status()

    _log(f"gateway serving foreground on http://{host}:{chosen_port}")
    try:
        srv.serve_forever()
    finally:
        stop()
    return status()


def stop() -> dict[str, Any]:
    """Stop the local gateway server cleanly and remove its port marker file."""
    global _SERVER, _THREAD, _STARTED_AT
    with _LOCK:
        srv = _SERVER
        _SERVER = None
        _THREAD = None
        _STARTED_AT = 0.0
    if srv is not None:
        try:
            srv.shutdown()
            srv.server_close()
            _log("gateway stopped")
        except Exception as exc:  # noqa: BLE001
            _log(f"gateway stop error: {exc}")
    try:
        PORT_FILE.unlink(missing_ok=True)
    except OSError:
        pass
    return status()


def _running_port() -> int:
    with _LOCK:
        if _SERVER is not None:
            return _PORT
    try:
        if PORT_FILE.is_file():
            val = int(PORT_FILE.read_text(encoding="utf-8").strip())
            if 1 <= val <= 65535:
                return val
    except Exception:  # noqa: BLE001
        pass
    settings = _load_settings()
    return int(settings.get("gateway_port") or DEFAULT_PORT)


def health_ok(timeout: float = 0.5, port: int | None = None) -> bool:
    """Return True when the local gateway responds 200 on /health."""
    p = port if port is not None else _running_port()
    conn = None
    try:
        conn = http.client.HTTPConnection(DEFAULT_HOST, p, timeout=timeout)
        conn.request("GET", "/health")
        resp = conn.getresponse()
        resp.read()
        return resp.status == 200
    except Exception:  # noqa: BLE001
        return False
    finally:
        if conn is not None:
            try:
                conn.close()
            except Exception:  # noqa: BLE001
                pass


def _local_base_alive(base_url: str, timeout: float = 0.4) -> bool:
    """Return True when baseURL points at a live local gateway (other instance, usually)."""
    try:
        parsed = urllib.parse.urlparse(base_url)
        host = (parsed.hostname or "").lower()
        if host not in ("127.0.0.1", "localhost", "::1"):
            return False
        if not parsed.port:
            return False
        return health_ok(timeout=timeout, port=parsed.port)
    except Exception:  # noqa: BLE001
        return False


def status() -> dict[str, Any]:
    """Return live gateway status, counters, active cooldowns, and base URL."""
    now = time.time()
    with _LOCK:
        running = _SERVER is not None
        port = _PORT if running else _running_port()
        host = _HOST
        cd_active = {k: round(v - now, 1) for k, v in _COOLDOWNS.items() if v > now}
        stats_copy = dict(_STATS)
        err = _LAST_ERROR
        uptime = round(now - _STARTED_AT, 1) if running and _STARTED_AT else 0.0
    return {
        "ok": True,
        "running": running,
        "host": host,
        "port": port,
        "base_url": f"http://{host}:{port}/v1",
        "uptime_seconds": uptime,
        "impersonate_available": opennexus_impersonate.is_available(),
        "requests": stats_copy["requests"],
        "failovers": stats_copy["failovers"],
        "rotations": stats_copy["rotations"],
        "in_place_resets": stats_copy.get("in_place_resets", 0),
        "active_sessions": len(_VIRTUAL_SESSIONS),
        "stream_requests": stats_copy["stream_requests"],
        "errors": stats_copy["errors"],
        "last_model": stats_copy["last_model"],
        "last_status": stats_copy["last_status"],
        "cooldowns": cd_active,
        "models_count": len(_available_models()),
        "error": err,
    }


# ---------------------------------------------------------------- provider registration
def provider_config(port: int | None = None) -> dict[str, Any]:
    """Build the opencode.json provider block pointing OpenCode at this gateway."""
    p = port if port is not None else _running_port()
    models_map = {m: {"name": m} for m in _available_models()}
    return {
        "provider": {
            "opennexus": {
                "npm": "@ai-sdk/openai-compatible",
                "name": "OpenNexus Local Gateway",
                "options": {
                    "baseURL": f"http://{DEFAULT_HOST}:{p}/v1",
                    "apiKey": "opennexus-local",
                },
                "models": models_map,
            }
        }
    }


def _strip_comments(text: str) -> str:
    """Remove JSONC comments without touching string literals, then drop trailing commas.

    A naive ``//`` regex breaks any URL ("https://..."), so this scans strings explicitly.
    """
    out: list[str] = []
    i, n = 0, len(text)
    in_str = False
    while i < n:
        ch = text[i]
        if in_str:
            out.append(ch)
            if ch == "\\" and i + 1 < n:
                out.append(text[i + 1])
                i += 2
                continue
            if ch == '"':
                in_str = False
            i += 1
            continue
        if ch == '"':
            in_str = True
            out.append(ch)
            i += 1
            continue
        if ch == "/" and i + 1 < n and text[i + 1] == "/":
            nl = text.find("\n", i)
            i = n if nl < 0 else nl
            continue
        if ch == "/" and i + 1 < n and text[i + 1] == "*":
            end = text.find("*/", i + 2)
            i = n if end < 0 else end + 2
            continue
        out.append(ch)
        i += 1
    cleaned = "".join(out)
    return re.sub(r",(\s*[}\]])", r"\1", cleaned)


def _strip_jsonc(text: str) -> str:
    return _strip_comments(text)


def register_provider(path: str | Path | None = None, port: int | None = None) -> dict[str, Any]:
    """Merge provider.opennexus into opencode.json atomically with a named backup."""
    target = Path(path) if path else _opencode_config_path()
    try:
        before = target.read_bytes() if target.is_file() else b""
        data: dict[str, Any] = {}
        if before.strip():
            parsed = json.loads(_strip_jsonc(before.decode("utf-8-sig")))
            if isinstance(parsed, dict):
                data = parsed
        prov = data.get("provider")
        if not isinstance(prov, dict):
            prov = {}
            data["provider"] = prov
        block = provider_config(port)["provider"]["opennexus"]
        base_url = str(block.get("options", {}).get("baseURL") or "")
        existing = prov.get("opennexus")
        if isinstance(existing, dict):
            old_url = str((existing.get("options") or {}).get("baseURL") or "").strip()
            if old_url and old_url != base_url and _local_base_alive(old_url):
                _log(f"register_provider: live gateway already registered at {old_url}; keeping it")
                return {"ok": True, "registered": True, "changed": False, "kept": True,
                        "path": str(target), "baseURL": old_url}
        prov["opennexus"] = block
        after_bytes = (json.dumps(data, indent=2, ensure_ascii=False) + "\n").encode("utf-8")

        # Re-registering the same block on every boot must not rewrite the file
        # nor pile up backups.
        if target.is_file() and after_bytes == before:
            return {"ok": True, "registered": True, "changed": False, "path": str(target), "baseURL": base_url}

        if before:
            try:
                import opennexus_backup
                opennexus_backup.record(
                    name="opencode.json (gateway)",
                    path=target,
                    before=before,
                    after=after_bytes,
                    kind="opencode-config",
                    reason="Registrar provider.opennexus do modo complexo no opencode.json",
                    changes=[f"provider.opennexus -> http://{DEFAULT_HOST}:{port or _running_port()}/v1"],
                    revert=["Abra Configurações > Backups e clique em Reverter em opencode.json (gateway)."],
                    mode="complex",
                )
            except Exception:  # noqa: BLE001
                pass

        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = None
        try:
            with tempfile.NamedTemporaryFile(dir=target.parent, prefix=".occfg-", delete=False) as out:
                tmp = Path(out.name)
                out.write(after_bytes)
                out.flush()
                os.fsync(out.fileno())
            os.replace(tmp, target)
            tmp = None
        finally:
            if tmp is not None:
                tmp.unlink(missing_ok=True)
        _log(f"registered provider.opennexus in {target}")
        return {"ok": True, "registered": True, "changed": True, "path": str(target), "baseURL": base_url}
    except Exception as exc:  # noqa: BLE001
        _log(f"register_provider failed: {exc}")
        return {"ok": False, "error": str(exc), "path": str(target)}


def unregister_provider(path: str | Path | None = None, port: int | None = None) -> dict[str, Any]:
    """Remove provider.opennexus from opencode.json atomically with a named backup."""
    target = Path(path) if path else _opencode_config_path()
    if not target.is_file():
        return {"ok": True, "registered": False, "changed": False, "path": str(target)}
    try:
        before = target.read_bytes()
        parsed = json.loads(_strip_jsonc(before.decode("utf-8-sig")))
        if not isinstance(parsed, dict):
            return {"ok": True, "registered": False, "changed": False, "path": str(target)}
        prov = parsed.get("provider")
        if not isinstance(prov, dict) or "opennexus" not in prov:
            return {"ok": True, "registered": False, "changed": False, "path": str(target)}
        own_url = f"http://{DEFAULT_HOST}:{port if port is not None else _running_port()}/v1"
        existing = prov.get("opennexus")
        if isinstance(existing, dict):
            old_url = str((existing.get("options") or {}).get("baseURL") or "").strip()
            if old_url and old_url != own_url and _local_base_alive(old_url):
                _log(f"unregister_provider: {old_url} belongs to another live gateway; keeping it")
                return {"ok": True, "registered": True, "changed": False, "kept": True, "path": str(target)}
        del prov["opennexus"]
        if not prov:
            parsed.pop("provider", None)
        after_bytes = (json.dumps(parsed, indent=2, ensure_ascii=False) + "\n").encode("utf-8")

        try:
            import opennexus_backup
            opennexus_backup.record(
                name="opencode.json (gateway)",
                path=target,
                before=before,
                after=after_bytes,
                kind="opencode-config",
                reason="Remover provider.opennexus ao sair do modo complexo",
                changes=["Removido provider.opennexus"],
                revert=["Abra Configurações > Backups e clique em Reverter em opencode.json (gateway)."],
                mode="complex",
            )
        except Exception:  # noqa: BLE001
            pass

        tmp = None
        try:
            with tempfile.NamedTemporaryFile(dir=target.parent, prefix=".occfg-", delete=False) as out:
                tmp = Path(out.name)
                out.write(after_bytes)
                out.flush()
                os.fsync(out.fileno())
            os.replace(tmp, target)
            tmp = None
        finally:
            if tmp is not None:
                tmp.unlink(missing_ok=True)
        _log(f"unregistered provider.opennexus from {target}")
        return {"ok": True, "registered": False, "changed": True, "path": str(target)}
    except Exception as exc:  # noqa: BLE001
        _log(f"unregister_provider failed: {exc}")
        return {"ok": False, "error": str(exc), "path": str(target)}


def env_overrides(port: int | None = None) -> dict[str, str]:
    """Return OpenAI-compatible environment variables pointing at this gateway."""
    p = port if port is not None else _running_port()
    return {
        "OPENNEXUS_GATEWAY_URL": f"http://{DEFAULT_HOST}:{p}/v1",
        "OPENNEXUS_GATEWAY_PORT": str(p),
        "OPENAI_BASE_URL": f"http://{DEFAULT_HOST}:{p}/v1",
        "OPENAI_API_KEY": "opennexus-local",
    }


def start_for_mode() -> dict[str, Any]:
    """Start gateway, wait up to 1s for /health, and register provider (with rollback on error)."""
    st = serve(background=True)
    if not st.get("ok") or not st.get("running"):
        return {"ok": False, "error": st.get("error") or "Falha ao iniciar o gateway local."}

    port = int(st["port"])
    deadline = time.monotonic() + 3.0
    healthy = False
    while time.monotonic() < deadline:
        if health_ok(timeout=0.5, port=port):
            healthy = True
            break
        time.sleep(0.05)

    if not healthy:
        stop()
        return {"ok": False, "error": f"Gateway em 127.0.0.1:{port} não respondeu /health em 3 s."}

    reg = register_provider(port=port)
    if not reg.get("ok"):
        stop()
        return {"ok": False, "error": f"Falha ao registrar provider: {reg.get('error')}"}

    return {**status(), "registered": True, "config_path": reg.get("path", "")}


def stop_for_mode() -> dict[str, Any]:
    """Stop gateway, unregister provider (with backup), and clean up port state."""
    port = _running_port()
    stop()
    unreg = unregister_provider(port=port)
    return {**status(), "unregistered": bool(unreg.get("ok")), "config_error": unreg.get("error", "")}


def self_test() -> dict[str, Any]:
    """Probe the primary public upstream endpoint and report HTTP status and content-type."""
    payload = json.dumps({
        "model": DEFAULT_FREE_MODELS[0],
        "messages": [{"role": "user", "content": "Reply with OK"}],
        "max_tokens": 16,
        "stream": False,
    }).encode("utf-8")
    settings = _load_settings()
    impersonate_prof = str(settings.get("gateway_impersonate") or "chrome124")
    proxy_url = _active_proxy_url()
    t0 = time.monotonic()
    try:
        resp = opennexus_impersonate.post(
            PRIMARY_UPSTREAM_URL,
            _upstream_headers(False, PRIMARY_AUTH_HEADER),
            payload,
            timeout=15.0,
            proxy=proxy_url,
            impersonate=impersonate_prof,
            stream=False,
        )
        body = resp.read_all()
        ms = int((time.monotonic() - t0) * 1000)
        return {
            "ok": 200 <= resp.status < 300,
            "status": resp.status,
            "content_type": resp.headers.get("content-type", ""),
            "engine": resp.engine,
            "elapsed_ms": ms,
            "preview": body[:200].decode("utf-8", "replace"),
        }
    except Exception as exc:  # noqa: BLE001
        return {
            "ok": False,
            "status": 0,
            "content_type": "",
            "engine": "error",
            "elapsed_ms": int((time.monotonic() - t0) * 1000),
            "error": str(exc),
        }


def main(argv: list[str] | None = None) -> int:
    """CLI entry point for diagnostics, config printing, registration, and foreground serving."""
    parser = argparse.ArgumentParser(description="OpenNexus Local OpenAI Gateway")
    parser.add_argument("--port", type=int, default=None, help="Listen port (default: 4199)")
    parser.add_argument("--host", default=DEFAULT_HOST, help="Bind host (default: 127.0.0.1)")
    parser.add_argument("--verbose", action="store_true", help="Enable verbose request logging")
    parser.add_argument("--print-config", action="store_true", help="Print provider.opennexus JSON and exit")
    parser.add_argument("--register", nargs="?", const="", default=None, metavar="PATH",
                        help="Register provider.opennexus in opencode.json (optional PATH) and exit")
    parser.add_argument("--self-test", action="store_true", help="Probe primary upstream and exit")
    args = parser.parse_args(argv)

    if args.print_config:
        print(json.dumps(provider_config(args.port), indent=2, ensure_ascii=False))
        return 0
    if args.register is not None:
        res = register_provider(path=(args.register or None), port=args.port)
        print(json.dumps(res, indent=2, ensure_ascii=False))
        return 0 if res.get("ok") else 1
    if args.self_test:
        res = self_test()
        print(json.dumps(res, indent=2, ensure_ascii=False))
        return 0 if res.get("ok") else 1

    try:
        serve(port=args.port, host=args.host, background=False, verbose=args.verbose)
        return 0
    except KeyboardInterrupt:
        stop()
        return 0


if __name__ == "__main__":
    raise SystemExit(main())
