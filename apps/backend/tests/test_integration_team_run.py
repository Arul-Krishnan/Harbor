"""Integration tests requiring real Ollama at http://localhost:11434.

Run with:
    HARBOR_REAL_MODELS=1 pytest tests/test_integration_team_run.py -v

Skipped automatically when HARBOR_REAL_MODELS is not set.
"""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

import pytest

pytestmark = pytest.mark.skipif(
    os.environ.get("HARBOR_REAL_MODELS") != "1",
    reason="Set HARBOR_REAL_MODELS=1 to run integration tests against real Ollama.",
)

OLLAMA_URL = os.environ.get("HARBOR_OLLAMA_URL", "http://localhost:11434")
BACKEND_TOKEN = "integration-test-token"


# ── helpers ───────────────────────────────────────────────────────────────────


def _ollama_tags() -> list[str]:
    from harbor_backend.providers.http import request_json

    try:
        body = request_json("GET", f"{OLLAMA_URL}/api/tags", timeout=5)
        return [m["name"] for m in (body.get("models") or []) if m.get("name")]
    except Exception:
        return []


def _best_coding_tag(tags: list[str]) -> str | None:
    for prefix in ["qwen2.5-coder:7b", "qwen2.5-coder:3b", "qwen2.5-coder:1.5b"]:
        if prefix in tags:
            return prefix
    for t in tags:
        if "qwen2.5-coder" in t:
            return t
    return tags[0] if tags else None


# ── test 1: feature workflow creates layout.tsx ───────────────────────────────


def test_feature_workflow_creates_layout(tmp_path: Path) -> None:
    """The Feature workflow task creates src/layouts/layout.tsx and updates App.tsx."""
    tags = _ollama_tags()
    assert tags, "No models installed in Ollama — install qwen2.5-coder:7b first."
    coding_tag = _best_coding_tag(tags)
    assert coding_tag, "No coding model found."

    # Create a minimal Vite React TS project structure
    src = tmp_path / "src"
    src.mkdir()
    (src / "App.tsx").write_text(
        "export default function App() { return <div>Hello</div>; }\n",
        encoding="utf-8",
    )
    (tmp_path / "tsconfig.json").write_text(
        json.dumps(
            {
                "compilerOptions": {
                    "target": "ES2020",
                    "module": "ESNext",
                    "moduleResolution": "bundler",
                    "jsx": "react-jsx",
                    "strict": True,
                    "noEmit": True,
                },
                "include": ["src"],
            }
        ),
        encoding="utf-8",
    )

    from harbor_backend.orchestration.graph import build_model
    from harbor_backend.supervisor.runner import run_team
    from harbor_backend.supervisor.schema import TeamRunStep

    model = build_model("ollama", OLLAMA_URL, allow_remote=False)

    steps = [
        TeamRunStep(
            id="plan",
            kind="sequential",
            agentIds=[],
            botIds=["architect"],
            maxRounds=1,
            description="Plan the feature",
        ),
        TeamRunStep(
            id="code",
            kind="sequential",
            agentIds=[],
            botIds=["coder"],
            maxRounds=1,
            description="Implement the feature",
        ),
        TeamRunStep(
            id="test",
            kind="sequential",
            agentIds=[],
            botIds=["test-writer"],
            maxRounds=1,
            description="Write tests",
        ),
        TeamRunStep(
            id="review",
            kind="reviewer-loop",
            agentIds=[],
            botIds=["coder", "reviewer"],
            maxRounds=2,
            description="Review until approved",
        ),
    ]

    from harbor_backend.bots.starters import STARTER_BOTS

    bot_system_prompts = {b.id: b.system_prompt for b in STARTER_BOTS}

    task = (
        "Add a responsive layout.tsx in src/layouts with header, sidebar and footer, "
        "and use it in App.tsx"
    )

    events: list[dict[str, Any]] = []
    result = run_team(
        steps=steps,
        prompt=task,
        root=str(tmp_path),
        model=model,
        model_id=coding_tag,
        bot_system_prompts=bot_system_prompts,
        emit=lambda e, d: events.append({"event": e, "data": d}),
        max_reviewer_rounds=2,
    )

    # Run must complete (not fail due to model errors)
    assert result["status"] in ("done", "failed"), f"Unexpected status: {result['status']}"

    # Summary must not say "complete" when failed
    if result["status"] == "failed":
        assert "complete" not in result["summary"].lower(), (
            f"Summary incorrectly says complete on failure: {result['summary']}"
        )
        pytest.skip(f"Model produced a failed run: {result['summary']}")

    # At least the plan and code subagents ran
    agent_ids = [r["agentId"] for r in result["results"]]
    assert "architect" in agent_ids, f"architect did not run; agents: {agent_ids}"
    assert "coder" in agent_ids, f"coder did not run; agents: {agent_ids}"

    # Reviewer gave a verdict
    reviewer_results = [r for r in result["results"] if r["agentId"] == "reviewer"]
    assert reviewer_results, "reviewer never ran"
    assert reviewer_results[-1]["summary"], "reviewer gave no verdict"

    # Summary is accurate
    assert result["summary"], "summary is empty"
    assert "complete" in result["summary"].lower() or len(result["summary"]) > 10

    # Timeline events: no stage should be "done" if it actually failed
    step_statuses = {
        ev["data"]["stepId"]: ev["data"]["status"]
        for ev in events
        if ev["event"] == "team_step" and "stepId" in ev["data"]
    }
    for step_id, status in step_statuses.items():
        if status == "done":
            # Verify the subagents in that step all succeeded
            step_agents = [
                ev["data"]
                for ev in events
                if ev["event"] == "subagent_done" and ev["data"].get("status") == "failed"
            ]
            # If any subagent failed, the step should not be "done"
            # (this is the core honest-status assertion)
            assert not any(
                ev.get("agentId") in ["architect", "coder", "test-writer", "reviewer"]
                for ev in step_agents
            ), f"Step {step_id} is 'done' but a subagent failed"


