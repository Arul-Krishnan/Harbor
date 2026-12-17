"""Walk a project into language, manifest, symbol, and chunk records.

The context budget is 6000 characters. Search never places the whole tree
into that string. Chunks follow Python AST nodes or brace-bounded
functions and classes, and each chunk keeps its path and line range.
"""

import ast
import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, cast

CONTEXT_BUDGET_CHARS = 6000
_IGNORED = {
    ".git",
    ".venv",
    "node_modules",
    "dist",
    "build",
    "__pycache__",
    ".pytest_cache",
}
_LANG = {
    ".py": "python",
    ".ts": "typescript",
    ".tsx": "typescript",
    ".js": "javascript",
    ".jsx": "javascript",
    ".go": "go",
    ".rs": "rust",
    ".md": "markdown",
}
_MANIFESTS = {"package.json", "pyproject.toml", "requirements.txt", "go.mod", "Cargo.toml"}
_FUNC = re.compile(
    r"^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_][A-Za-z0-9_]*)"
    r"|^(?:export\s+)?class\s+([A-Za-z_][A-Za-z0-9_]*)",
    re.MULTILINE,
)


@dataclass
class Chunk:
    path: str
    start_line: int
    end_line: int
    symbol: str
    text: str


@dataclass
class Scan:
    languages: list[dict[str, Any]]
    manifests: list[dict[str, Any]]
    symbols: list[dict[str, Any]]
    dependencies: dict[str, Any]
    chunks: list[Chunk]


def scan_tree(root: Path) -> Scan:
    languages: dict[str, int] = {}
    manifests: list[dict[str, Any]] = []
    symbols: list[dict[str, Any]] = []
    edges: list[dict[str, str]] = []
    chunks: list[Chunk] = []
    for path in _files(root):
        relative = path.relative_to(root).as_posix()
        language = _LANG.get(path.suffix.lower(), "text")
        languages[language] = languages.get(language, 0) + 1
        text = _read(path)
        if path.name in _MANIFESTS:
            manifests.append({"path": relative, "dependencies": _manifest_deps(path.name, text)})
            for name in manifests[-1]["dependencies"]:
                edges.append({"source": relative, "target": str(name), "kind": "manifest"})
        file_chunks = _chunks(relative, path.suffix.lower(), text)
        chunks.extend(file_chunks)
        for chunk in file_chunks:
            if chunk.symbol != "(file)":
                symbols.append(
                    {
                        "name": chunk.symbol,
                        "path": chunk.path,
                        "line": chunk.start_line,
                    }
                )
        for target in _imports(path.suffix.lower(), text):
            edges.append({"source": relative, "target": target, "kind": "import"})
    return Scan(
        languages=[{"language": name, "files": count} for name, count in sorted(languages.items())],
        manifests=manifests,
        symbols=symbols,
        dependencies={"edges": edges},
        chunks=chunks,
    )


def _files(root: Path) -> list[Path]:
    found: list[Path] = []
    for path in root.rglob("*"):
        if not path.is_file():
            continue
        if any(part in _IGNORED for part in path.relative_to(root).parts):
            continue
        if path.stat().st_size > 200_000:
            continue
        found.append(path)
    return sorted(found)


def _read(path: Path) -> str:
    raw = path.read_bytes()
    if b"\x00" in raw:
        return ""
    return raw.decode("utf-8", errors="replace")


def _chunks(relative: str, suffix: str, text: str) -> list[Chunk]:
    if not text.strip():
        return []
    if suffix == ".py":
        return _python_chunks(relative, text)
    if suffix in {".ts", ".tsx", ".js", ".jsx"}:
        return _brace_chunks(relative, text)
    lines = text.splitlines()
    return [Chunk(relative, 1, max(len(lines), 1), "(file)", text)]


def _python_chunks(relative: str, text: str) -> list[Chunk]:
    try:
        tree = ast.parse(text)
    except SyntaxError:
        lines = text.splitlines()
        return [Chunk(relative, 1, max(len(lines), 1), "(file)", text)]
    lines = text.splitlines()
    chunks: list[Chunk] = []
    for node in tree.body:
        if isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef):
            start = node.lineno
            end = node.end_lineno or start
            body = "\n".join(lines[start - 1 : end])
            chunks.append(Chunk(relative, start, end, node.name, body))
    chunks.extend(_gaps(relative, lines, chunks))
    if chunks:
        return chunks
    return [Chunk(relative, 1, max(len(lines), 1), "(file)", text)]


def _brace_chunks(relative: str, text: str) -> list[Chunk]:
    lines = text.splitlines()
    chunks: list[Chunk] = []
    for match in _FUNC.finditer(text):
        name = match.group(1) or match.group(2) or "(file)"
        start = text[: match.start()].count("\n") + 1
        end = _brace_end(lines, start)
        body = "\n".join(lines[start - 1 : end])
        chunks.append(Chunk(relative, start, end, name, body))
    if chunks:
        return chunks
    return [Chunk(relative, 1, max(len(lines), 1), "(file)", text)]


def _gaps(relative: str, lines: list[str], chunks: list[Chunk]) -> list[Chunk]:
    covered: set[int] = set()
    for chunk in chunks:
        covered.update(range(chunk.start_line, chunk.end_line + 1))
    gaps: list[Chunk] = []
    start: int | None = None
    for index, line in enumerate(lines, start=1):
        if index in covered or not line.strip():
            if start is not None:
                gaps.append(_gap(relative, lines, start, index - 1))
                start = None
            continue
        if start is None:
            start = index
    if start is not None:
        gaps.append(_gap(relative, lines, start, len(lines)))
    return gaps


def _gap(relative: str, lines: list[str], start: int, end: int) -> Chunk:
    return Chunk(relative, start, end, "(module)", "\n".join(lines[start - 1 : end]))


def _brace_end(lines: list[str], start: int) -> int:
    depth = 0
    seen = False
    for index in range(start - 1, len(lines)):
        depth += lines[index].count("{") - lines[index].count("}")
        if "{" in lines[index]:
            seen = True
        if seen and depth <= 0:
            return index + 1
    return len(lines)


def _imports(suffix: str, text: str) -> list[str]:
    if suffix == ".py":
        return _python_imports(text)
    if suffix in {".ts", ".tsx", ".js", ".jsx"}:
        return re.findall(r"""(?:from|require\()\s*['"]([^'"]+)['"]""", text)
    return []


def _python_imports(text: str) -> list[str]:
    try:
        tree = ast.parse(text)
    except SyntaxError:
        return []
    names: list[str] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            names.extend(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module:
            names.append(node.module)
    return names


def _manifest_deps(name: str, text: str) -> list[str]:
    if name == "package.json":
        try:
            parsed = json.loads(text)
        except json.JSONDecodeError:
            return []
        if not isinstance(parsed, dict):
            return []
        document = cast(dict[str, object], parsed)
        deps: list[str] = []
        for key in ("dependencies", "devDependencies"):
            block = document.get(key)
            if isinstance(block, dict):
                names = cast(dict[str, object], block)
                deps.extend(str(name) for name in names)
        return deps
    if name == "requirements.txt":
        return [line.split("==", 1)[0].strip() for line in text.splitlines() if line.strip()]
    if name == "pyproject.toml":
        return re.findall(r'"([A-Za-z0-9_.-]+)"', text)
    return []
