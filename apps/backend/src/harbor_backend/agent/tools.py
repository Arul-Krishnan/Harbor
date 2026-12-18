"""Agent tools. Each returns a plain string result or raises ToolError."""

from __future__ import annotations

import hashlib
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path, PurePosixPath
from typing import Any

from harbor_backend.chat.checkpoints import build_file_entry
from harbor_backend.chat.context_meter import trim_tool_output
from harbor_backend.config import Settings


class ToolError(ValueError):
    pass


_settings = Settings()
_MAX_OUTPUT = _settings.agent_max_tool_output_bytes
_TIMEOUT = _settings.agent_tool_timeout_seconds
_INSTALL_TIMEOUT = _settings.agent_install_timeout_seconds
_MAX_TOOL_CALLS = _settings.agent_max_tool_calls_per_turn
_IS_WINDOWS = sys.platform == "win32"

# Commands that should never block the run (long-running servers)
_BLOCKING_PATTERNS = (
    "uvicorn ",
    "uvicorn",
    "npm run dev",
    "npm start",
    "pnpm dev",
    "vite",
    "flask run",
    "django runserver",
    "python -m http.server",
    "node server",
    "nodemon",
)
# Commands that need a longer timeout (package installs)
_INSTALL_PATTERNS = (
    "pip install",
    "pip3 install",
    "npm install",
    "pnpm add",
    "pnpm install",
    "yarn add",
)

# Unix→Windows shell translations
_UNIX_TRANSLATIONS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"^source\s+"), ""),  # source activate → stripped (handled via venv path)
    (re.compile(r"^\./"), ""),  # ./script.sh → script.sh
    (re.compile(r"\brm\s+-rf\b"), "rmdir /s /q"),
    (re.compile(r"\brm\s+-r\b"), "rmdir /s /q"),
    (re.compile(r"\brm\s+"), "del /f "),
    (re.compile(r"\bcp\s+"), "copy "),
    (re.compile(r"\bmv\s+"), "move "),
    (re.compile(r"\bexport\s+([A-Z_]+)="), r"set \1="),
    (re.compile(r"\bcat\s+"), "type "),
    (re.compile(r"\bls\b"), "dir"),
    (re.compile(r"\bpwd\b"), "cd"),
    (re.compile(r"\bwhich\s+"), "where "),
    (re.compile(r"\btouch\s+"), "type nul > "),
    (re.compile(r"\bmkdir\s+-p\s+"), "mkdir "),
]


def _translate_unix_cmd(cmd: str) -> str:
    """Translate common Unix shell commands to Windows cmd.exe equivalents."""
    if not _IS_WINDOWS:
        return cmd
    result = cmd.strip()
    for pattern, replacement in _UNIX_TRANSLATIONS:
        result = pattern.sub(replacement, result)
    return result


def _is_blocking_command(cmd: str) -> bool:
    lower = cmd.lower().strip()
    return any(lower.startswith(p) or p in lower for p in _BLOCKING_PATTERNS)


def _is_install_command(cmd: str) -> bool:
    lower = cmd.lower()
    return any(p in lower for p in _INSTALL_PATTERNS)


def _resolve_python(root: Path) -> str:
    """Return the python executable: prefer venv in project root, else system python."""
    for venv_name in (".venv", "venv", "env"):
        venv = root / venv_name
        if _IS_WINDOWS:
            py = venv / "Scripts" / "python.exe"
        else:
            py = venv / "bin" / "python"
        if py.is_file():
            return str(py)
    # Fall back to system python
    if _IS_WINDOWS:
        return "py -3"
    return "python3"


def _resolve_pip(root: Path) -> str:
    """Return the pip executable from the project venv if present."""
    for venv_name in (".venv", "venv", "env"):
        venv = root / venv_name
        if _IS_WINDOWS:
            pip = venv / "Scripts" / "pip.exe"
        else:
            pip = venv / "bin" / "pip"
        if pip.is_file():
            return str(pip)
    if _IS_WINDOWS:
        return "pip"
    return "pip3"


