"""One delivery loop. Files stay unwritten until the person approves."""

# pyright: reportUnknownMemberType=false, reportUnknownVariableType=false, reportUnknownArgumentType=false

import json
from pathlib import Path
from typing import Any

from harbor_backend.orchestration.graph import LocalModel
from harbor_backend.scanners.runner import run_scanners


def run_loop(
    root: Path,
    model: LocalModel,
    model_for: Any,
    scanner_dir: str,
) -> dict[str, Any]:
    stages: list[dict[str, Any]] = []
    plan = _ask(
        model,
        _model_id(model_for, "project-manager"),
        "project-manager",
        {"folder": root.name},
    )
    stages.append({"stage": "pm", "plan": plan.get("plan")})
    design = _ask(model, _model_id(model_for, "architect"), "architect", {"plan": plan.get("plan")})
    stages.append({"stage": "architect", "design": design.get("design")})
    patch = _ask(
        model,
        _model_id(model_for, "backend"),
        "backend",
        {"design": design.get("design")},
    )
    stages.append({"stage": "dev", "patch": patch.get("patch"), "applied": False})
    review = _ask(model, _model_id(model_for, "code-review"), "code-review", {})
    security = _ask(model, _model_id(model_for, "security"), "security", {})
    findings = _findings(review) + _findings(security)
    scans = run_scanners(root, scanner_dir, ["gitleaks", "opengrep", "trivy"], set())
    stages.append({"stage": "review", "findings": findings, "scanners": _scan_brief(scans)})
    if any(item.get("hypothesis") for item in findings):
        stages.append({"stage": "lead", "status": "returned"})
        fixed = _ask(model, _model_id(model_for, "bug-fix"), "bug-fix", {"findings": findings})
        stages.append({"stage": "bug-fix", "files": fixed.get("files") or [], "applied": False})
        again = _ask(model, _model_id(model_for, "re-review"), "re-review", {})
        findings = _findings(again)
        stages.append({"stage": "re-review", "findings": findings})
    ready = bool(findings) and not any(item.get("hypothesis") for item in findings)
    status = "waiting-for-user" if ready else "returned"
    stages.append({"stage": "lead-final", "status": status})
    pending: list[dict[str, Any]] = []
    for stage in stages:
        if stage.get("stage") == "bug-fix":
            pending = list(stage.get("files") or [])
    return {"status": status, "stages": stages, "pending": pending, "applied": False}


def _model_id(model_for: Any, role: str) -> str:
    if isinstance(model_for, str):
        return model_for
    return str(model_for(role))


def _ask(model: LocalModel, model_id: str, role: str, context: dict[str, Any]) -> dict[str, Any]:
    result = model.generate(
        system="Stay on this computer. Reply with one JSON object.",
        prompt=json.dumps({"ask": role, "context": context}),
        model_id=model_id,
    )
    from harbor_backend.providers.json_text import parse_model_json

    return parse_model_json(result.text)


def _findings(payload: dict[str, Any]) -> list[dict[str, Any]]:
    raw = payload.get("findings")
    if not isinstance(raw, list):
        return []
    rows = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        evidence = str(item.get("evidence") or "").strip()
        rows.append(
            {
                "evidence": evidence,
                "hypothesis": evidence == "",
                "method": str(item.get("method") or ""),
                "rootCause": str(item.get("rootCause") or ""),
                "suggestedCode": str(item.get("suggestedCode") or ""),
                "severity": str(item.get("severity") or "Low"),
            }
        )
    return rows


def _scan_brief(rows: list[dict[str, Any]]) -> list[dict[str, str]]:
    brief: list[dict[str, str]] = []
    for row in rows:
        brief.append(
            {
                "scanner": str(row.get("scanner") or ""),
                "status": str(row.get("status") or ""),
            }
        )
    return brief
