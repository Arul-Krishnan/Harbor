from fastapi.testclient import TestClient
from tests.conftest import auth_header

from harbor_backend.catalog.loader import load_model_catalog, load_scanner_catalog
from harbor_backend.catalog.policy import split_models, split_scanners
from harbor_backend.catalog.profile import must_swap, resolve_profile, startup_is_valid
from harbor_backend.catalog.schema import CatalogModel
from harbor_backend.reviews.service import role_model

CODING_AGENTS = (
    "senior-developer",
    "backend-developer",
    "frontend-developer",
    "database-engineer",
    "bug-fixing",
    "unit-testing",
    "performance",
)
REASONING_AGENTS = (
    "project-manager",
    "software-architect",
    "documentation",
    "code-review",
    "security",
    "business-logic",
    "technical-lead",
    "rca",
)

EXCLUDED_FAMILIES = ("llama", "gemma", "codegemma", "starcoder", "openrail")


def test_default_model_catalog_matches_schema_and_policy() -> None:
    catalog = load_model_catalog()
    visible, blocked = split_models(catalog.models, "osi-permissive")
    assert blocked == []
    assert {model.id for model in visible} == {model.id for model in catalog.models}
    ids = {model.id for model in catalog.models}
    for role, choice in catalog.recommendations.items():
        for tier in (choice.low, choice.mid, choice.high):
            assert tier is None or tier in ids, f"{role} points at {tier}"
    assert catalog.recommendations["vision"].low is None
    assert catalog.recommendations["coding"].mid == "qwen3-coder-30b-a3b-instruct"
    assert catalog.recommendations["reasoning"].high == "deepseek-r1"
    ids = {model.id for model in catalog.models}
    assert "deepseek-r1-distill-qwen-7b" in ids
    assert "deepseek-v3-0324" in ids
    assert "gpt-oss-20b" in ids
    assert "deepseek-r1-distill-llama-8b" not in ids
    assert "deepseek-v3" not in ids
    for model in catalog.models:
        assert model.license.spdx in {"Apache-2.0", "MIT"}
        assert model.license.classification == "osi-permissive"
        assert model.license.commercial_use == "allowed"
        assert "LICENSE" in str(model.license.verified_from).upper()
        haystack = f"{model.id} {model.family} {model.checkpoint}".lower()
        for banned in EXCLUDED_FAMILIES:
            assert banned not in haystack


def test_policy_blocks_non_osi_and_restricted_licenses() -> None:
    seed = load_model_catalog().models[0].model_dump(by_alias=True)
    blocked_cases = [
        ("llama-3.1-8b", "Llama-3.1", None, False, "open-weight-restricted", "restricted"),
        ("codegemma-7b", "Gemma", None, False, "open-weight-restricted", "restricted"),
        ("starcoder2-15b", "OpenRAIL-M", None, False, "open-weight-restricted", "restricted"),
        ("qwen2.5-coder-3b", "Qwen-Research", None, False, "open-weight-restricted", "disallowed"),
        ("devstral-2-123b", "MIT", None, False, "open-weight-restricted", "restricted"),
    ]
    extras: list[CatalogModel] = []
    for model_id, spdx, _unused, osi, classification, commercial in blocked_cases:
        payload = dict(seed)
        payload["id"] = model_id
        payload["checkpoint"] = f"example/{model_id}"
        payload["license"] = {
            **payload["license"],
            "spdx": spdx,
            "osi": osi,
            "classification": classification,
            "commercialUse": commercial,
        }
        extras.append(CatalogModel.model_validate(payload))
    visible, blocked = split_models(extras, "osi-permissive")
    assert visible == []
    assert {item["id"] for item in blocked} == {case[0] for case in blocked_cases}
    assert {item["reason"] for item in blocked} == {"not-osi-permissive"}


def test_default_scanners_keep_codeql_and_sonarqube_off() -> None:
    catalog = load_scanner_catalog()
    defaults, optional, flagged = split_scanners(catalog.scanners, "osi-including-copyleft")
    assert {item.id for item in defaults} == {
        "opengrep",
        "trivy",
        "gitleaks",
        "spotbugs",
        "eslint",
        "dependency-check",
    }
    assert {item.id for item in optional} == {"semgrep-ce"}
    assert {item["id"] for item in flagged} == {"codeql", "sonarqube-community"}
    opengrep = next(item for item in defaults if item.id == "opengrep")
    assert "Commons Clause" in opengrep.license.notes


def test_low_tier_is_the_default_profile() -> None:
    catalog = load_model_catalog()
    assert catalog.default_profile == "low"
    startup_is_valid(catalog, "low")
    profile = catalog.profiles["low"]
    assert profile.max_resident_large_models == 1
    assert profile.sequential_loading is True
    assignments = resolve_profile(catalog, "low")
    for role in CODING_AGENTS:
        assert assignments[role].model_id == "qwen2.5-coder-7b-instruct"
        assert assignments[role].quantization == "Q4_K_M"
    assert must_swap(catalog, "low", "qwen2.5-coder-7b-instruct") is False
    for role in REASONING_AGENTS:
        assert assignments[role].model_id == "qwen3-4b"
        assert assignments[role].quantization == "Q4_K_M"
        assert must_swap(catalog, "low", "qwen3-4b") is True
    assert assignments["lightweight"].model_id == "qwen3-0.6b"
    assert assignments["embedding"].model_id == "nomic-embed-text"
    assert assignments["embedding"].quantization == "F16"
    assert must_swap(catalog, "low", "nomic-embed-text") is False
    assert must_swap(catalog, "low", "qwen3-embedding-8b") is True
    assert "274" in (assignments["embedding"].message or "")
    assert assignments["vision"].model_id is None
    assert "unavailable" in (assignments["vision"].message or "").lower()
    assert must_swap(catalog, "low", "qwen3-0.6b") is False


def test_agent_role_names_resolve_to_catalog_roles() -> None:
    assert role_model("low", "backend") == "qwen2.5-coder-7b-instruct"
    assert role_model("low", "project-manager") == "qwen3-4b"
    assert role_model("low", "planner") == "qwen3-0.6b"


def test_catalog_http_uses_the_default_policy(client: TestClient) -> None:
    models = client.get("/api/v1/catalog/models", headers=auth_header())
    assert models.status_code == 200
    body = models.json()
    assert body["policy"] == "osi-permissive"
    assert body["blocked"] == []
    assert body["defaultProfile"] == "low"
    assert body["activeProfile"] == "low"
    assert body["activeDefaults"]["senior-developer"]["modelId"] == "qwen2.5-coder-7b-instruct"
    assert body["activeDefaults"]["senior-developer"]["quantization"] == "Q4_K_M"
    assert body["activeDefaults"]["vision"]["modelId"] is None
    assert "Vision is unavailable" in body["activeDefaults"]["vision"]["message"]
    assert body["activeDefaults"]["embedding"]["swapBeforeLoad"] is False
    assert body["memory"]["maxResidentLargeModels"] == 1
    assert body["recommendations"]["coding"]["low"] == "qwen2.5-coder-7b-instruct"
    scanners = client.get("/api/v1/catalog/scanners", headers=auth_header())
    assert scanners.status_code == 200
    scanner_body = scanners.json()
    assert "codeql" in {item["id"] for item in scanner_body["flagged"]}
    assert "sonarqube-community" in {item["id"] for item in scanner_body["flagged"]}
    unauthenticated = client.get("/api/v1/catalog/models")
    assert unauthenticated.status_code == 401
