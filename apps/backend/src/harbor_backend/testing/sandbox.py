"""Allowlisted test commands. The model does not choose the argv."""

import os
import subprocess
import sys
import tempfile
import time
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any

_TOOLS = ("pytest", "junit", "mockito", "jest", "testing-library", "playwright")


def run_tests(root: Path, tool: str) -> dict[str, Any]:
    if tool not in _TOOLS:
        raise ValueError("That test tool is not allowlisted.")
    started = time.perf_counter()
    if tool == "pytest":
        return _pytest(root, started)
    binary = _which(tool)
    duration = int((time.perf_counter() - started) * 1000)
    if binary is None:
        return _skipped(tool, duration)
    return _skipped(tool, duration)


def _pytest(root: Path, started: float) -> dict[str, Any]:
    descriptor, name = tempfile.mkstemp(suffix=".xml")
    os.close(descriptor)
    report = Path(name)
    try:
        result = subprocess.run(
            [sys.executable, "-m", "pytest", str(root), "--junitxml", str(report), "-q"],
            cwd=str(root),
            capture_output=True,
            text=True,
            timeout=60,
            check=False,
            **({"preexec_fn": _cpu_limit} if sys.platform != "win32" else {}),
        )
        passed, failed, failures = _junit(report)
    finally:
        report.unlink(missing_ok=True)
    duration = int((time.perf_counter() - started) * 1000)
    status = "failed" if result.returncode else "passed"
    return {
        "tool": "pytest",
        "status": status,
        "passed": passed,
        "failed": failed,
        "durationMs": duration,
        "failures": failures,
    }


def _junit(path: Path) -> tuple[int, int, list[dict[str, str]]]:
    if not path.is_file():
        return 0, 0, []
    tree = ET.parse(path)
    failures: list[dict[str, str]] = []
    passed = 0
    failed = 0
    for case in tree.iter("testcase"):
        name = str(case.get("name") or "")
        broken = case.find("failure")
        if broken is not None:
            failed += 1
            failures.append({"name": name, "message": (broken.get("message") or "")[:200]})
        elif case.find("error") is not None:
            failed += 1
            failures.append({"name": name, "message": "error"})
        else:
            passed += 1
    return passed, failed, failures


def _cpu_limit() -> None:  # pragma: no cover — Linux only
    import resource

    resource.setrlimit(resource.RLIMIT_CPU, (20, 20))


def _skipped(tool: str, duration: int) -> dict[str, Any]:
    return {
        "tool": tool,
        "status": "skipped",
        "passed": 0,
        "failed": 0,
        "durationMs": duration,
        "failures": [],
    }


def _which(tool: str) -> str | None:
    import shutil

    names = {
        "junit": "mvn",
        "mockito": "mvn",
        "jest": "jest",
        "testing-library": "jest",
        "playwright": "playwright",
    }
    return shutil.which(names.get(tool, tool))
