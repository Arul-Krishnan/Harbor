"""Bot persistence: SQLite (global) + YAML files (.harbor/bots/*.yaml, per-project)."""

from __future__ import annotations

import contextlib
import json
import os
import tempfile
from pathlib import Path
from typing import Any

from harbor_backend.bots.schema import BotDefinition
from harbor_backend.bots.starters import STARTER_BOTS
from harbor_backend.db import Database

try:
    import yaml  # type: ignore[import-untyped]
    _HAS_YAML = True
except ImportError:
    _HAS_YAML = False


class InvalidBot:
    """A bot file that failed validation — listed with an error flag instead of dropped."""

    def __init__(self, source: str, error: str) -> None:
        self.source = source
        self.error = error

    def to_dict(self) -> dict[str, Any]:
        return {"invalid": True, "source": self.source, "error": self.error}


class BotStore:
    def __init__(self, database: Database) -> None:
        self._db = database

    # ── CRUD ──────────────────────────────────────────────────────────────────

    async def list_bots(
        self, include_starters: bool = True
    ) -> tuple[list[BotDefinition], list[dict[str, Any]]]:
        """Return (valid_bots, error_entries). Invalid stored rows are listed, not dropped."""
        rows = await self._db.fetchall("SELECT document FROM bots ORDER BY id")
        stored: dict[str, BotDefinition] = {}
        errors: list[dict[str, Any]] = []
        for row in rows:
            raw = str(row["document"])
            try:
                bot = BotDefinition.model_validate_json(raw)
                stored[bot.id] = bot
            except Exception as exc:
                # Surface the invalid row with its error instead of silently dropping it
                try:
                    partial = json.loads(raw)
                    source = str(partial.get("id") or partial.get("name") or "unknown")
                except Exception:
                    source = "unknown"
                errors.append(InvalidBot(source, str(exc)).to_dict())

        result: list[BotDefinition] = []
        if include_starters:
            for starter in STARTER_BOTS:
                result.append(stored.get(starter.id, starter))
        for bot in stored.values():
            if bot.id not in {b.id for b in STARTER_BOTS}:
                result.append(bot)
        return result, errors

    async def get(self, bot_id: str) -> BotDefinition | None:
        row = await self._db.fetchone(
            "SELECT document FROM bots WHERE id = ?", (bot_id,)
        )
        if row is not None:
            return BotDefinition.model_validate_json(str(row["document"]))
        # Fall back to starter
        return next((b for b in STARTER_BOTS if b.id == bot_id), None)

    async def upsert(self, bot: BotDefinition) -> None:
        doc = bot.model_dump_json(by_alias=True)
        await self._db.execute(
            """
            INSERT INTO bots (id, document) VALUES (?, ?)
            ON CONFLICT(id) DO UPDATE SET document = excluded.document
            """,
            (bot.id, doc),
        )

    async def delete(self, bot_id: str) -> None:
        await self._db.execute("DELETE FROM bots WHERE id = ?", (bot_id,))

    async def duplicate(self, bot_id: str, new_id: str, new_name: str) -> BotDefinition | None:
        original = await self.get(bot_id)
        if original is None:
            return None
        copy = original.model_copy(update={"id": new_id, "name": new_name, "builtin": False})
        await self.upsert(copy)
        return copy

    # ── Project-scoped YAML bots ──────────────────────────────────────────────

    def load_project_bots(
        self, root: Path
    ) -> tuple[list[BotDefinition], list[dict[str, Any]]]:
        bots_dir = root / ".harbor" / "bots"
        if not bots_dir.is_dir():
            return [], []
        valid: list[BotDefinition] = []
        errors: list[dict[str, Any]] = []
        for f in sorted(bots_dir.glob("*.yaml")) + sorted(bots_dir.glob("*.yml")):
            try:
                bot = _load_yaml_bot(f)
                if bot is not None:
                    valid.append(bot)
            except Exception as exc:
                errors.append(InvalidBot(str(f), str(exc)).to_dict())
        return valid, errors

    def save_project_bot(self, root: Path, bot: BotDefinition) -> None:
        bots_dir = root / ".harbor" / "bots"
        bots_dir.mkdir(parents=True, exist_ok=True)
        path = bots_dir / f"{bot.id}.yaml"
        _write_yaml_bot_atomic(path, bot)

    def delete_project_bot(self, root: Path, bot_id: str) -> None:
        for ext in (".yaml", ".yml"):
            p = root / ".harbor" / "bots" / f"{bot_id}{ext}"
            if p.exists():
                p.unlink()


def _load_yaml_bot(path: Path) -> BotDefinition | None:
    text = path.read_text(encoding="utf-8")
    if _HAS_YAML:
        data: Any = yaml.safe_load(text)
    else:
        data = json.loads(text)
    if not isinstance(data, dict):
        return None
    data.setdefault("scope", "project")
    return BotDefinition.model_validate(data)


def _write_yaml_bot_atomic(path: Path, bot: BotDefinition) -> None:
    """Write atomically: write to a temp file in the same directory, then rename."""
    data = json.loads(bot.model_dump_json(by_alias=True))
    content: str
    if _HAS_YAML:
        content = yaml.dump(data, allow_unicode=True, sort_keys=False)
    else:
        content = json.dumps(data, indent=2, ensure_ascii=False)
    dir_ = path.parent
    fd, tmp = tempfile.mkstemp(dir=dir_, suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(content)
        os.replace(tmp, path)
    except Exception:
        with contextlib.suppress(OSError):
            os.unlink(tmp)
        raise
