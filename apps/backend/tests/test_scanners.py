import shutil
import subprocess
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from tests.conftest import auth_header

from harbor_backend.app import create_app
from harbor_backend.config import Settings

FIXTURE = Path(__file__).resolve().parents[3] / "samples" / "scanner-fixture"
SPRING = Path(__file__).resolve().parents[3] / "samples" / "spring-notes"
SCANNERS = Path("/tmp/scanners")


def test_missing_scanner_is_skipped_not_clean(tmp_path: Path) -> None:
    repo = tmp_path / "repo"
    repo.mkdir()
    (repo / "app.py").write_text("def ok():\n    return 1\n", encoding="utf-8")
    with _client(tmp_path / "data", "") as client:
        response = client.post(
            "/api/v1/scanners/run",
            headers=auth_header(),
            json={"root": str(repo), "scanners": ["spotbugs"]},
        )
    assert response.status_code == 200
    row = response.json()["results"][0]
    assert row["status"] == "skipped"
    assert row["ruleId"] == ""
    assert "not installed" in row["evidence"]


def test_optional_scanner_requires_the_license_caveat(tmp_path: Path) -> None:
    repo = tmp_path / "repo"
    repo.mkdir()
    with _client(tmp_path / "data", "") as client:
        blocked = client.post(
            "/api/v1/scanners/run",
            headers=auth_header(),
            json={"root": str(repo), "scanners": ["codeql"]},
        )
        catalog = client.get("/api/v1/scanners", headers=auth_header())
    assert blocked.status_code == 200
    row = blocked.json()["results"][0]
    assert row["status"] == "needs-acknowledgement"
    assert "CodeQL" in row["evidence"] or "GitHub" in row["evidence"]
    codeql = next(item for item in catalog.json()["scanners"] if item["id"] == "codeql")
    assert codeql["requiresAcknowledgement"] is True
    assert "Not an OSI license" in codeql["licenseNotes"]


@pytest.mark.skipif(not (SCANNERS / "gitleaks").is_file(), reason="gitleaks is not installed")
def test_real_scanners_store_their_own_output(tmp_path: Path) -> None:
    with _client(tmp_path, str(SCANNERS)) as client:
        response = client.post(
            "/api/v1/scanners/run",
            headers=auth_header(),
            json={
                "root": str(FIXTURE),
                "scanners": ["gitleaks", "opengrep", "trivy"],
            },
        )
    assert response.status_code == 200
    rows = response.json()["results"]
    completed = [row for row in rows if row["status"] == "completed" and row["ruleId"]]
    rule_ids = {row["ruleId"] for row in completed}
    assert any(row["ruleId"] == "generic-api-key" for row in completed)
    assert any(row["ruleId"].endswith("harbor-python-eval") for row in completed)
    assert "CVE-2020-14343" in rule_ids
    for row in completed:
        assert row["scanner"]
        assert row["file"]
        assert "hk_test_" not in row["evidence"]


@pytest.mark.skipif(
    not (SCANNERS / "spotbugs").is_file() or not (SCANNERS / "eslint").is_file(),
    reason="spotbugs or eslint is not installed",
)
def test_spotbugs_and_eslint_report_the_sample_defects(tmp_path: Path) -> None:
    project = tmp_path / "spring-notes"
    shutil.copytree(SPRING, project)
    classes = project / "target" / "classes"
    classes.mkdir(parents=True, exist_ok=True)
    sources = list((project / "src").rglob("*.java"))
    compiled = subprocess.run(
        ["javac", "-d", str(classes), *[str(source) for source in sources]],
        check=False,
        capture_output=True,
        text=True,
    )
    assert compiled.returncode == 0, compiled.stderr
    with _client(tmp_path / "data", str(SCANNERS)) as client:
        bugs = client.post(
            "/api/v1/scanners/run",
            headers=auth_header(),
            json={"root": str(project), "scanners": ["spotbugs"]},
        )
        lint = client.post(
            "/api/v1/scanners/run",
            headers=auth_header(),
            json={"root": str(FIXTURE), "scanners": ["eslint"]},
        )
    assert bugs.status_code == 200
    assert lint.status_code == 200
    assert any(row["ruleId"] == "NP_ALWAYS_NULL" for row in bugs.json()["results"])
    assert any(row["ruleId"] == "no-eval" for row in lint.json()["results"])


@pytest.mark.skipif(
    not (SCANNERS / "dependency-check").is_file()
    or not (Path.home() / ".harbor" / "dependency-check-data" / "odc.mv.db").is_file(),
    reason="dependency-check data cache is not installed",
)
def test_dependency_check_reports_spring4shell(tmp_path: Path) -> None:
    project = tmp_path / "spring-notes"
    shutil.copytree(SPRING, project)
    with _client(tmp_path / "data", str(SCANNERS)) as client:
        response = client.post(
            "/api/v1/scanners/run",
            headers=auth_header(),
            json={"root": str(project), "scanners": ["dependency-check"]},
        )
    assert response.status_code == 200
    rows = response.json()["results"]
    assert any(row["ruleId"] == "CVE-2022-22965" for row in rows)


def _client(data_dir: Path, scanner_dir: str) -> TestClient:
    settings = Settings(data_dir=data_dir, token="test-token", scanner_dir=scanner_dir)
    return TestClient(create_app(settings))
