"""Pick a catalog model from the task, then assignments, then the fallback."""

from harbor_backend.catalog.schema import ModelCatalogFile

_CODING = ("patch", "implement", "function", "refactor", "bug", "test", "code")
_REASONING = ("design", "why", "architecture", "plan", "tradeoff")


class RouterError(ValueError):
    pass


def choose_model(
    task: str,
    role: str | None,
    project: str | None,
    override: str | None,
    catalog: ModelCatalogFile,
    profile: str,
    assignments: list[dict[str, str]],
) -> dict[str, str]:
    known = {model.id for model in catalog.models}
    if override:
        if override not in known:
            raise RouterError("That override is not in the open-source catalog.")
        return {"modelId": override, "reason": "override", "category": "manual"}
    category = _category(task)
    scopes: list[str] = []
    if project and role:
        scopes.append(f"project:{project}")
    if role:
        scopes.append(f"agent:{role}")
    scopes.append("default")
    for scope in scopes:
        for row in assignments:
            if row.get("scope") == scope and (row.get("role") == role or scope == "default"):
                model_id = str(row.get("modelId") or "")
                if model_id in known:
                    return {"modelId": model_id, "reason": scope, "category": category}
    choice = catalog.recommendations[category]
    model_id = getattr(choice, profile, None) or choice.low
    if not model_id:
        raise RouterError(f"The catalog has no {category} model.")
    return {"modelId": str(model_id), "reason": "fallback", "category": category}


def _category(task: str) -> str:
    text = task.lower()
    if any(word in text for word in _CODING):
        return "coding"
    if any(word in text for word in _REASONING) or len(task) > 280:
        return "reasoning"
    return "lightweight"
