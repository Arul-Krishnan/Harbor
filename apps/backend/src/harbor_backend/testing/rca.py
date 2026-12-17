"""RCA cites the failing test and the finding ids it was given."""

import json
from typing import Any, cast

from harbor_backend.orchestration.graph import LocalModel


def explain_failure(
    model: LocalModel,
    model_id: str,
    test_name: str,
    finding_ids: list[str],
) -> dict[str, Any]:
    prompt = json.dumps({"ask": "rca", "test": test_name, "findingIds": finding_ids})
    result = model.generate(
        system="Cite the failing test and the finding ids. Do not invent a scanner row.",
        prompt=prompt,
        model_id=model_id,
    )
    try:
        parsed = json.loads(result.text)
    except json.JSONDecodeError:
        parsed = {}
    if not isinstance(parsed, dict):
        parsed = {}
    document = cast(dict[str, Any], parsed)
    raw_ids = document.get("findingIds")
    identifiers = cast(list[object], raw_ids) if isinstance(raw_ids, list) else []
    cited = [str(item) for item in identifiers if str(item) in set(finding_ids)]
    return {
        "test": str(document.get("test") or ""),
        "findingIds": cited,
        "cause": str(document.get("cause") or ""),
        "modelId": model_id,
    }
