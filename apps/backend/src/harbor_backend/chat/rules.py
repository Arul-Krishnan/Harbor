"""Load project rules from .harbor/rules/*.md and AGENTS.md."""

from pathlib import Path


def load_project_rules(root: Path) -> str:
    """Return concatenated rule text, capped at 8 KB."""
    parts: list[str] = []
    used = 0
    cap = 8192

    def _add(path: Path, label: str) -> None:
        nonlocal used
        if used >= cap:
            return
        try:
            text = path.read_text(encoding="utf-8", errors="replace").strip()
        except OSError:
            return
        if not text:
            return
        chunk = f"# {label}\n{text}"[: cap - used]
        parts.append(chunk)
        used += len(chunk)

    agents_md = root / "AGENTS.md"
    if agents_md.is_file():
        _add(agents_md, "AGENTS.md")

    rules_dir = root / ".harbor" / "rules"
    if rules_dir.is_dir():
        for md in sorted(rules_dir.glob("*.md")):
            _add(md, md.name)

    return "\n\n".join(parts)
