from pathlib import Path

from fastapi.testclient import TestClient
from tests.conftest import auth_header

from harbor_backend.app import create_app
from harbor_backend.config import Settings

FAILING = Path(__file__).resolve().parents[3] / "samples" / "failing-check"


def test_pytest_failure_feeds_rca(tmp_path: Path) -> None:
    settings = Settings(data_dir=tmp_path, token="test-token", provider="fake")
    with TestClient(create_app(settings)) as client:
        ran = client.post(
            "/api/v1/tests/run",
            headers=auth_header(),
            json={"root": str(FAILING), "tool": "pytest"},
        )
        assert ran.status_code == 200
        body = ran.json()
        assert body["status"] == "failed"
        assert body["failed"] == 1
        assert body["durationMs"] >= 0
        assert body["failures"][0]["name"] == "test_restart_keeps_notes"
        skipped = client.post(
            "/api/v1/tests/run",
            headers=auth_header(),
            json={"root": str(FAILING), "tool": "junit"},
        )
        assert skipped.json()["status"] == "skipped"
        explained = client.post(
            "/api/v1/rca",
            headers=auth_header(),
            json={"test": "test_restart_keeps_notes", "findingIds": ["finding-1"]},
        )
    assert explained.status_code == 200
    rca = explained.json()
    assert rca["test"] == "test_restart_keeps_notes"
    assert rca["findingIds"] == ["finding-1"]
    assert rca["modelId"] == "qwen3-4b"


def test_lead_dedupes_and_reports_only_stored_rows(tmp_path: Path) -> None:
    settings = Settings(data_dir=tmp_path, token="test-token")
    findings = [
        {"file": "a.py", "description": "same", "severity": "Low", "evidence": "one"},
        {"file": "a.py", "description": "same", "severity": "High", "evidence": "one"},
        {"file": "b.py", "description": "empty", "severity": "Critical", "evidence": ""},
    ]
    scans = [{"scanner": "Trivy", "ruleId": "CVE-2020-14343", "status": "completed"}]
    with TestClient(create_app(settings)) as client:
        led = client.post(
            "/api/v1/lead",
            headers=auth_header(),
            json={"approver": "person", "findings": findings},
        )
        blocked = client.post(
            "/api/v1/lead",
            headers=auth_header(),
            json={"approver": "backend", "findings": findings},
        )
        exported = client.post(
            "/api/v1/reports",
            headers=auth_header(),
            json={"format": "html", "findings": led.json()["accepted"], "scannerResults": scans},
        )
        pdf = client.post(
            "/api/v1/reports",
            headers=auth_header(),
            json={"format": "pdf", "findings": led.json()["accepted"], "scannerResults": scans},
        )
    assert blocked.status_code == 400
    assert len(led.json()["accepted"]) == 1
    assert led.json()["accepted"][0]["severity"] == "High"
    assert led.json()["accepted"][0]["status"] == "waiting-for-user"
    assert led.json()["returned"][0]["status"] == "returned"
    assert exported.status_code == 200
    assert b"CVE-2020-14343" in exported.content
    assert b"invented" not in exported.content
    assert pdf.content.startswith(b"%PDF")


def test_guarded_actions_and_missing_container(tmp_path: Path) -> None:
    settings = Settings(data_dir=tmp_path, token="test-token")
    with TestClient(create_app(settings)) as client:
        denied = client.post(
            "/api/v1/safety/confirm",
            headers=auth_header(),
            json={"action": "deploy", "confirmed": False},
        )
        allowed = client.post(
            "/api/v1/safety/confirm",
            headers=auth_header(),
            json={"action": "deploy", "confirmed": True},
        )
        host = client.get("/api/v1/safety", headers=auth_header())
    assert denied.status_code == 400
    assert allowed.status_code == 200
    assert "container" in host.json()
