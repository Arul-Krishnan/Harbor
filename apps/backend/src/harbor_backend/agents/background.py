"""Background agents running in separate git worktrees.

Each background job:
1. Creates a git worktree at <root>/.harbor/worktrees/<job_id>
2. Runs the chat service in edit mode inside that worktree
3. Exposes status/result via GET /api/v1/background-agents/:id
4. Cleans up the worktree on delete

Falls back gracefully when git is not available.
"""

import subprocess
import threading
import uuid
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request

from harbor_backend.auth import require_token
from harbor_backend.chat.routes import _resolve_provider
from harbor_backend.chat.rules import load_project_rules
from harbor_backend.chat.service import start_chat
from harbor_backend.orchestration.graph import WorkflowError, build_model

router = APIRouter()

# In-process job store (survives the request, lost on restart — acceptable for background tasks)
_JOBS: dict[str, dict[str, Any]] = {}
_LOCK = threading.Lock()


def _git(args: list[str], cwd: Path) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["git", *args],
        cwd=cwd,
        capture_output=True,
        text=True,
        timeout=30,
    )


def _create_worktree(root: Path, job_id: str) -> Path | None:
    wt_dir = root / ".harbor" / "worktrees" / job_id
    wt_dir.parent.mkdir(parents=True, exist_ok=True)
    branch = f"harbor-agent-{job_id[:8]}"
    r = _git(["worktree", "add", "-b", branch, str(wt_dir)], root)
    if r.returncode != 0:
        return None
    return wt_dir


def _remove_worktree(root: Path, job_id: str) -> None:
    wt_dir = root / ".harbor" / "worktrees" / job_id
    _git(["worktree", "remove", "--force", str(wt_dir)], root)
    _git(["branch", "-D", f"harbor-agent-{job_id[:8]}"], root)


def _run_job(
    job_id: str, root: Path, worktree: Path | None, prompt: str, model_id: str, settings: Any
) -> None:
    work_root = worktree if worktree else root
    with _LOCK:
        _JOBS[job_id]["status"] = "running"
    try:
        model = build_model(*_resolve_provider(settings), settings.allow_remote)
        rules = load_project_rules(work_root)
        result = start_chat(work_root, "edit", prompt, model, model_id or "qwen2.5-coder:7b", rules)
        with _LOCK:
            _JOBS[job_id].update({"status": "done", "result": result})
    except (WorkflowError, Exception) as exc:
        with _LOCK:
            _JOBS[job_id].update({"status": "error", "error": str(exc)})


@router.post("/background-agents")
async def start_background_agent(
    payload: dict[str, Any],
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    root_path = str(payload.get("root") or "")
    prompt = str(payload.get("prompt") or "")
    model_id = str(payload.get("modelId") or "")
    if not root_path or not prompt:
        raise HTTPException(
            status_code=400,
            detail={"code": "invalid_request", "message": "root and prompt are required."},
        )

    root = Path(root_path)
    if not root.is_dir():
        raise HTTPException(
            status_code=404, detail={"code": "not_found", "message": "Root path not found."}
        )

    job_id = str(uuid.uuid4())
    worktree = _create_worktree(root, job_id)

    with _LOCK:
        _JOBS[job_id] = {
            "id": job_id,
            "root": root_path,
            "prompt": prompt,
            "status": "queued",
            "worktree": str(worktree) if worktree else None,
            "result": None,
            "error": None,
        }

    settings = request.app.state.services.settings
    t = threading.Thread(
        target=_run_job,
        args=(job_id, root, worktree, prompt, model_id, settings),
        daemon=True,
    )
    t.start()

    return {"id": job_id, "status": "queued", "worktree": str(worktree) if worktree else None}


@router.get("/background-agents")
async def list_background_agents(_: None = Depends(require_token)) -> dict[str, Any]:
    with _LOCK:
        jobs = list(_JOBS.values())
    return {"jobs": jobs}


@router.get("/background-agents/{job_id}")
async def get_background_agent(job_id: str, _: None = Depends(require_token)) -> dict[str, Any]:
    with _LOCK:
        job = _JOBS.get(job_id)
    if job is None:
        raise HTTPException(
            status_code=404, detail={"code": "not_found", "message": "Unknown job."}
        )
    return job


@router.delete("/background-agents/{job_id}", status_code=204)
async def delete_background_agent(job_id: str, _: None = Depends(require_token)) -> None:
    with _LOCK:
        job = _JOBS.pop(job_id, None)
    if job is None:
        raise HTTPException(
            status_code=404, detail={"code": "not_found", "message": "Unknown job."}
        )
    root = Path(job["root"])
    if root.is_dir():
        _remove_worktree(root, job_id)
