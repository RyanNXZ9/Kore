"""Testes do analisador de trace: a medicao precisa ser tao confiavel quanto o codigo."""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import perf_trace_report as report  # noqa: E402


def _call(name: str, start: int, dur: int, line: int = 1, token: str = "") -> dict:
    return {
        "name": "FunctionCall",
        "ph": "X",
        "ts": start,
        "dur": dur,
        "args": {
            "data": {
                "functionName": name,
                "url": f"/kore.js?t={token}" if token else "/kore.js",
                "lineNumber": line,
            }
        },
    }


def _events() -> list[dict]:
    return [
        {"name": "RunTask", "ph": "X", "ts": 0, "dur": 20_000},
        {"name": "RunTask", "ph": "X", "ts": 30_000, "dur": 60_000},
        _call("step", 0, 10_000, 42, "abc"),
        _call("step", 10_000, 5_000, 42, "xyz"),
        _call("attach", 15_000, 2_000, 7),
        {"name": "Layout", "ph": "X", "ts": 0, "dur": 3_000},
        {"name": "UpdateLayoutTree", "ph": "X", "ts": 0, "dur": 4_000},
        {"name": "Paint", "ph": "X", "ts": 0, "dur": 1_000},
        {
            "name": "ProfileChunk",
            "ph": "P",
            "ts": 0,
            "args": {
                "data": {
                    "cpuProfile": {
                        "nodes": [
                            {"id": 1, "callFrame": {"functionName": "glitchShape", "url": "/kore.js"}, "hitCount": 50},
                            {"id": 2, "callFrame": {"functionName": "step", "url": "/kore.js"}, "hitCount": 30},
                        ],
                        "samples": [1, 2],
                    }
                }
            },
        },
    ]


def test_analyze_summarizes_long_tasks_rendering_and_hotspots() -> None:
    result = report.analyze(_events(), "Trace-test.json")
    assert result["events"] == 9
    assert result["window"]["duration_ms"] == 90
    assert result["long_tasks"]["count"] == 1
    assert result["long_tasks"]["max_ms"] == 60
    assert result["rendering"]["Layout"]["count"] == 1
    assert result["rendering"]["UpdateLayoutTree"]["total_ms"] == 4

    step = result["js_calls"][0]
    assert step["function"] == "step"
    assert step["calls"] == 2
    assert step["total_ms"] == 15
    # O cache-buster do loader nao pode dividir o mesmo hotspot em dois.
    assert step["url"] == "/kore.js"

    top = result["self_time"][0]
    assert top["function"] == "glitchShape"
    assert top["hits"] == 50
    assert top["share_pct"] == 62.5


def test_format_report_is_human_readable() -> None:
    text = report.format_report(report.analyze(_events(), "Trace-test.json"))
    assert "Trace-test.json" in text
    assert "long tasks: 1" in text
    assert "glitchShape" in text
    assert "step @ kore.js:42" in text


def test_compare_shows_directional_delta() -> None:
    base = report.analyze(_events(), "base")
    candidate_events = _events()
    candidate_events[2]["dur"] = 5_000
    candidate = report.analyze(candidate_events, "candidate")
    text = report.compare(base, candidate)
    assert "base: base" in text and "candidate: candidate" in text
    assert "FunctionCall ms" in text
    assert "-29.4%" in text  # 17 ms -> 12 ms


def test_load_events_accepts_both_shapes(tmp_path: Path) -> None:
    raw = tmp_path / "raw.json"
    raw.write_text(json.dumps(_events()), encoding="utf-8")
    wrapped = tmp_path / "wrapped.json"
    wrapped.write_text(json.dumps({"traceEvents": _events()}), encoding="utf-8")
    assert len(report.load_events(raw)) == 9
    assert len(report.load_events(wrapped)) == 9


def test_cli_writes_report_and_compares(tmp_path: Path) -> None:
    trace = tmp_path / "Trace.json"
    trace.write_text(json.dumps(_events()), encoding="utf-8")
    out = tmp_path / "report.json"
    assert report.main([str(trace), "--out", str(out)]) == 0
    saved = json.loads(out.read_text(encoding="utf-8"))
    assert saved["long_tasks"]["count"] == 1
    assert report.main(["--compare", str(out), str(out)]) == 0


def test_empty_trace_does_not_crash() -> None:
    result = report.analyze([])
    assert result["events"] == 0
    assert result["window"]["duration_ms"] == 0
    assert result["long_tasks"]["count"] == 0
    assert result["self_time"] == []