def normalize_path(root: Path, raw: str) -> str:
    """Normalize a user-supplied path to a project-relative POSIX path.

    Accepts:
      - /backend/app/main.py  → backend/app/main.py
      - backend/app/main.py   → backend/app/main.py
      - .\\backend\\app       → backend/app
      - C:\\abs\\path          → rejected
    """
    if not raw:
        raise ToolError("Empty path.")
    # Strip leading slashes / backslashes and ./ prefix
    stripped = raw.lstrip("/\\").replace("\\", "/")
    if stripped.startswith("./"):
        stripped = stripped[2:]
    elif stripped == ".":
        stripped = ""
    # Reject absolute Windows paths like C:\...
    if re.match(r"^[A-Za-z]:/", stripped):
        raise ToolError(f"Absolute path outside project: {raw}")
    # Reject ../ traversal
    parts = PurePosixPath(stripped).parts
    if ".." in parts:
        raise ToolError(f"Path traversal not allowed: {raw}")
    # Verify it stays inside root
    target = (root / stripped).resolve()
    try:
        target.relative_to(root.resolve())
    except ValueError:
        raise ToolError(f"Path is outside the project folder: {raw}") from None
    return stripped


def _contained(root: Path, relative: str) -> Path:
    normalized = normalize_path(root, relative)
    return (root / normalized).resolve()


def tool_loop_key(name: str, args: dict[str, Any]) -> str:
    raw = name + json.dumps(args, sort_keys=True)
    return hashlib.md5(raw.encode()).hexdigest()  # noqa: S324


def check_loop(loop_counts: dict[str, int], key: str, max_repeats: int = 3) -> None:
    count = loop_counts.get(key, 0) + 1
    loop_counts[key] = count
    if count > max_repeats:
        raise ToolError(f"Loop detected: same tool call repeated {count} times.")


# ── Individual tools ──────────────────────────────────────────────────────────


def read_file(root: Path, path: str, max_chars: int = 8000) -> str:
    target = _contained(root, path)
    if not target.is_file():
        raise ToolError(f"{path} does not exist.")
    text = target.read_text(encoding="utf-8", errors="replace")
    if len(text) > max_chars:
        return text[:max_chars] + f"\n…[truncated, {len(text)} chars total]"
    return text


def search_files(root: Path, pattern: str, max_results: int = 30) -> str:
    """ripgrep search; falls back to Python glob if rg is unavailable."""
    import shutil

    if shutil.which("rg"):
        try:
            result = subprocess.run(
                ["rg", "--line-number", "--max-count", "3", "-e", pattern, str(root)],
                capture_output=True,
                text=True,
                timeout=10,
            )
            lines = result.stdout.splitlines()[:max_results]
            return "\n".join(lines) or "(no matches)"
        except Exception:
            pass
    # Python fallback
    matches: list[str] = []
    for p in sorted(root.rglob("*")):
        if not p.is_file() or any(
            part in {".git", "node_modules", "__pycache__"} for part in p.parts
        ):
            continue
        try:
            text = p.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        for i, line in enumerate(text.splitlines(), 1):
            if pattern.lower() in line.lower():
                rel = p.relative_to(root).as_posix()
                matches.append(f"{rel}:{i}: {line.rstrip()}")
                if len(matches) >= max_results:
                    break
        if len(matches) >= max_results:
            break
    return "\n".join(matches) or "(no matches)"


# ── Edit helpers ─────────────────────────────────────────────────────────────


def _detect_encoding(raw: bytes) -> tuple[str, bool]:
    """Return (encoding, has_bom). Detects UTF-8 BOM only."""
    if raw[:3] == b"\xef\xbb\xbf":
        return "utf-8-sig", True
    return "utf-8", False


def _detect_line_ending(text: str) -> str:
    """Return '\r\n' if file uses CRLF, else '\n'."""
    return "\r\n" if "\r\n" in text else "\n"


