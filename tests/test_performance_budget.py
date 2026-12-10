"""Executable performance budgets for the injected runtime.

Modelo do terax-ai: uma regra de performance so existe se um teste falha quando
ela e violada. Os limites abaixo tem folga sobre a medida atual (2026-12-10,
/kore.js com 253.820 bytes) para nao travar trabalho legitimo de UI, mas
qualquer salto de tamanho, polling em display-rate ou layer compositing
precisa de uma mudanca explicita aqui.
"""
from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "src"
if str(SRC) not in sys.path:
    sys.path.insert(0, str(SRC))

from kore_ui_js import build_kore_bundle_js  # noqa: E402
from opennexus_ascii_engine import ASCII_SCENES_JS  # noqa: E402
from opennexus_prism_js import PRISM_JS  # noqa: E402
from opennexus_spotify_js import SPOTIFY_JS  # noqa: E402
from opennexus_themes import THEME_JS  # noqa: E402


@pytest.fixture(scope="module")
def bundle() -> str:
    return build_kore_bundle_js()


def _call_arguments(js: str, name: str) -> list[list[str]]:
    """Split every call into top-level arguments, ignoring strings and nesting."""
    calls: list[list[str]] = []
    needle = name + "("
    start = 0
    while True:
        i = js.find(needle, start)
        if i < 0:
            break
        j = i + len(needle)
        begin = j
        depth = 1
        quote: str | None = None
        escaped = False
        commas: list[int] = []
        while j < len(js) and depth:
            ch = js[j]
            if quote:
                if escaped:
                    escaped = False
                elif ch == "\\":
                    escaped = True
                elif ch == quote:
                    quote = None
            elif ch in "'\"`":
                quote = ch
            elif ch in "([{":
                depth += 1
            elif ch in ")]}":
                depth -= 1
                if depth == 0:
                    break
            elif ch == "," and depth == 1:
                commas.append(j)
            j += 1
        if depth == 0:
            bounds = [begin, *(c + 1 for c in commas), j]
            calls.append([js[bounds[k] : bounds[k + 1]].strip() for k in range(len(bounds) - 1)])
        start = j + 1
    return calls


def test_bundle_size_budgets(bundle: str) -> None:
    """Um unico /kore.js e servido; o custo de download/parse e pago em todo launch."""
    total = len(bundle.encode("utf-8"))
    assert total <= 270_000, f"/kore.js cresceu para {total} bytes"
    assert total >= 200_000, "bundle demasiado pequeno: a medicao de base mudou"

    budgets = {
        "ascii": (len(ASCII_SCENES_JS.encode("utf-8")), 130_000),
        "prism": (len(PRISM_JS.encode("utf-8")), 35_000),
        "spotify": (len(SPOTIFY_JS.encode("utf-8")), 26_000),
        "theme": (len(THEME_JS.encode("utf-8")), 12_000),
    }
    for name, (size, limit) in budgets.items():
        assert size <= limit, f"{name} cresceu para {size} bytes"


def test_each_runtime_is_embedded_once(bundle: str) -> None:
    """Nenhum modulo pode entrar duas vezes no bundle (terax: one copy per package)."""
    markers = [
        "Character-field scenes.",
        "window.__opennexusTheme = {",
        "window.__opennexusPrism = {",
        "[Kore Media]",
    ]
    for marker in markers:
        assert bundle.count(marker) == 1, f"{marker!r} aparece mais de uma vez"


def test_theme_and_ascii_stay_on_critical_path(bundle: str) -> None:
    """O tema e a cena ASCII aplicam no primeiro frame; Prism/Spotify esperam o idle."""
    order = [
        bundle.index("Character-field scenes."),
        bundle.index("window.__opennexusTheme = {"),
        bundle.index("window.__opennexusPrism = {"),
        bundle.index("[Kore Media]"),
    ]
    assert order == sorted(order), "um modulo deferido entrou antes do runtime eager"
    assert bundle.count("requestIdleCallback") >= 3


def test_no_display_rate_polling(bundle: str) -> None:
    """Todo timer periodico tem cadencia explicita, nunca por frame."""
    periods = [int(args[-1]) for args in _call_arguments(bundle, "setInterval") if args[-1].isdigit()]
    assert len(periods) >= 5, "o parser nao encontrou os timers conhecidos"
    assert min(periods) >= 100, f"timer em display-rate: {min(periods)} ms"


