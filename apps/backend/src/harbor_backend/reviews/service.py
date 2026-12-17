"""Review agents read a bounded index. They cannot write scanner rows."""

import json
from typing import Any, cast
from uuid import uuid4

from harbor_backend.catalog.loader import load_model_catalog
from harbor_backend.indexing.embed import Embedder
from harbor_backend.indexing.scan import CONTEXT_BUDGET_CHARS, scan_tree
from harbor_backend.indexing.search import hybrid_search
from harbor_backend.orchestration.graph import LocalModel

_ROLES = ("code-review", "security", "business-logic", "performance")


def review_roles() -> tuple[str, ...]:
    return _ROLES


def review_tree(
    root: Any,
    model: LocalModel,
    embedder: Embedder,
    profile: str,
    scanner_rows: list[dict[str, Any]],
) -> dict[str, Any]:
    scan = scan_tree(root)
    chunks = [
        {
            "path": chunk.path,
            "startLine": chunk.start_line,
            "endLine": chunk.end_line,
            "symbol": chunk.symbol,
            "text": chunk.text,
            "embedding": embedder.embed(chunk.text),
        }
        for chunk in scan.chunks
    ]
    query = "review security performance business logic"
    found = hybrid_search(chunks, query, embedder.embed(query), CONTEXT_BUDGET_CHARS)
    context = str(found["context"])
    findings: list[dict[str, Any]] = []
    for role in _ROLES:
        model_id = role_model(profile, role)
        if getattr(model, "engine", "") == "fake":
            prompt = json.dumps(
                {"ask": role, "context": context, "scannerRows": _public_rows(scanner_rows)}
            )
        else:
            prompt = (
                f"Role: {role}. Context:\n{context[:1500]}\n"
                "Return one JSON object with a findings array. "
                "Each item needs severity, file, description, evidence, method, rootCause, "
                "and suggestedCode. Do not copy these instructions."
            )
        result = model.generate(
            system=(
                "Use only the supplied context. Do not invent a scanner result. "
                "Return one JSON object with a findings array. Do not copy the user message."
            ),
            prompt=prompt,
            model_id=model_id,
        )
        for finding in _normalize(role, result.text, scanner_rows):
            finding["modelId"] = model_id
            findings.append(finding)
    return {"contextChars": len(context), "findings": findings}


_ROLE_ALIASES = {
    "architect": "software-architect",
    "senior": "senior-developer",
    "backend": "backend-developer",
    "frontend": "frontend-developer",
    "database": "database-engineer",
    "bug-fix": "bug-fixing",
    "unit-test": "unit-testing",
    "re-review": "code-review",
    "lead": "technical-lead",
}


def catalog_role(role: str) -> str:
    key = _ROLE_ALIASES.get(role, role)
    if key not in load_model_catalog().recommendations:
        return "lightweight"
    return key


def role_model(profile: str, role: str) -> str:
    choice = load_model_catalog().recommendations[catalog_role(role)]
    model_id = getattr(choice, profile, None) or choice.low
    if not model_id:
        raise ValueError(f"The catalog has no model for {role}.")
    return str(model_id)


def _confidence(value: Any) -> float:
    if isinstance(value, int | float):
        return float(value)
    return 0.0


def _public_rows(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    public: list[dict[str, Any]] = []
    for row in rows:
        public.append(
            {
                "id": str(row.get("id") or ""),
                "scanner": str(row.get("scanner") or ""),
                "ruleId": str(row.get("ruleId") or ""),
                "file": str(row.get("file") or ""),
                "line": row.get("line"),
                "evidence": str(row.get("evidence") or ""),
            }
        )
    return public


def _normalize(
    role: str,
    text: str,
    scanner_rows: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    from harbor_backend.providers.json_text import parse_model_json

    parsed = parse_model_json(text)
    raw_findings = parsed.get("findings")
    if not isinstance(raw_findings, list):
        return []
    known = {str(row.get("id") or "") for row in scanner_rows}
    stored: list[dict[str, Any]] = []
    for raw_item in cast(list[object], raw_findings):
        if not isinstance(raw_item, dict):
            continue
        item = cast(dict[str, Any], raw_item)
        evidence = str(item.get("evidence") or "").strip()
        hypothesis = evidence == ""
        linked: list[str] = []
        if not hypothesis:
            raw_ids = item.get("scannerResultIds")
            identifiers = cast(list[object], raw_ids) if isinstance(raw_ids, list) else []
            for scanner_id in identifiers:
                if str(scanner_id) in known:
                    linked.append(str(scanner_id))
        stored.append(
            {
                "id": uuid4().hex,
                "category": role,
                "severity": str(item.get("severity") or "Low"),
                "file": item.get("file"),
                "line": item.get("line"),
                "description": str(item.get("description") or ""),
                "evidence": evidence,
                "businessImpact": str(item.get("businessImpact") or ""),
                "recommendation": str(item.get("recommendation") or ""),
                "method": str(item.get("method") or ""),
                "rootCause": str(item.get("rootCause") or ""),
                "suggestedCode": str(item.get("suggestedCode") or ""),
                "confidence": _confidence(item.get("confidence")),
                "validationStatus": "needs-evidence" if hypothesis else "unreviewed",
                "hypothesis": hypothesis,
                "scannerResultIds": linked,
                "createdBy": {"kind": "agent", "id": role},
            }
        )
    return stored