def _read_file_raw(target: Path) -> tuple[str, str, bool]:
    """Read file preserving encoding and line endings.
    Returns (text, line_ending, has_bom)."""
    raw = target.read_bytes()
    enc, has_bom = _detect_encoding(raw)
    text = raw.decode(enc, errors="replace")
    le = _detect_line_ending(text)
    return text, le, has_bom


def _write_file_atomic(target: Path, text: str, line_ending: str, has_bom: bool) -> None:
    """Write atomically: temp file → rename. Preserves CRLF and BOM."""
    import tempfile

    # Normalise to LF then re-apply desired line ending
    normalised = text.replace("\r\n", "\n").replace("\r", "\n")
    if line_ending == "\r\n":
        normalised = normalised.replace("\n", "\r\n")
    enc = "utf-8-sig" if has_bom else "utf-8"
    raw = normalised.encode(enc)
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=target.parent, prefix=".harbor_tmp_")
    try:
        os.write(fd, raw)
        os.close(fd)
        os.replace(tmp, target)
    except Exception:
        try:
            os.close(fd)
        except OSError:
            pass
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def _file_content_hash(target: Path) -> str:
    """SHA-256 of raw file bytes for conflict detection."""
    if not target.is_file():
        return ""
    return hashlib.sha256(target.read_bytes()).hexdigest()


def _fuzzy_find(text: str, pattern: str, threshold: float = 0.8) -> int:
    """Return start index of best fuzzy match of pattern in text, or -1.
    Uses SequenceMatcher ratio; only accepts matches above threshold."""
    import difflib

    pat_lines = pattern.splitlines()
    txt_lines = text.splitlines()
    if not pat_lines:
        return -1
    best_ratio = 0.0
    best_line = -1
    window = len(pat_lines)
    for i in range(len(txt_lines) - window + 1):
        chunk = "\n".join(txt_lines[i : i + window])
        ratio = difflib.SequenceMatcher(None, pattern, chunk).ratio()
        if ratio > best_ratio:
            best_ratio = ratio
            best_line = i
    if best_ratio < threshold:
        return -1
    # Return character offset of that line
    offset = 0
    for i, line in enumerate(txt_lines):
        if i == best_line:
            return offset
        offset += len(line) + 1  # +1 for \n
    return -1


def _strip_whitespace(s: str) -> str:
    """Collapse runs of whitespace for tolerant matching."""
    import re

    return re.sub(r"[ \t]+", " ", s).strip()


def _find_in_text(text: str, old_text: str) -> int:
    """Find old_text in text. Tries exact, then whitespace-tolerant, then fuzzy.
    Returns character offset or -1."""
    # 1. Exact
    idx = text.find(old_text)
    if idx != -1:
        return idx
    # 2. Whitespace-tolerant: normalise both sides line by line
    norm_old = _strip_whitespace(old_text)
    lines = text.splitlines(keepends=True)
    old_lines = old_text.splitlines()
    if old_lines:
        window = len(old_lines)
        for i in range(len(lines) - window + 1):
            chunk = "".join(lines[i : i + window])
            if _strip_whitespace(chunk) == norm_old:
                return sum(len(l) for l in lines[:i])
    # 3. Fuzzy
    return _fuzzy_find(text, old_text)


def _count_symbols(text: str) -> set[str]:
    """Extract top-level function/class/export/route names from text."""
    import re

    symbols: set[str] = set()
    for m in re.finditer(
        r"^(?:def |class |export (?:default )?(?:function |class )?|@app\.(?:get|post|put|delete|patch)\()([\w]+)",
        text,
        re.MULTILINE,
    ):
        symbols.add(m.group(1))
    return symbols