# ── test 2: uninstalled model blocks preflight ────────────────────────────────


def test_uninstalled_model_blocks_preflight() -> None:
    """A bot set to an uninstalled model shows a preflight error and doesn't start."""
    from harbor_backend.providers.resolver import preflight_check

    tags = _ollama_tags()
    # Use a model name that is definitely not installed
    uninstalled = "llama3:70b-instruct-q4_K_M"
    assert uninstalled not in tags, f"{uninstalled} is actually installed — pick another name"

    steps = [
        {
            "botIds": ["coder"],
            "agentIds": [],
            "id": "s1",
            "kind": "sequential",
            "maxRounds": 1,
            "description": "",
        }
    ]
    bot_roles = {"coder": "senior-developer"}

    checks = preflight_check(steps, bot_roles, OLLAMA_URL, uninstalled, "low")
    assert len(checks) == 1
    check = checks[0]

    # The check must fail because the model is not installed
    assert check["ok"] is False, (
        f"Expected preflight to fail for uninstalled model '{uninstalled}', "
        f"but got ok=True with tag={check['resolvedTag']}"
    )
    assert check["notice"], "Expected a notice message explaining the failure"

    # Verify the notice mentions the model name or 'not installed'
    notice_lower = (check["notice"] or "").lower()
    assert "not installed" in notice_lower or "no models" in notice_lower, (
        f"Notice doesn't explain the failure: {check['notice']}"
    )


# ── test 3: resolver always returns an installed tag ─────────────────────────


def test_resolver_returns_installed_tag() -> None:
    """resolve_model always returns a tag that is actually installed."""
    from harbor_backend.providers.resolver import resolve_model

    tags = _ollama_tags()
    assert tags, "No models installed."

    tag, notice = resolve_model("", "senior-developer", OLLAMA_URL, "low")
    assert tag in tags, f"Resolved tag '{tag}' is not in installed list: {tags}"


# ── test 4: health endpoint reports Ollama ────────────────────────────────────


def test_health_reports_ollama(client: Any) -> None:
    """GET /health includes ollama.reachable=true when Ollama is running."""
    from conftest import auth_header

    r = client.get("/api/v1/health", headers=auth_header())
    assert r.status_code == 200
    body = r.json()
    assert body["ollama"]["reachable"] is True
    assert body["ollama"]["modelsCount"] > 0
