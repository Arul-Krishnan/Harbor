import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from harbor_backend.providers.engines import EngineSession, OllamaEngine, open_engine
from harbor_backend.providers.guard import ProviderError


def test_remote_engine_is_rejected() -> None:
    with pytest.raises(ProviderError):
        open_engine("ollama", "http://example.com:11434")


def test_switch_unloads_the_previous_model_without_restarting() -> None:
    calls: list[tuple[str, object, object]] = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            self._send({"version": "test", "status": "ok", "memory": {"ramBytes": 1024}})

        def do_POST(self) -> None:
            length = int(self.headers.get("Content-Length", "0"))
            body = json.loads(self.rfile.read(length) or b"{}")
            calls.append((self.path, body.get("keep_alive"), body.get("model")))
            self._send({"ok": True})

        def _send(self, payload: dict[str, object]) -> None:
            raw = json.dumps(payload).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def log_message(self, format: str, *args: object) -> None:
            del format, args

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    port = server.server_address[1]
    try:
        ollama = open_engine("ollama", f"http://127.0.0.1:{port}")
        llama = open_engine("llama.cpp", f"http://127.0.0.1:{port}")
        health = ollama.health()
        assert health["ok"] is True
        assert health["memory"] == {"ramBytes": 1024}
        session = EngineSession()
        session.switch(ollama, "coder:latest")
        session.switch(llama, "reasoner")
        assert ("/api/generate", "10m", "coder:latest") in calls
        assert ("/api/generate", 0, "coder:latest") in calls
        assert ("/load", None, "reasoner") in calls
        assert session.model_id == "reasoner"
        assert session.engine is not None
        assert session.engine.engine == "llama.cpp"
    finally:
        server.shutdown()


def test_generate_waits_past_five_seconds() -> None:
    class Handler(BaseHTTPRequestHandler):
        def do_POST(self) -> None:
            length = int(self.headers.get("Content-Length", "0"))
            self.rfile.read(length)
            time.sleep(6)
            payload = {"response": "local", "prompt_eval_count": 2, "eval_count": 3}
            raw = json.dumps(payload).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def log_message(self, format: str, *args: object) -> None:
            del format, args

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    port = server.server_address[1]
    try:
        engine = OllamaEngine(f"http://127.0.0.1:{port}", False)
        result = engine.generate(system="Stay local.", prompt="Reply.", model_id="qwen3:0.6b")
        assert result.text == "local"
        assert result.completion_tokens == 3
    finally:
        server.shutdown()


def test_catalog_ids_are_sent_as_ollama_tags() -> None:
    seen: dict[str, object] = {}

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self) -> None:
            length = int(self.headers.get("Content-Length", "0"))
            body = json.loads(self.rfile.read(length) or b"{}")
            seen["model"] = body.get("model")
            seen["think"] = body.get("think")
            raw = json.dumps({"response": "{}", "prompt_eval_count": 1, "eval_count": 1}).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def log_message(self, format: str, *args: object) -> None:
            del format, args

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    port = server.server_address[1]
    try:
        engine = OllamaEngine(f"http://127.0.0.1:{port}", False)
        engine.generate(system="Stay local.", prompt="{}", model_id="qwen2.5-coder-7b-instruct")
        assert seen["model"] == "qwen2.5-coder:7b"
        assert seen["think"] is False
    finally:
        server.shutdown()


def test_unknown_engine_is_rejected() -> None:
    with pytest.raises(ProviderError):
        open_engine("cloud", "http://127.0.0.1:9")