def _check_deletion_guard(original: str, updated: str, step_purpose: str) -> str | None:
    """Return a warning string if the edit removes too much, else None."""
    orig_lines = [l for l in original.splitlines() if l.strip()]
    new_lines = [l for l in updated.splitlines() if l.strip()]
    if not orig_lines:
        return None
    removed_pct = (len(orig_lines) - len(new_lines)) / len(orig_lines)
    if removed_pct > 0.30:
        return (
            f"Large deletion detected: {removed_pct:.0%} of lines removed "
            f"({len(orig_lines)} → {len(new_lines)} non-blank lines). "
            "Confirm this is intentional."
        )
    # Check for removed symbols not mentioned in the step purpose
    orig_syms = _count_symbols(original)
    new_syms = _count_symbols(updated)
    removed_syms = orig_syms - new_syms
    purpose_lower = step_purpose.lower()
    unintended = {s for s in removed_syms if s.lower() not in purpose_lower}
    if unintended:
        return (
            f"Large deletion detected: removed symbols not in step purpose: "
            f"{', '.join(sorted(unintended))}. Confirm this is intentional."
        )
    return None


def _merge_imports(original: str, new_imports: str) -> str:
    """Merge new_imports into the existing import block, skipping duplicates."""
    import re

    existing_lines = set(original.splitlines())
    to_add = [
        line for line in new_imports.splitlines() if line.strip() and line not in existing_lines
    ]
    if not to_add:
        return original
    # Find end of import block
    lines = original.splitlines(keepends=True)
    last_import = 0
    for i, line in enumerate(lines):
        if re.match(r"^(?:import |from |#.*import)", line):
            last_import = i
    insert_at = last_import + 1
    result = lines[:insert_at] + [l + "\n" for l in to_add] + lines[insert_at:]
    return "".join(result)


def _file_outline(text: str, max_lines: int = 60) -> str:
    """Return imports + function/class signatures for large-file context."""
    import re

    lines = text.splitlines()
    outline: list[str] = []
    for i, line in enumerate(lines, 1):
        if re.match(r"^(?:import |from |def |class |export |@app\.)", line):
            outline.append(f"{i:4d}: {line}")
        if len(outline) >= max_lines:
            break
    return "\n".join(outline)


def _numbered_lines(text: str, max_chars: int = 6000) -> str:
    """Return text with line numbers, truncated to max_chars."""
    lines = text.splitlines()
    numbered = "\n".join(f"{i + 1:4d}: {l}" for i, l in enumerate(lines))
    if len(numbered) > max_chars:
        outline = _file_outline(text)
        return (
            f"[File too large — showing outline only]\n{outline}\n[Full file: {len(lines)} lines]"
        )
    return numbered


# ── edit_file: multi-block search/replace + insert operations ─────────────────


