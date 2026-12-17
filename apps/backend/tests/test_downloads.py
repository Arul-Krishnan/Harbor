import hashlib
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from fastapi.testclient import TestClient
from tests.conftest import TOKEN, auth_header

from harbor_backend.catalog.schema import CatalogModel
from harbor_backend.models.downloads import DownloadError, DownloadManager


def test_download_pauses_resumes_and_checks_the_checksum(tmp_path: Path) -> None:
    payload = b"01234567abcdefghijklmnop"
    digest = hashlib.sha256(payload).hexdigest()
    gate = threading.Event()

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            start = 0
            header = self.headers.get("Range")
            if header:
                start = int(header.removeprefix("bytes=").split("-", 1)[0] or "0")
            body = payload[start:]
            first, rest = body[:8], body[8:]
            self.send_response(206 if header else 200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(first)
            self.wfile.flush()
            gate.wait(2)
            if rest:
                self.wfile.write(rest)

        def log_message(self, format: str, *args: object) -> None:
            del format, args

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    port = server.server_address[1]
    model = _model(f"http://127.0.0.1:{port}/model.bin", digest, len(payload))
    manager = DownloadManager(tmp_path)
    try:
        job = manager.start(model, "Q4_K_M")
        for _ in range(50):
            if job.received >= 8:
                break
            time.sleep(0.02)
        manager.pause(job.id)
        gate.set()
        paused = manager.wait(job.id)
        assert paused.state == "paused"
        assert paused.received < len(payload)
        resumed = manager.resume(job.id)
        finished = manager.wait(resumed.id)
        assert finished.state == "installed"
        assert (tmp_path / "models" / model.id / "Q4_K_M.bin").read_bytes() == payload
        try:
            manager.delete_installed(model.id, "Q4_K_M", False)
            raise AssertionError("delete should require confirmation")
        except DownloadError:
            pass
        manager.delete_installed(model.id, "Q4_K_M", True)
        assert manager.installed() == []
    finally:
        server.shutdown()


def test_bad_checksum_is_not_installed(tmp_path: Path) -> None:
    payload = b"not-the-digest"
    server, port = _serve(payload)
    model = _model(f"http://127.0.0.1:{port}/model.bin", "a" * 64, len(payload))
    manager = DownloadManager(tmp_path)
    try:
        job = manager.start(model, "Q4_K_M")
        finished = manager.wait(job.id)
        assert finished.state == "failed"
        assert finished.message == "The checksum did not match the catalog."
        assert manager.installed() == []
    finally:
        server.shutdown()


def test_runtime_reports_when_no_engine_is_loaded(client: TestClient) -> None:
    response = client.get("/api/v1/models/runtime", headers=auth_header())
    assert response.status_code == 200
    body = response.json()
    assert body["modelId"] is None
    assert "RAM" in body["message"]


def test_assignment_stays_inside_the_catalog(client: TestClient) -> None:
    missing = client.post(
        "/api/v1/models/downloads",
        headers=auth_header(),
        json={"modelId": "cloud-gpt", "quantization": "Q4_K_M"},
    )
    assert missing.status_code == 404
    saved = client.put(
        "/api/v1/models/assignments",
        headers=auth_header(),
        json={
            "scope": "agent:senior-developer",
            "role": "senior-developer",
            "modelId": "qwen2.5-coder-7b-instruct",
            "quantization": "Q4_K_M",
            "mode": "fixed",
        },
    )
    assert saved.status_code == 200
    listed = client.get("/api/v1/models/assignments", headers=auth_header())
    assert listed.status_code == 200
    assert listed.json()["assignments"][0]["modelId"] == "qwen2.5-coder-7b-instruct"
    assert TOKEN


def _model(url: str, digest: str, size: int) -> CatalogModel:
    return CatalogModel.model_validate(
        {
            "id": "fixture-coder",
            "displayName": "Fixture",
            "family": "fixture",
            "checkpoint": "fixture",
            "categories": ["coding"],
            "hardwareTiers": ["low"],
            "parameterCount": 1000,
            "contextLength": 1024,
            "quantizations": [
                {
                    "name": "Q4_K_M",
                    "estimatedVramBytes": 1,
                    "estimatedRamBytes": 1,
                    "engines": ["ollama"],
                }
            ],
            "engines": ["ollama"],
            "license": {
                "spdx": "Apache-2.0",
                "osi": True,
                "classification": "osi-permissive",
                "commercialUse": "allowed",
                "verifiedFrom": "https://example.com/LICENSE",
                "verifiedOn": "2026-11-25",
                "notes": "fixture",
            },
            "benchmarks": [],
            "whySelected": "fixture",
            "artifacts": [
                {
                    "quantization": "Q4_K_M",
                    "url": url,
                    "sha256": digest,
                    "sizeBytes": size,
                }
            ],
        }
    )


def _serve(payload: bytes) -> tuple[ThreadingHTTPServer, int]:
    gate = threading.Event()
    gate.set()

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            self.send_response(200)
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def log_message(self, format: str, *args: object) -> None:
            del format, args

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, int(server.server_address[1])
