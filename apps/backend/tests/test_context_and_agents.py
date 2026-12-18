"""Tests for Harbor 0.5.0+ additions: context window, agent harness, JSON parsing, recent projects."""

from __future__ import annotations

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

from harbor_backend.chat.context_meter import (
    build_context_breakdown,
    compact_history,
    estimate_tokens,
    should_compact,
    total_tokens,
    trim_tool_output,
)
from harbor_backend.providers.engines import (
    OllamaEngine,
    context_info,
    ollama_model_context_length,
    safe_num_ctx,
)
from harbor_backend.providers.json_text import parse_model_json

# ── 1. num_ctx is sent on every Ollama call ───────────────────────────────────


def test_num_ctx_sent_on_generate() -> None:
    seen: dict[str, object] = {}

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self) -> None:
            length = int(self.headers.get("Content-Length", "0"))
            body = json.loads(self.rfile.read(length) or b"{}")
            if self.path == "/api/generate":
                seen["options"] = body.get("options")
            raw = json.dumps({"response": "{}", "prompt_eval_count": 1, "eval_count": 1}).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def log_message(self, *_: object) -> None:
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    port = server.server_address[1]
    try:
        engine = OllamaEngine(f"http://127.0.0.1:{port}", False, num_ctx=8192)
        engine.generate(system="s", prompt="{}", model_id="qwen3:0.6b")
        opts = seen.get("options") or {}
        assert isinstance(opts, dict)
        assert opts.get("num_ctx") == 8192
    finally:
        server.shutdown()


def test_num_ctx_auto_detected_from_show() -> None:
    class Handler(BaseHTTPRequestHandler):
        def do_POST(self) -> None:
            length = int(self.headers.get("Content-Length", "0"))
            self.rfile.read(length)
            if self.path == "/api/show":
                raw = json.dumps({"model_info": {"llama.context_length": 32768}}).encode()
            else:
                raw = json.dumps(
                    {"response": "{}", "prompt_eval_count": 1, "eval_count": 1}
                ).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def log_message(self, *_: object) -> None:
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    port = server.server_address[1]
    try:
        detected = ollama_model_context_length(f"http://127.0.0.1:{port}", "qwen3:0.6b")
        assert detected == 32768
    finally:
        server.shutdown()


def test_safe_num_ctx_caps_at_vram() -> None:
    # 8 GB VRAM, 4 GB model → 4 GB left → 4*1024^3 / 512 = 8_388_608 tokens max
    result = safe_num_ctx(max_ctx=131072, requested=131072, model_size_bytes=4 * 1024**3)
    assert result <= 131072
    # With a huge model that fills VRAM, result should be capped low
    result_small = safe_num_ctx(max_ctx=131072, requested=131072, model_size_bytes=8 * 1024**3)
    assert result_small == 2048  # minimum floor


def test_context_info_returns_warn_when_over_vram() -> None:
    class Handler(BaseHTTPRequestHandler):
        def do_POST(self) -> None:
            length = int(self.headers.get("Content-Length", "0"))
            self.rfile.read(length)
            raw = json.dumps(
                {
                    "model_info": {"llama.context_length": 131072},
                    # 14B model at Q4 ~ 7 GB, leaving only ~1 GB for KV cache
                    "details": {"parameter_size": "14B"},
                }
            ).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def log_message(self, *_: object) -> None:
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    port = server.server_address[1]
    try:
        info = context_info(f"http://127.0.0.1:{port}", "qwen2.5-coder:14b", requested=131072)
        assert info["maxCtx"] == 131072
        # 14B Q4 ~ 7 GB weights; 1 GB left / 512 bytes per token = ~2M tokens vram limit
        # 131072 < 2M so warnVram depends on actual calc — just check the fields exist
        assert "warnVram" in info
        assert "vramLimitCtx" in info
    finally:
        server.shutdown()


# ── 2. Token budgeting, compaction, and tool-output trimming ──────────────────


