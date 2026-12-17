"""Pull one JSON object out of a local model reply."""

import json
from typing import Any, cast


def parse_model_json(text: str) -> dict[str, Any]:
    stripped = text.strip()
    if stripped.startswith("```"):
        lines = [line for line in stripped.splitlines() if not line.strip().startswith("```")]
        stripped = "\n".join(lines).strip()
    parsed = _object(stripped)
    if parsed is not None:
        return parsed
    start = stripped.find("{")
    end = stripped.rfind("}")
    if start >= 0 and end > start:
        found = _object(stripped[start : end + 1])
        if found is not None:
            return found
    return {}


def _object(text: str) -> dict[str, Any] | None:
    try:
        loaded = json.loads(text)
    except json.JSONDecodeError:
        return None
    if isinstance(loaded, dict):
        return cast(dict[str, Any], loaded)
    return None
