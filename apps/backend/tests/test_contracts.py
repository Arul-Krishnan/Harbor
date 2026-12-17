import json
from pathlib import Path

from harbor_backend.clock import parse_iso
from harbor_backend.schemas import ProjectResponse

EXAMPLES = Path(__file__).resolve().parents[3] / "packages" / "contracts" / "examples"


def test_project_example_matches_schema() -> None:
    payload = json.loads((EXAMPLES / "project.json").read_text(encoding="utf-8"))
    model = ProjectResponse.model_validate(payload)
    dumped = model.model_dump(by_alias=True, mode="json")
    assert dumped["rootPath"] == payload["rootPath"]
    assert dumped["createdAt"] == "2026-11-25T12:00:00.000000Z"
    assert parse_iso(dumped["lastOpenedAt"]).year == 2026


def test_event_example_carries_a_project_payload() -> None:
    payload = json.loads((EXAMPLES / "event-project-upserted.json").read_text(encoding="utf-8"))
    assert payload["type"] == "project.upserted"
    ProjectResponse.model_validate(payload["payload"])


def test_health_example_keys() -> None:
    payload = json.loads((EXAMPLES / "health.json").read_text(encoding="utf-8"))
    assert payload["service"] == "harbor-backend"
    assert payload["phase"] == 1
    assert payload["offlineCapable"] is True