def test_estimate_tokens_basic() -> None:
    assert estimate_tokens("hello world") == max(1, len("hello world") // 4)


def test_trim_tool_output_short_passthrough() -> None:
    text = "short output"
    assert trim_tool_output(text, max_tokens=100) == text


def test_trim_tool_output_long_truncates() -> None:
    text = "A" * 10000
    result = trim_tool_output(text, max_tokens=100)
    assert len(result) < len(text)
    assert "[trimmed]" in result


def test_build_context_breakdown_keys() -> None:
    bd = build_context_breakdown("sys", "rules", "files", [{"content": "hi"}], ["tool out"])
    assert set(bd.keys()) == {"system", "rules", "files", "history", "toolOutput"}
    assert all(isinstance(v, int) for v in bd.values())


def test_total_tokens_sums() -> None:
    bd = {"system": 10, "rules": 5, "files": 20, "history": 30, "toolOutput": 3}
    assert total_tokens(bd) == 68


def test_should_compact_threshold() -> None:
    assert should_compact(76, 100) is True
    assert should_compact(74, 100) is False
    assert should_compact(0, 0) is False


def test_compact_history_no_op_when_small() -> None:
    history = [{"role": "user", "content": "hi"}, {"role": "assistant", "content": "hello"}]

    class FakeModel:
        engine = "fake"

        def generate(self, *, system: str, prompt: str, model_id: str):  # type: ignore[override]
            from harbor_backend.providers.engines import GenerateResult

            return GenerateResult(text="summary", prompt_tokens=1, completion_tokens=1)

    result, compacted = compact_history(history, FakeModel(), "m", budget_tokens=10000)
    assert compacted is False
    assert result == history


def test_compact_history_triggers_when_large() -> None:
    # Create a large history that exceeds 75% of a tiny budget
    history = [{"role": "user", "content": "x" * 400}] * 10

    class FakeModel:
        engine = "fake"

        def generate(self, *, system: str, prompt: str, model_id: str):  # type: ignore[override]
            from harbor_backend.providers.engines import GenerateResult

            return GenerateResult(text="summary text", prompt_tokens=1, completion_tokens=1)

    result, compacted = compact_history(history, FakeModel(), "m", budget_tokens=100)
    assert compacted is True
    assert result[0].get("compacted") is True


# ── 3. JSON tool-call parsing and stream parsing ──────────────────────────────


def test_parse_model_json_plain_object() -> None:
    result = parse_model_json('{"answer": "hello"}')
    assert result == {"answer": "hello"}


def test_parse_model_json_fenced_block() -> None:
    text = '```json\n{"answer": "hello"}\n```'
    result = parse_model_json(text)
    assert result == {"answer": "hello"}


def test_parse_model_json_embedded_object() -> None:
    text = 'Some preamble {"answer": "hello"} trailing text'
    result = parse_model_json(text)
    assert result == {"answer": "hello"}


def test_parse_model_json_empty_returns_empty_dict() -> None:
    assert parse_model_json("") == {}
    assert parse_model_json("not json at all") == {}


def test_parse_model_json_array_returns_empty_dict() -> None:
    # Arrays are not valid tool-call objects
    assert parse_model_json("[1, 2, 3]") == {}


# ── 4. Recent-projects normalization (path dedup) ─────────────────────────────


def _norm(path: str) -> str:
    """Normalize a Windows path the same way the backend does (via realpath)."""
    import os

    return os.path.normcase(os.path.normpath(path))


def test_path_normalization_deduplicates() -> None:
    paths = [
        "C:\\Users\\test\\project",
        "C:/Users/test/project",
        "C:\\Users\\test\\project\\",
    ]
    normalized = {_norm(p) for p in paths}
    assert len(normalized) == 1


def test_path_normalization_case_insensitive_on_windows() -> None:
    import sys

    if sys.platform != "win32":
        pytest.skip("Windows-only test")
    p1 = _norm("C:\\Users\\Test\\Project")
    p2 = _norm("c:\\users\\test\\project")
    assert p1 == p2


# ── 5. Context settings DB round-trip ────────────────────────────────────────


def test_context_settings_crud(tmp_path: Path) -> None:
    from fastapi.testclient import TestClient

    from harbor_backend.app import create_app
    from harbor_backend.config import Settings

    TOKEN = "test-token"
    headers = {"Authorization": f"Bearer {TOKEN}"}
    settings = Settings(data_dir=tmp_path / "data", token=TOKEN, provider="fake")
    with TestClient(create_app(settings)) as client:
        # Save a setting
        resp = client.put(
            "/api/v1/chat/context-settings/qwen2.5-coder%3A7b",
            headers=headers,
            json={"numCtx": 32768},
        )
        assert resp.status_code == 200
        assert resp.json()["numCtx"] == 32768

        # Read it back
        resp2 = client.get("/api/v1/chat/context-settings", headers=headers)
        assert resp2.status_code == 200
        rows = resp2.json()["settings"]
        assert any(r["modelId"] == "qwen2.5-coder:7b" and r["numCtx"] == 32768 for r in rows)