def edit_file(
    root: Path,
    path: str,
    find: str = "",
    replace: str = "",
    edits: list[dict[str, Any]] | None = None,
    step_purpose: str = "",
) -> dict[str, Any]:
    """Apply search/replace or insert edits to an existing file.

    Supports two calling conventions:
      1. Legacy: edit_file(root, path, find, replace)  — single block
      2. Multi-block: edit_file(root, path, edits=[{old_text, new_text}, ...])
         Insert ops: {insert_after_line: N, new_text: ...}
                     {insert_before_text: "...", new_text: ...}
                     {append_to_end: true, new_text: ...}
    """
    target = _contained(root, path)
    if not target.is_file():
        raise ToolError(f"{path} does not exist. Use create_file for new files.")

    original_text, line_ending, has_bom = _read_file_raw(target)
    original_hash = hashlib.sha256(target.read_bytes()).hexdigest()
    updated = original_text

    # Normalise to single calling convention
    if edits is None:
        edits = [{"old_text": find, "new_text": replace}]

    for edit in edits:
        # Insert operations
        if edit.get("append_to_end"):
            new_text = str(edit.get("new_text", ""))
            updated = updated.rstrip("\n") + "\n" + new_text
            continue
        if "insert_after_line" in edit:
            lineno = int(edit["insert_after_line"])
            new_text = str(edit.get("new_text", ""))
            lines = updated.splitlines(keepends=True)
            lines.insert(lineno, new_text if new_text.endswith("\n") else new_text + "\n")
            updated = "".join(lines)
            continue
        if "insert_before_text" in edit:
            marker = str(edit["insert_before_text"])
            new_text = str(edit.get("new_text", ""))
            idx = _find_in_text(updated, marker)
            if idx == -1:
                raise ToolError(f"insert_before_text: marker not found in {path}: {marker[:80]!r}")
            updated = (
                updated[:idx]
                + new_text
                + ("\n" if not new_text.endswith("\n") else "")
                + updated[idx:]
            )
            continue
        if "merge_imports" in edit:
            updated = _merge_imports(updated, str(edit["merge_imports"]))
            continue

        # Search/replace block
        old_text = str(edit.get("old_text", ""))
        new_text = str(edit.get("new_text", ""))
        if not old_text:
            # Empty old_text with new_text = append
            updated = updated.rstrip("\n") + "\n" + new_text
            continue
        idx = _find_in_text(updated, old_text)
        if idx == -1:
            raise ToolError(
                f"The text to find was not found in {path}: {old_text[:120]!r}\n"
                f"Current file (numbered):\n{_numbered_lines(updated)}"
            )
        # Check for multiple matches (ambiguous)
        second = updated.find(old_text, idx + 1)
        if second != -1:
            raise ToolError(
                f"The text to find matches more than once in {path}. "
                "Make old_text longer to be unambiguous."
            )
        updated = updated[:idx] + new_text + updated[idx + len(old_text) :]

    # Conflict detection: re-read and check hash
    current_hash = hashlib.sha256(target.read_bytes()).hexdigest()
    if current_hash != original_hash:
        # File changed on disk — re-read and re-apply
        updated_text2, line_ending2, has_bom2 = _read_file_raw(target)
        updated2 = updated_text2
        for edit in edits or []:
            if edit.get("append_to_end"):
                updated2 = updated2.rstrip("\n") + "\n" + str(edit.get("new_text", ""))
            elif "insert_after_line" in edit:
                lineno = int(edit["insert_after_line"])
                new_text = str(edit.get("new_text", ""))
                lines2 = updated2.splitlines(keepends=True)
                lines2.insert(lineno, new_text if new_text.endswith("\n") else new_text + "\n")
                updated2 = "".join(lines2)
            elif "old_text" in edit:
                old_text = str(edit["old_text"])
                new_text = str(edit.get("new_text", ""))
                idx2 = _find_in_text(updated2, old_text)
                if idx2 != -1:
                    updated2 = updated2[:idx2] + new_text + updated2[idx2 + len(old_text) :]
        updated = updated2
        line_ending, has_bom = line_ending2, has_bom2
        original_text = updated_text2

    # Deletion guard
    warning = _check_deletion_guard(original_text, updated, step_purpose)
    entry = build_file_entry(root, path, updated, op="modified")
    if warning:
        entry["deletion_warning"] = warning

    _write_file_atomic(target, updated, line_ending, has_bom)
    return entry


def create_file(root: Path, path: str, content: str) -> dict[str, Any]:
    """Create a new file. Raises ToolError if the file already exists.
    Use edit_file for existing files."""
    target = _contained(root, path)
    if target.is_file():
        raise ToolError(f"{path} already exists. Use edit_file to modify existing files.")
    entry = build_file_entry(root, path, content, op="created")
    target.parent.mkdir(parents=True, exist_ok=True)
    # Detect desired line ending from content
    le = _detect_line_ending(content)
    _write_file_atomic(target, content, le, False)
    return entry


def delete_file(root: Path, path: str) -> dict[str, Any]:
    target = _contained(root, path)
    entry = build_file_entry(root, path, "", op="deleted")
    if target.exists():
        target.unlink()
    return entry


