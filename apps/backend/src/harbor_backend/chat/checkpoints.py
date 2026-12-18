"""AI change checkpoints: save originals before edits, restore on revert/re-apply.

State machine per change:
  pending -> accepted | reverted
  accepted -> reverted (revoke)
  reverted -> accepted (re-apply)

Never touches git state.
"""

from __future__ import annotations

import difflib
import json
from pathlib import Path
from typing import Any

# ── Diff helpers ──────────────────────────────────────────────────────────────


def _normalise(text: str) -> str:
    """Strip CRLF so line counts are accurate on Windows."""
    return text.replace("\r\n", "\n").replace("\r", "\n")


def diff_line_counts(original: str, updated: str) -> tuple[int, int]:
    """Return (added, removed) line counts, ignoring CRLF-only differences."""
    a = _normalise(original).splitlines(keepends=True)
    b = _normalise(updated).splitlines(keepends=True)
    added = removed = 0
    for group in difflib.SequenceMatcher(None, a, b).get_grouped_opcodes(3):
        for tag, i1, i2, j1, j2 in group:
            if tag in ("replace", "delete"):
                removed += i2 - i1
            if tag in ("replace", "insert"):
                added += j2 - j1
    return added, removed


def unified_diff(original: str, updated: str, path: str) -> str:
    a = _normalise(original).splitlines(keepends=True)
    b = _normalise(updated).splitlines(keepends=True)
    return "".join(difflib.unified_diff(a, b, fromfile=f"a/{path}", tofile=f"b/{path}"))


# ── Checkpoint persistence ────────────────────────────────────────────────────


class CheckpointStore:
    """Stores AI-turn checkpoints in SQLite via the shared Database object."""

    def __init__(self, database: Any) -> None:
        self._db = database

    async def save(
        self,
        turn_id: str,
        root: str,
        files: list[dict[str, Any]],
        timestamp: str,
    ) -> None:
        """Persist a checkpoint for one AI turn (list of {path, original, updated, status})."""
        doc = json.dumps({"turnId": turn_id, "root": root, "files": files, "createdAt": timestamp})
        await self._db.execute(
            """
            INSERT INTO ai_checkpoints (turn_id, root, document, created_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(turn_id) DO UPDATE SET document = excluded.document
            """,
            (turn_id, root, doc, timestamp),
        )

    async def load(self, turn_id: str) -> dict[str, Any] | None:
        row = await self._db.fetchone(
            "SELECT document FROM ai_checkpoints WHERE turn_id = ?", (turn_id,)
        )
        if row is None:
            return None
        return json.loads(str(row["document"]))  # type: ignore[no-any-return]

    async def list_for_root(self, root: str) -> list[dict[str, Any]]:
        rows = await self._db.fetchall(
            "SELECT document FROM ai_checkpoints WHERE root = ? ORDER BY created_at DESC",
            (root,),
        )
        result = []
        for row in rows:
            try:
                result.append(json.loads(str(row["document"])))
            except Exception:
                pass
        return result

    async def update_file_status(
        self, turn_id: str, path: str, status: str, timestamp: str
    ) -> None:
        doc = await self.load(turn_id)
        if doc is None:
            return
        for f in doc.get("files", []):
            if f.get("path") == path:
                f["status"] = status
                f["updatedAt"] = timestamp
        await self._db.execute(
            "UPDATE ai_checkpoints SET document = ? WHERE turn_id = ?",
            (json.dumps(doc), turn_id),
        )

    async def update_hunk_status(
        self, turn_id: str, path: str, hunk_idx: int, status: str, timestamp: str
    ) -> None:
        doc = await self.load(turn_id)
        if doc is None:
            return
        for f in doc.get("files", []):
            if f.get("path") == path:
                hunks = f.setdefault("hunks", [])
                while len(hunks) <= hunk_idx:
                    hunks.append({"status": "pending"})
                hunks[hunk_idx]["status"] = status
                hunks[hunk_idx]["updatedAt"] = timestamp
        await self._db.execute(
            "UPDATE ai_checkpoints SET document = ? WHERE turn_id = ?",
            (json.dumps(doc), turn_id),
        )


# ── File operations ───────────────────────────────────────────────────────────


def restore_file(root_path: Path, relative: str, original: str) -> None:
    """Write original content back, re-creating the file if it was deleted.
    Preserves CRLF/LF exactly as stored in the checkpoint."""
    target = root_path / relative
    target.parent.mkdir(parents=True, exist_ok=True)
    # Write as bytes to avoid platform line-ending translation
    target.write_bytes(original.encode("utf-8"))


def remove_file(root_path: Path, relative: str) -> None:
    """Remove a file that was created by the AI (revert a creation)."""
    target = root_path / relative
    if target.exists():
        target.unlink()


def build_file_entry(
    root: Path,
    relative: str,
    updated_text: str,
    op: str = "modified",
) -> dict[str, Any]:
    """Build a checkpoint file entry with original content and diff stats."""
    path = root / relative
    original = path.read_text(encoding="utf-8") if path.is_file() else ""
    added, removed = diff_line_counts(original, updated_text)
    diff = unified_diff(original, updated_text, relative)
    return {
        "path": relative,
        "op": op,  # modified | created | deleted | renamed
        "original": original,
        "updated": updated_text,
        "diff": diff,
        "added": added,
        "removed": removed,
        "status": "pending",
    }
