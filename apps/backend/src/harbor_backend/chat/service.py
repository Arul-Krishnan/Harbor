"""Ask, edit, agent, and review. Only edit and an approved agent write files."""

# Model JSON has no stubs.
# pyright: reportUnknownMemberType=false, reportUnknownVariableType=false, reportUnknownArgumentType=false, reportOptionalIterable=false

import difflib
import json
from pathlib import Path
from typing import Any

from harbor_backend.chat.checkpoints import build_file_entry, diff_line_counts, unified_diff
from harbor_backend.orchestration.graph import LocalModel

_MODES = {"ask", "edit", "agent", "review", "plan"}


class ChatError(ValueError):
    pass


def start_chat(
    root: Path,
    mode: str,
    prompt: str,
    model: LocalModel,
    model_id: str,
    rules: str = "",
) -> dict[str, Any]:
    if mode not in _MODES:
        raise ChatError("Mode must be ask, edit, agent, review, or plan.")
    context = _bounded(root)
    system = (
        "Reply with one JSON object only, no markdown fences. "
        "ask mode: {\"answer\": \"...\"}. "
        "edit mode: {\"path\": \"file.py\", \"find\": \"old text\", \"replace\": \"new text\"} "
        "or {\"path\": \"file.py\", \"content\": \"full file text\"} to rewrite the whole file. "
        "agent mode: {\"answer\": \"what you will do\", \"files\": [{\"path\": \"...\", \"text\": \"...\"}]}. "
        "plan mode: {\"steps\": [\"step 1\", \"step 2\"]}"
    )
    if rules:
        system = f"{system}\n\nProject rules:\n{rules}"
    result = model.generate(
        system=system,
        prompt=json.dumps({"mode": mode, "prompt": prompt, "context": context}),
        model_id=model_id,
    )
    from harbor_backend.providers.json_text import parse_model_json

    parsed = parse_model_json(result.text)
    # Fall back to raw text if model didn't return valid JSON
    raw_text = result.text.strip()
    if mode in {"ask", "review"}:
        answer = str(parsed.get("answer") or "") or raw_text
        return {
            "mode": mode,
            "status": "read-only",
            "answer": answer,
            "wroteFiles": False,
            "modelId": model_id,
        }
    if mode == "plan":
        steps = parsed.get("steps") if isinstance(parsed.get("steps"), list) else []
        answer = str(parsed.get("answer") or "") or raw_text
        return {
            "mode": "plan",
            "status": "read-only",
            "steps": [str(s) for s in steps],
            "answer": answer,
            "wroteFiles": False,
            "modelId": model_id,
        }
    if mode == "edit":
        return _edit(root, parsed, model_id)
    return _propose(parsed, model_id, raw_text)


def apply_agent(root: Path, pending: list[dict[str, str]]) -> list[str]:
    written = []
    for item in pending:
        path = _contained(root, str(item.get("path") or ""))
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(str(item.get("text") or ""), encoding="utf-8")
        written.append(path.relative_to(root).as_posix())
    return written


def revert_edit(root: Path, originals: dict[str, str]) -> list[str]:
    restored = []
    for relative, text in originals.items():
        path = _contained(root, relative)
        path.write_text(text, encoding="utf-8")
        restored.append(relative)
    return restored


def _edit(root: Path, parsed: dict[str, Any], model_id: str) -> dict[str, Any]:
    relative = str(parsed.get("path") or "README.md")
    path = _contained(root, relative)
    original = path.read_text(encoding="utf-8") if path.is_file() else ""
    needle = str(parsed.get("find") or "")
    replacement = str(parsed.get("replace") or "")
    # If model returns full file content instead of find/replace, use it directly
    full_content = str(parsed.get("content") or "")
    if full_content:
        updated = full_content
    elif needle:
        updated = original.replace(needle, replacement, 1)
    else:
        updated = replacement or original
    # Build checkpoint entry before writing
    entry = build_file_entry(root, relative, updated, op="modified")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(updated, encoding="utf-8")
    diff = entry["diff"] or "".join(
        difflib.unified_diff(
            original.splitlines(keepends=True),
            updated.splitlines(keepends=True),
            fromfile=f"a/{relative}",
            tofile=f"b/{relative}",
        )
    )
    return {
        "mode": "edit",
        "status": "applied",
        "diff": diff,
        "originals": {relative: original},
        "wroteFiles": True,
        "modelId": model_id,
        # Checkpoint data for the Changes card
        "changedFiles": [
            {
                "path": relative,
                "op": "modified",
                "added": entry["added"],
                "removed": entry["removed"],
                "status": "pending",
            }
        ],
    }


def _propose(parsed: dict[str, Any], model_id: str, raw_text: str = "") -> dict[str, Any]:
    files = parsed.get("files") if isinstance(parsed.get("files"), list) else []
    pending = []
    for item in files:
        if isinstance(item, dict) and item.get("path"):
            pending.append({"path": str(item["path"]), "text": str(item.get("text") or "")})
    answer = str(parsed.get("answer") or parsed.get("note") or "")
    if not answer and not pending:
        answer = raw_text
    return {
        "mode": "agent",
        "status": "waiting-approval",
        "answer": answer,
        "pending": pending,
        "wroteFiles": False,
        "modelId": model_id,
    }


def _bounded(root: Path) -> str:
    parts: list[str] = []
    used = 0
    for path in sorted(root.rglob("*")):
        if not path.is_file() or used >= 4000:
            break
        if any(part in {".git", "node_modules"} for part in path.parts):
            continue
        text = path.read_text(encoding="utf-8", errors="replace")[:800]
        relative = path.relative_to(root).as_posix()
        piece = f"{relative}\n{text}"
        parts.append(piece[: 4000 - used])
        used += len(parts[-1])
    return "\n".join(parts)


def _contained(root: Path, relative: str) -> Path:
    if not relative or relative.startswith("/") or "\\" in relative or ".." in Path(relative).parts:
        raise ChatError("That path is outside the open folder.")
    target = (root / relative).resolve()
    target.relative_to(root.resolve())
    return target