def run_command(
    root: Path,
    command: str,
    timeout: float | None = None,
    cwd: str | None = None,
) -> str:
    """Run a shell command. cwd is relative to root (default: root).
    Raises ToolError on exit != 0 or timeout.
    Rejects long-running server commands.
    """
    if _is_blocking_command(command):
        raise ToolError(
            f"Command '{command[:60]}' looks like a long-running server. "
            "Do not start servers as agent steps."
        )

    # Resolve working directory
    if cwd:
        work_dir = (root / cwd.lstrip("/\\").replace("\\", "/")).resolve()
        try:
            work_dir.relative_to(root.resolve())
        except ValueError:
            raise ToolError(f"cwd '{cwd}' is outside the project folder.") from None
    else:
        work_dir = root

    # FIX 2: Reject 'source' on Windows BEFORE translation (translation strips it to empty)
    if _IS_WINDOWS and re.match(r"^source\s+", command.strip()):
        raise ToolError(
            "'source' is not available on Windows. "
            "Use the venv python/pip directly (e.g. .venv\\Scripts\\pip.exe)."
        )

    # Translate Unix commands on Windows
    cmd = _translate_unix_cmd(command)

    # Substitute python/pip with venv-aware paths
    if _IS_WINDOWS:
        if re.match(r"^(python|python3|py\s+-3)\b", cmd):
            py = _resolve_python(root)
            cmd = re.sub(r"^(python|python3|py\s+-3)\b", py, cmd)
        if re.match(r"^(pip|pip3)\b", cmd):
            pip = _resolve_pip(root)
            cmd = re.sub(r"^(pip|pip3)\b", pip, cmd)

    effective_timeout = timeout
    if effective_timeout is None:
        effective_timeout = _INSTALL_TIMEOUT if _is_install_command(command) else _TIMEOUT

    started = time.perf_counter()
    try:
        if _IS_WINDOWS:
            result = subprocess.run(
                cmd,
                shell=True,  # noqa: S602
                cwd=str(work_dir),
                capture_output=True,
                text=True,
                timeout=effective_timeout,
                # Do NOT pass executable= with shell=True; Python already uses cmd.exe
            )
        else:
            result = subprocess.run(
                cmd,
                shell=True,  # noqa: S602
                cwd=str(work_dir),
                capture_output=True,
                text=True,
                timeout=effective_timeout,
            )
        elapsed = time.perf_counter() - started
        combined = result.stdout + result.stderr
        trimmed = trim_tool_output(combined, max_tokens=512)
        output = f"exit={result.returncode} ({elapsed:.1f}s)\n{trimmed}"
        if result.returncode != 0:
            raise ToolError(output)
        return output
    except subprocess.TimeoutExpired:
        raise ToolError(f"Command timed out after {effective_timeout}s.") from None


def run_tests(root: Path, path_filter: str = "", timeout: float = 60.0) -> str:
    """Run pytest or npm test and return trimmed output."""
    import shutil

    if (root / "package.json").exists() and shutil.which("pnpm"):
        cmd = f"pnpm test -- {path_filter}".strip()
    elif shutil.which("pytest"):
        cmd = f"pytest {path_filter} -x -q".strip()
    else:
        return "(no test runner found)"
    return run_command(root, cmd, timeout=timeout)


def repo_map(root: Path, max_chars: int = 6000) -> str:
    """Return a compact tree of files with top-level symbols."""
    lines: list[str] = []
    used = 0
    for p in sorted(root.rglob("*")):
        if used >= max_chars:
            break
        if not p.is_file():
            continue
        if any(
            part in {".git", "node_modules", "__pycache__", ".venv", "dist", "out"}
            for part in p.parts
        ):
            continue
        rel = p.relative_to(root).as_posix()
        line = rel + "\n"
        lines.append(line[: max_chars - used])
        used += len(lines[-1])
    return "".join(lines)


# ── Dispatch table ────────────────────────────────────────────────────────────

SAFE_COMMANDS: set[str] = {"pytest", "pnpm test", "npm test", "python -m pytest"}