def test_periodic_callbacks_do_not_force_layout(bundle: str) -> None:
    """getBoundingClientRect em timer e forced reflow; so em eventos de layout."""
    callbacks = [args[0] for args in _call_arguments(bundle, "setInterval")]
    assert len(callbacks) >= 5
    for callback in callbacks:
        assert "getBoundingClientRect" not in callback


def test_hot_tick_has_no_dom_queries() -> None:
    step = THEME_JS.split("function step(now) {", 1)[1].split("function startLoop()", 1)[0]
    for query in ("getBoundingClientRect", "document.getElementById", "document.querySelector"):
        assert query not in step
    assert "waitTimer = setTimeout(step" in step


def test_no_forced_compositing_layer_in_default_surface(bundle: str) -> None:
    """Blur e 3D transform criam backing stores; so a supressao e permitida."""
    assert not re.search(r"(?<!-)backdrop-filter:\s*(?!none)", bundle)
    assert not re.search(r"(?<!-)webkit-backdrop-filter:\s*(?!none)", bundle)
    assert not re.search(r"will-change\s*:", bundle)
    assert "translateZ" not in bundle and "translate3d" not in bundle
    # A promocao do rim spot e transitiva: liga ao mover, desliga ao parar.
    assert "spot.style.willChange = 'transform'" in bundle
    assert "spot.style.willChange = 'auto'" in bundle


def test_overlay_observer_ignores_chat_mutations() -> None:
    """Cada mutacao do chat custava duas queries ao documento; agora so overlays."""
    assert "const OVERLAY_SELECTOR =" in THEME_JS
    assert "const isOverlayNode = n =>" in THEME_JS
    assert "n.matches(OVERLAY_SELECTOR)" in THEME_JS
    assert "n.querySelector(OVERLAY_SELECTOR)" in THEME_JS
    assert "if (!relevant) return;" in THEME_JS
    assert "r.target.id === 'koreBackdrop'" in THEME_JS
    assert "for (const n of r.addedNodes)" in THEME_JS
    assert "for (const n of r.removedNodes)" in THEME_JS
    assert "overlayObserver.observe(document.body" in THEME_JS


def test_measurement_tool_does_not_ship(bundle: str) -> None:
    """O harness de trace e ferramenta de desenvolvimento, nunca runtime injetado."""
    assert "perf_trace_report" not in bundle
    assert not any("perf_trace_report" in p.read_text(encoding="utf-8") for p in SRC.glob("*.py"))


@pytest.mark.skipif(shutil.which("node") is None, reason="node indisponivel")
def test_overlay_observer_cost_is_zero_for_chat_mutations(tmp_path: Path) -> None:
    """Executa o observer real com um DOM falso e conta as queries ao documento."""
    start = THEME_JS.index("  const OVERLAY_SELECTOR =")
    end = THEME_JS.index("  overlayObserver.observe(", start)
    region = THEME_JS[start:end]
    harness = """
let queries = 0;
const document = {
  getElementById: () => null,
  querySelector: () => { queries++; return null; },
  addEventListener: () => {},
  hidden: false,
  body: {},
};
const window = { addEventListener: () => {}, __koreComposerRect: null };
const performance = { now: () => 0 };
class MutationObserver { constructor(cb) { this.cb = cb; } observe() {} }
const URL = { revokeObjectURL() {} };
let asciiCfg = null, winBlurred = false, disposed = false, calmRect = null,
    waitTimer = 0, overlayOpen = false, last = '', wpBlobUrl = '', wpRevLoaded = '';
""" + region + """
globalThis.__callback = overlayObserver.cb;
globalThis.__queries = () => queries;
"""
    driver = """
const node = matches => ({ nodeType: 1, matches, querySelector: () => null });
const chat = Array.from({ length: 200 }, () => ({
  type: 'childList', addedNodes: [node(() => false)], removedNodes: [],
}));
__callback(chat);
const afterChat = __queries();
__callback([{ type: 'childList',
  addedNodes: [node(s => s.includes('image-preview'))], removedNodes: [] }]);
const afterOverlay = __queries();
__callback([{ type: 'attributes', target: { id: 'other' } }]);
console.log(JSON.stringify({ afterChat, afterOverlay, afterOtherAttribute: __queries() }));
"""
    script = tmp_path / "observer.js"
    script.write_text(harness + driver, encoding="utf-8")
    out = subprocess.run(
        ["node", str(script)], capture_output=True, text=True, check=True, timeout=30
    )
    counts = json.loads(out.stdout)
    assert counts == {"afterChat": 0, "afterOverlay": 1, "afterOtherAttribute": 1}
