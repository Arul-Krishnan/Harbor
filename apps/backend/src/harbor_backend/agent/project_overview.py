"""Project overview cache: build once, store in SQLite, refresh on file changes (debounced).

The overview is a compact JSON snapshot of the project's framework, language, package manager,
top-3-level folder structure, key config files, scripts, styling, and test setup.
It is injected into every agent run instead of re-reading the project from scratch.
"""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any

_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}  # root → (timestamp, overview)
_TTL = 60.0  # seconds; refreshed on file-watcher events too
# mtime snapshot: root → max mtime of tracked files at last build
_MTIME: dict[str, float] = {}


def _max_mtime(root: Path) -> float:
    """Return the max mtime of non-ignored files (capped at 200 files for speed)."""
    skip = {".git", "node_modules", "__pycache__", ".venv", "dist", "out", "release"}
    best = 0.0
    count = 0
    for p in root.rglob("*"):
        if count >= 200:
            break
        if any(part in skip for part in p.parts):
            continue
        if p.is_file():
            try:
                best = max(best, p.stat().st_mtime)
            except OSError:
                pass
            count += 1
    return best


def _detect_framework(root: Path) -> str:
    if (
        (root / "next.config.js").exists()
        or (root / "next.config.ts").exists()
        or (root / "next.config.mjs").exists()
    ):
        return "nextjs"
    if (root / "vite.config.ts").exists() or (root / "vite.config.js").exists():
        return "vite"
    if (root / "angular.json").exists():
        return "angular"
    if (root / "svelte.config.js").exists():
        return "svelte"
    if (root / "nuxt.config.ts").exists() or (root / "nuxt.config.js").exists():
        return "nuxt"
    if (root / "package.json").exists():
        return "node"
    if (root / "pyproject.toml").exists() or (root / "setup.py").exists():
        return "python"
    if (root / "pom.xml").exists():
        return "java-maven"
    if (root / "build.gradle").exists() or (root / "build.gradle.kts").exists():
        return "java-gradle"
    return "unknown"


def _detect_language(root: Path) -> str:
    exts: dict[str, int] = {}
    for p in root.rglob("*"):
        if not p.is_file():
            continue
        skip = {".git", "node_modules", "__pycache__", ".venv", "dist", "out"}
        if any(part in skip for part in p.parts):
            continue
        ext = p.suffix.lower()
        if ext:
            exts[ext] = exts.get(ext, 0) + 1
    if not exts:
        return "unknown"
    return max(exts, key=lambda e: exts[e])


def _detect_pkg_manager(root: Path) -> str:
    if (root / "pnpm-lock.yaml").exists():
        return "pnpm"
    if (root / "yarn.lock").exists():
        return "yarn"
    if (root / "package-lock.json").exists():
        return "npm"
    if (root / "pyproject.toml").exists():
        return "pip/uv"
    if (root / "Pipfile").exists():
        return "pipenv"
    return "unknown"


def _layout_hint(root: Path, framework: str) -> str:
    """Return the conventional layout file location for the detected framework."""
    if framework == "nextjs":
        app_dir = root / "app"
        if app_dir.is_dir():
            return "app/layout.tsx"
        return "pages/_app.tsx"
    if framework in {"vite", "node"}:
        src = root / "src"
        if src.is_dir():
            return "src/layouts/Layout.tsx"
        return "src/Layout.tsx"
    return "src/Layout.tsx"


def _top_structure(root: Path, max_depth: int = 3) -> list[str]:
    lines: list[str] = []
    for p in sorted(root.rglob("*")):
        skip = {".git", "node_modules", "__pycache__", ".venv", "dist", "out", "release"}
        if any(part in skip for part in p.parts):
            continue
        rel = p.relative_to(root)
        depth = len(rel.parts)
        if depth > max_depth:
            continue
        lines.append(("  " * (depth - 1)) + rel.parts[-1] + ("/" if p.is_dir() else ""))
        if len(lines) >= 120:
            break
    return lines


def _scripts(root: Path) -> dict[str, str]:
    pkg = root / "package.json"
    if pkg.is_file():
        try:
            data = json.loads(pkg.read_text(encoding="utf-8"))
            scripts = data.get("scripts") or {}
            return {k: str(v) for k, v in list(scripts.items())[:10]}
        except Exception:
            pass
    return {}


def build_overview(root: Path) -> dict[str, Any]:
    framework = _detect_framework(root)
    return {
        "framework": framework,
        "language": _detect_language(root),
        "pkg_manager": _detect_pkg_manager(root),
        "layout_hint": _layout_hint(root, framework),
        "structure": _top_structure(root),
        "scripts": _scripts(root),
        "has_ts": (root / "tsconfig.json").exists(),
        "has_tailwind": (
            (root / "tailwind.config.js").exists() or (root / "tailwind.config.ts").exists()
        ),
        "has_css_modules": any(root.rglob("*.module.css")),
        "test_runner": (
            "vitest"
            if (root / "vitest.config.ts").exists() or (root / "vitest.config.js").exists()
            else "jest"
            if (root / "jest.config.js").exists() or (root / "jest.config.ts").exists()
            else "pytest"
            if (root / "pyproject.toml").exists()
            else "unknown"
        ),
    }


def get_overview(root: Path) -> dict[str, Any]:
    """Return cached overview, rebuilding if stale (TTL, missing, or files changed)."""
    key = str(root)
    entry = _CACHE.get(key)
    if entry and (time.monotonic() - entry[0]) < _TTL:
        # Also check mtime — invalidate if files changed
        current_mtime = _max_mtime(root)
        if current_mtime <= _MTIME.get(key, 0.0):
            return entry[1]
    overview = build_overview(root)
    _CACHE[key] = (time.monotonic(), overview)
    _MTIME[key] = _max_mtime(root)
    return overview


def invalidate(root: Path) -> None:
    """Call this from the file watcher to force a rebuild on next access."""
    _CACHE.pop(str(root), None)
    _MTIME.pop(str(root), None)


def overview_as_context(root: Path) -> str:
    """Return a compact string suitable for injection into agent prompts."""
    ov = get_overview(root)
    lines = [
        f"Framework: {ov['framework']}",
        f"Language: {ov['language']}",
        f"Package manager: {ov['pkg_manager']}",
        f"Layout file convention: {ov['layout_hint']}",
        f"TypeScript: {ov['has_ts']}",
        f"Tailwind: {ov['has_tailwind']}",
        f"Test runner: {ov['test_runner']}",
        "Structure (top 3 levels):",
    ]
    lines += ["  " + item for item in ov["structure"][:40]]
    if ov["scripts"]:
        scripts_str = ", ".join(f"{k}={v}" for k, v in list(ov["scripts"].items())[:5])
        lines.append("Scripts: " + scripts_str)
    return "\n".join(lines)