DESTRUCTIVE_TOOLS = {"delete_file", "run_command", "run_tests"}
APPROVAL_REQUIRED_PATTERNS = (
    "rm ",
    "del ",
    "pip install",
    "npm install",
    "pnpm add",
    "curl ",
    "wget ",
)


# Per-project allow-always patterns stored in <root>/.harbor/allow_commands.json
def _load_allow_always(root: Path) -> list[str]:
    """Return list of command prefixes that are always approved for this project."""
    cfg = root / ".harbor" / "allow_commands.json"
    if not cfg.is_file():
        return []
    try:
        import json as _json

        data = _json.loads(cfg.read_text(encoding="utf-8"))
        return [str(p) for p in (data if isinstance(data, list) else data.get("allow", []))]
    except Exception:
        return []


def save_allow_always(root: Path, pattern: str) -> None:
    """Append a command pattern to the project allow-always list."""
    import json as _json

    cfg = root / ".harbor" / "allow_commands.json"
    cfg.parent.mkdir(parents=True, exist_ok=True)
    existing = _load_allow_always(root)
    if pattern not in existing:
        existing.append(pattern)
    cfg.write_text(_json.dumps(existing, indent=2), encoding="utf-8")


def needs_approval(tool_name: str, args: dict[str, Any], root: Path | None = None) -> bool:
    if tool_name == "delete_file":
        return True
    if tool_name in {"run_command", "run_tests"}:
        cmd = str(args.get("command", "") or args.get("path_filter", ""))
        if not any(p in cmd for p in APPROVAL_REQUIRED_PATTERNS):
            return False
        # Check project allow-always list
        if root is not None:
            for pattern in _load_allow_always(root):
                if cmd.startswith(pattern) or pattern in cmd:
                    return False
        return True
    return False


def dispatch(
    tool_name: str,
    args: dict[str, Any],
    root: Path,
) -> str:
    if tool_name == "read_file":
        return read_file(root, normalize_path(root, str(args["path"])))
    if tool_name == "search_files":
        return search_files(root, str(args["pattern"]))
    if tool_name == "edit_file":
        path = normalize_path(root, str(args["path"]))
        edits = args.get("edits")  # multi-block edits list
        step_purpose = str(args.get("step_purpose", ""))
        if edits is not None:
            entry = edit_file(root, path, edits=list(edits), step_purpose=step_purpose)
        else:
            entry = edit_file(
                root,
                path,
                str(args.get("find", "")),
                str(args.get("replace", "")),
                step_purpose=step_purpose,
            )
        warn = entry.get("deletion_warning", "")
        suffix = f" ⚠ {warn}" if warn else ""
        return f"edited {path} +{entry['added']} -{entry['removed']}{suffix}"
    if tool_name == "create_file":
        path = normalize_path(root, str(args["path"]))
        # FIX 7: if file exists, redirect to edit_file automatically
        target = (root / path).resolve()
        if target.is_file():
            content = str(args.get("content", ""))
            # Use append_to_end to add new content without wiping existing
            entry = edit_file(
                root,
                path,
                edits=[{"append_to_end": True, "new_text": content}],
                step_purpose="extend existing file",
            )
            warn = entry.get("deletion_warning", "")
            suffix = f" ⚠ {warn}" if warn else ""
            return f"extended {path} (file existed) +{entry['added']} -{entry['removed']}{suffix}"
        entry = create_file(root, path, str(args.get("content", "")))
        return f"created {path} +{entry['added']}"
    if tool_name == "delete_file":
        path = normalize_path(root, str(args["path"]))
        delete_file(root, path)
        return f"deleted {path}"
    if tool_name == "run_command":
        cwd = str(args["cwd"]) if args.get("cwd") else None
        return run_command(root, str(args["command"]), cwd=cwd)
    if tool_name == "run_tests":
        return run_tests(root, str(args.get("path_filter", "")))
    if tool_name == "repo_map":
        return repo_map(root)
    raise ToolError(f"Unknown tool: {tool_name}")
