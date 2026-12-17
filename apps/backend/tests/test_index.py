import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from fastapi.testclient import TestClient
from tests.conftest import auth_header

from harbor_backend.app import create_app
from harbor_backend.config import Settings
from harbor_backend.indexing.scan import CONTEXT_BUDGET_CHARS


def test_index_records_symbols_and_stays_inside_the_budget(tmp_path: Path) -> None:
    _write_fixture(tmp_path)
    with _client(tmp_path / "data") as client:
        created = client.post(
            "/api/v1/index",
            headers=auth_header(),
            json={"root": str(tmp_path / "repo")},
        )
        assert created.status_code == 200
        body = created.json()
        assert body["modelId"] == "nomic-embed-text"
        assert body["embedder"] == "fake"
        assert body["budgetChars"] == CONTEXT_BUDGET_CHARS
        languages = {item["language"] for item in body["languages"]}
        assert "python" in languages
        assert any(item["name"] == "needle_symbol" for item in body["symbols"])
        assert any(item["path"] == "pyproject.toml" for item in body["manifests"])
        edges = body["dependencies"]["edges"]
        assert any(edge["target"] == "fastapi" and edge["kind"] == "import" for edge in edges)
        found = client.post(
            f"/api/v1/index/{body['id']}/search",
            headers=auth_header(),
            json={"query": "needle_symbol", "budgetChars": 80},
        )
        assert found.status_code == 200
        result = found.json()
        assert result["usedChars"] <= 80
        assert "needle_symbol" in result["context"]
        assert "secret_other_file" not in result["context"]
        assert len(result["context"]) < _whole_tree(tmp_path / "repo")


def test_ollama_embedder_uses_the_catalog_model(tmp_path: Path) -> None:
    seen: dict[str, str] = {}

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self) -> None:
            length = int(self.headers.get("Content-Length") or "0")
            payload = json.loads(self.rfile.read(length))
            seen["model"] = str(payload["model"])
            body = json.dumps({"embeddings": [[0.2, 0.3, 0.4]]}).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, format: str, *args: object) -> None:
            del format, args

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    port = server.server_address[1]
    try:
        (tmp_path / "repo").mkdir()
        (tmp_path / "repo" / "note.py").write_text("def note():\n    return 1\n", encoding="utf-8")
        settings = Settings(
            data_dir=tmp_path / "data",
            token="test-token",
            embedder="ollama",
            engine_url=f"http://127.0.0.1:{port}",
        )
        with TestClient(create_app(settings)) as client:
            created = client.post(
                "/api/v1/index",
                headers=auth_header(),
                json={"root": str(tmp_path / "repo")},
            )
        assert created.status_code == 200
        assert created.json()["embedder"] == "ollama"
        assert seen["model"] == "nomic-embed-text"
    finally:
        server.shutdown()


def _client(data_dir: Path) -> TestClient:
    settings = Settings(data_dir=data_dir, token="test-token", embedder="fake")
    return TestClient(create_app(settings))


def _write_fixture(tmp_path: Path) -> None:
    repo = tmp_path / "repo"
    repo.mkdir()
    manifest = '[project]\ndependencies = ["fastapi"]\n'
    (repo / "pyproject.toml").write_text(manifest, encoding="utf-8")
    (repo / "app.py").write_text(
        "import fastapi\n\ndef needle_symbol():\n    return 'keep this'\n",
        encoding="utf-8",
    )
    for index in range(30):
        (repo / f"file_{index}.py").write_text(
            f"def filler_{index}():\n    return 'secret_other_file {index}'\n",
            encoding="utf-8",
        )


def _whole_tree(root: Path) -> int:
    return sum(len(path.read_text(encoding="utf-8")) for path in root.rglob("*.py"))
