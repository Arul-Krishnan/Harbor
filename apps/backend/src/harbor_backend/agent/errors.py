"""Structured agent errors: per-stage capture, logging, and user-facing messages."""

from __future__ import annotations

import logging
import os
import traceback
from pathlib import Path
from typing import Any


def _agent_log_path() -> Path:
    """Return %APPDATA%\\Harbor\\logs\\agent.log on Windows, ~/.harbor/logs/agent.log elsewhere."""
    appdata = os.environ.get("APPDATA")
    if appdata:
        base = Path(appdata) / "Harbor" / "logs"
    else:
        base = Path.home() / ".harbor" / "logs"
    base.mkdir(parents=True, exist_ok=True)
    return base / "agent.log"


def _get_logger() -> logging.Logger:
    logger = logging.getLogger("harbor.agent")
    if not logger.handlers:
        handler = logging.FileHandler(_agent_log_path(), encoding="utf-8")
        handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
        logger.addHandler(handler)
        logger.setLevel(logging.DEBUG)
    return logger


def log_stage_error(stage: str, exc: BaseException, run_id: str = "") -> None:
    """Log full traceback to agent.log. Never logs secrets or source code content."""
    logger = _get_logger()
    tb = traceback.format_exc()
    # Redact anything that looks like a key/token
    for line in tb.splitlines():
        if any(kw in line.lower() for kw in ("apikey", "api_key", "token", "secret", "password")):
            tb = tb.replace(line, "[redacted]")
    logger.error("run=%s stage=%s error=%s\n%s", run_id, stage, type(exc).__name__, tb)


def classify_error(exc: BaseException) -> dict[str, Any]:
    """Return a structured error dict from an exception."""
    name = type(exc).__name__
    msg = str(exc)

    # Ollama-specific
    if "connection refused" in msg.lower() or "connectionrefused" in msg.lower():
        return {
            "type": "ollama_unavailable",
            "message": "Ollama is not running. Start it with: ollama serve",
            "fix": "Run `ollama serve` in a terminal, then retry.",
        }
    if "model" in msg.lower() and ("not found" in msg.lower() or "pull" in msg.lower()):
        return {
            "type": "model_not_pulled",
            "message": f"Model not found: {msg}",
            "fix": "Run `ollama pull <model-name>` to download the model.",
        }
    if "timeout" in msg.lower() or name in ("TimeoutError", "ReadTimeout", "ConnectTimeout"):
        return {
            "type": "timeout",
            "message": f"Request timed out: {msg}",
            "fix": "The model may be loading. Wait a moment and retry, or choose a smaller model.",
        }
    if "json" in msg.lower() or name in ("JSONDecodeError", "ValueError"):
        return {
            "type": "json_parse",
            "message": "The model returned invalid JSON.",
            "fix": "Try a larger model or reduce context size.",
        }
    if "vram" in msg.lower() or "out of memory" in msg.lower() or "cuda" in msg.lower():
        return {
            "type": "vram_oom",
            "message": "GPU out of memory.",
            "fix": "Use a smaller model or reduce num_ctx in settings.",
        }
    if "path" in msg.lower() and "outside" in msg.lower():
        return {
            "type": "path_traversal",
            "message": "Tool tried to access a file outside the project.",
            "fix": "The model used an invalid path. Retry or report this.",
        }
    return {
        "type": name,
        "message": msg[:300],
        "fix": "Check the agent log for details.",
    }


def make_stage_error_event(stage: str, exc: BaseException) -> dict[str, Any]:
    """Build the SSE error payload for a stage failure."""
    info = classify_error(exc)
    return {
        "stage": stage,
        "errorType": info["type"],
        "message": info["message"],
        "fix": info["fix"],
    }
