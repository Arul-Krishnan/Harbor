"""Single model resolver used by every model call.

Resolution order:
  1. Explicit model_id (if it resolves to an installed tag)
  2. Role-based recommendation from catalog (coding → qwen2.5-coder:7b preferred)
  3. Best installed match by role (coding prefers qwen2.5-coder tags)
  4. Any installed model

Untagged names (no colon) are treated as name:latest.
Always resolves to an exact installed Ollama tag.
"""

from __future__ import annotations

import logging

logger = logging.getLogger(__name__)

# Roles that map to coding-class models
_CODING_ROLES = {
    "senior-developer",
    "backend-developer",
    "frontend-developer",
    "database-engineer",
    "bug-fixing",
    "unit-testing",
    "performance",
    "coder",
    "test-writer",
    "debugger",
    "refactorer",
}

# Preferred tag prefixes for coding roles, in priority order
_CODING_PREFIXES = ["qwen2.5-coder:7b", "qwen2.5-coder:3b", "qwen2.5-coder:1.5b", "qwen2.5-coder"]


def _ensure_tag(name: str) -> str:
    """Treat bare names (no colon) as name:latest."""
    return name if ":" in name else f"{name}:latest"


def _fetch_installed_tags(base_url: str) -> list[str]:
    """Return list of installed Ollama tag names from /api/tags."""
    from harbor_backend.providers.http import HttpClientError, request_json

    try:
        body = request_json("GET", f"{base_url.rstrip('/')}/api/tags", timeout=5)
        models = body.get("models") or []
        return [str(m["name"]) for m in models if isinstance(m, dict) and m.get("name")]
    except (HttpClientError, Exception) as exc:
        logger.warning("resolve_model: could not fetch /api/tags: %s", exc)
        return []


def _catalog_tag_for_role(role: str, profile: str = "low") -> str | None:
    """Return the catalog-recommended Ollama tag for a role, or None."""
    try:
        from harbor_backend.catalog.loader import load_model_catalog

        catalog = load_model_catalog()
        rec = catalog.recommendations.get(role)
        if rec is None:
            # Map bot roles to catalog roles
            role_map = {
                "coder": "senior-developer",
                "test-writer": "unit-testing",
                "debugger": "bug-fixing",
                "refactorer": "senior-developer",
                "docs-writer": "documentation",
                "security-auditor": "security",
                "architect": "software-architect",
                "git-commit-helper": "senior-developer",
                "explainer": "lightweight",
                "reviewer": "code-review",
            }
            rec = catalog.recommendations.get(role_map.get(role, ""))
        if rec is None:
            return None
        model_id = getattr(rec, profile, None) or rec.low
        if not model_id:
            return None
        # Find the ollama_tag for this catalog model id
        for m in catalog.models:
            if m.id == model_id and m.ollama_tag:
                return m.ollama_tag
    except Exception as exc:
        logger.debug("resolve_model: catalog lookup failed: %s", exc)
    return None


def _best_coding_tag(installed: list[str]) -> str | None:
    """Pick the best coding tag from installed list."""
    for prefix in _CODING_PREFIXES:
        for tag in installed:
            if (
                tag == prefix
                or tag.startswith(prefix + ":")
                or tag.startswith(prefix.split(":")[0] + ":")
            ):
                if prefix in tag or tag.startswith("qwen2.5-coder"):
                    return tag
    # Fallback: any qwen2.5-coder tag
    for tag in installed:
        if "qwen2.5-coder" in tag:
            return tag
    return None


def resolve_model(
    model_id: str,
    role: str,
    base_url: str,
    profile: str = "low",
) -> tuple[str, str | None]:
    """Resolve model_id to an exact installed Ollama tag.

    Returns (resolved_tag, notice_or_None).
    notice is set when a fallback was used.
    """
    installed = _fetch_installed_tags(base_url)
    installed_set = set(installed)

    def _is_installed(tag: str) -> bool:
        return tag in installed_set

    # 1. Explicit model_id
    if model_id and model_id not in ("", "auto", "local"):
        tag = _ensure_tag(model_id)
        if _is_installed(tag):
            return tag, None
        # Try without :latest suffix if user gave bare name
        if _is_installed(model_id):
            return model_id, None
        notice = f"{role}: '{model_id}' not installed"
        # Fall through to find best alternative
    else:
        tag = ""
        notice = None

    # 2. Catalog recommendation for role
    catalog_tag = _catalog_tag_for_role(role, profile)
    if catalog_tag and _is_installed(catalog_tag):
        if notice:
            notice += f", using {catalog_tag}"
        return catalog_tag, notice

    # 3. Best installed coding tag for coding roles
    if role in _CODING_ROLES or not role:
        best = _best_coding_tag(installed)
        if best:
            if notice:
                notice += f", using {best}"
            return best, notice

    # 4. Any installed model
    if installed:
        fallback = installed[0]
        if notice:
            notice += f", using {fallback}"
        else:
            notice = f"{role}: no preferred model found, using {fallback}"
        return fallback, notice

    raise ModelNotInstalledError(
        "No models are installed in Ollama. Download qwen2.5-coder:7b to get started."
    )


class ModelNotInstalledError(Exception):
    """Raised when no suitable model can be found."""

    pass


def preflight_check(
    steps: list[dict],
    bot_roles: dict[str, str],
    base_url: str,
    model_id: str,
    profile: str = "low",
) -> list[dict]:
    """Check every subagent's model before a team run.

    Returns list of {agentId, role, resolvedTag, ok, notice}.
    """
    installed = _fetch_installed_tags(base_url)
    set(installed)
    results = []
    seen: set[str] = set()

    for step in steps:
        bot_ids = step.get("botIds") or step.get("bot_ids") or []
        agent_ids = step.get("agentIds") or step.get("agent_ids") or []
        all_ids = list(bot_ids) + list(agent_ids)
        for agent_id in all_ids:
            if agent_id in seen:
                continue
            seen.add(agent_id)
            role = bot_roles.get(agent_id, agent_id)
            try:
                resolved, notice = resolve_model(model_id, role, base_url, profile)
                results.append(
                    {
                        "agentId": agent_id,
                        "role": role,
                        "resolvedTag": resolved,
                        "ok": True,
                        "notice": notice,
                    }
                )
            except ModelNotInstalledError as exc:
                results.append(
                    {
                        "agentId": agent_id,
                        "role": role,
                        "resolvedTag": None,
                        "ok": False,
                        "notice": str(exc),
                    }
                )
    return results
