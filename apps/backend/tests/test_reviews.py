from pathlib import Path

from fastapi.testclient import TestClient
from tests.conftest import auth_header

from harbor_backend.app import create_app
from harbor_backend.config import Settings
from harbor_backend.indexing.scan import CONTEXT_BUDGET_CHARS


def test_security_without_evidence_is_a_hypothesis(tmp_path: Path) -> None:
    repo = tmp_path / "repo"
    repo.mkdir()
    (repo / "app.py").write_text("def notes():\n    return []\n", encoding="utf-8")
    settings = Settings(
        data_dir=tmp_path / "data",
        token="test-token",
        provider="fake",
        embedder="fake",
    )
    with TestClient(create_app(settings)) as client:
        response = client.post(
            "/api/v1/reviews",
            headers=auth_header(),
            json={
                "root": str(repo),
                "scannerRows": [{"id": "real-row", "scanner": "gitleaks", "evidence": "token"}],
            },
        )
    assert response.status_code == 200
    body = response.json()
    assert body["contextChars"] <= CONTEXT_BUDGET_CHARS
    by_role = {item["category"]: item for item in body["findings"]}
    assert set(by_role) == {"code-review", "security", "business-logic", "performance"}
    assert by_role["security"]["modelId"] == "qwen3-4b"
    assert by_role["performance"]["modelId"] == "qwen2.5-coder-7b-instruct"
    assert all(item["modelId"] != "qwen3-embedding-8b" for item in body["findings"])
    security = by_role["security"]
    assert security["evidence"] == ""
    assert security["hypothesis"] is True
    assert security["validationStatus"] == "needs-evidence"
    assert security["createdBy"] == {"kind": "agent", "id": "security"}
    assert security["scannerResultIds"] == []
    review = by_role["code-review"]
    assert review["evidence"]
    assert review["hypothesis"] is False
    assert review["createdBy"]["kind"] == "agent"
    assert review["method"] == "list_notes"
    assert review["rootCause"]
    assert review["suggestedCode"]
    assert review["scannerResultIds"] == []
    required = (
        "severity",
        "file",
        "line",
        "description",
        "businessImpact",
        "recommendation",
        "confidence",
    )
    for key in required:
        assert key in review
