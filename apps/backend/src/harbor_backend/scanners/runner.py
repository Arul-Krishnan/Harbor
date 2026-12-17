"""Run catalog scanners as separate processes. Models do not create these rows."""

# Tool JSON has no stubs.
# pyright: reportUnknownMemberType=false, reportUnknownVariableType=false, reportUnknownArgumentType=false, reportOptionalMemberAccess=false

import json
import os
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as ElementTree
from pathlib import Path
from typing import Any

from harbor_backend.catalog.loader import load_scanner_catalog

_BINARIES = {
    "opengrep": "opengrep",
    "trivy": "trivy",
    "gitleaks": "gitleaks",
    "eslint": "eslint",
    "spotbugs": "spotbugs",
    "dependency-check": "dependency-check",
    "semgrep-ce": "semgrep",
    "codeql": "codeql",
    "sonarqube-community": "sonar-scanner",
}
_OPTIONAL = {"semgrep-ce", "codeql", "sonarqube-community"}
_NVD_DATAFEED = (
    "https://dependency-check.github.io/DependencyCheck_Builder/nvd_cache/nvdcve-{0}.json.gz"
)


def scanner_catalog() -> list[dict[str, Any]]:
    rows = []
    for item in load_scanner_catalog().scanners:
        rows.append(
            {
                "id": item.id,
                "displayName": item.display_name,
                "defaultEnabled": item.default_enabled,
                "licenseNotes": item.license.notes,
                "requiresAcknowledgement": item.id in _OPTIONAL,
            }
        )
    return rows


def run_scanners(
    root: Path,
    scanner_dir: str,
    requested: list[str] | None,
    acknowledged: set[str],
) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for spec in scanner_catalog():
        if requested is not None and spec["id"] not in requested:
            continue
        if spec["requiresAcknowledgement"] and spec["id"] not in acknowledged:
            rows.append(_status(spec, "", "needs-acknowledgement", spec["licenseNotes"]))
            continue
        binary = _binary(str(spec["id"]), scanner_dir)
        if binary is None:
            rows.append(_status(spec, "", "skipped", "The scanner executable is not installed."))
            continue
        version = _version(binary)
        try:
            found = _execute(str(spec["id"]), binary, root)
        except (OSError, subprocess.TimeoutExpired, json.JSONDecodeError) as exc:
            rows.append(_status(spec, version, "failed", str(exc)[:200]))
            continue
        if not found:
            rows.append(_status(spec, version, "completed", "No findings."))
            continue
        for item in found:
            item["scanner"] = spec["displayName"]
            item["version"] = version
            item["status"] = "completed"
            rows.append(item)
    return rows


def _binary(scanner_id: str, scanner_dir: str) -> str | None:
    name = _BINARIES.get(scanner_id, scanner_id)
    if scanner_dir:
        candidate = Path(scanner_dir) / name
        if candidate.is_file() and os.access(candidate, os.X_OK):
            return str(candidate)
    return shutil.which(name)


def _version(binary: str) -> str:
    for args in (["version"], ["--version"]):
        try:
            result = subprocess.run(
                [binary, *args],
                capture_output=True,
                text=True,
                timeout=15,
                check=False,
            )
        except (OSError, subprocess.TimeoutExpired):
            continue
        text = (result.stdout or result.stderr).strip().splitlines()
        if text:
            return text[0][:80]
    return ""


def _execute(scanner_id: str, binary: str, root: Path) -> list[dict[str, Any]]:
    if scanner_id == "gitleaks":
        return _gitleaks(binary, root)
    if scanner_id == "opengrep":
        return _opengrep(binary, root)
    if scanner_id == "trivy":
        return _trivy(binary, root)
    if scanner_id == "spotbugs":
        return _spotbugs(binary, root)
    if scanner_id == "eslint":
        return _eslint(binary, root)
    if scanner_id == "dependency-check":
        return _dependency_check(binary, root)
    result = _spawn([binary, "--version"], root)
    del result
    return []


def _gitleaks(binary: str, root: Path) -> list[dict[str, Any]]:
    descriptor, name = tempfile.mkstemp(suffix=".json")
    os.close(descriptor)
    report = Path(name)
    try:
        _spawn(
            [
                binary,
                "detect",
                "--no-git",
                "--source",
                str(root),
                "--redact",
                "--report-format",
                "json",
                "--report-path",
                str(report),
                "--exit-code",
                "0",
            ],
            root,
        )
        if not report.is_file():
            return []
        parsed = json.loads(report.read_text(encoding="utf-8") or "[]")
    finally:
        report.unlink(missing_ok=True)
    if not isinstance(parsed, list):
        return []
    rows = []
    for item in parsed:
        if not isinstance(item, dict):
            continue
        rows.append(
            {
                "ruleId": str(item.get("RuleID") or ""),
                "file": _relative(root, str(item.get("File") or "")),
                "line": int(item.get("StartLine") or 0),
                "severity": "High",
                "evidence": "redacted secret match",
            }
        )
    return rows


def _opengrep(binary: str, root: Path) -> list[dict[str, Any]]:
    rules = Path(__file__).with_name("harbor.yml")
    result = _spawn(
        [binary, "scan", "--config", str(rules), "--json", "--no-git-ignore", str(root)],
        root,
    )
    parsed = json.loads(result.stdout or "{}")
    results = parsed.get("results") if isinstance(parsed, dict) else None
    if not isinstance(results, list):
        return []
    rows = []
    for item in results:
        if not isinstance(item, dict):
            continue
        extra = item.get("extra") if isinstance(item.get("extra"), dict) else {}
        start = item.get("start") if isinstance(item.get("start"), dict) else {}
        rows.append(
            {
                "ruleId": str(item.get("check_id") or ""),
                "file": _relative(root, str(item.get("path") or "")),
                "line": int(start.get("line") or 0),
                "severity": str(extra.get("severity") or "Medium"),
                "evidence": str(extra.get("message") or "")[:200],
            }
        )
    return rows


def _trivy(binary: str, root: Path) -> list[dict[str, Any]]:
    args = [binary, "fs", "--scanners", "vuln", "--format", "json", "--quiet", str(root)]
    result = _spawn(args, root)
    parsed = json.loads(result.stdout or "{}")
    blocks = parsed.get("Results") if isinstance(parsed, dict) else None
    if not isinstance(blocks, list):
        return []
    rows = []
    for block in blocks:
        if not isinstance(block, dict):
            continue
        target = str(block.get("Target") or "")
        vulns = block.get("Vulnerabilities")
        if not isinstance(vulns, list):
            continue
        for vuln in vulns:
            if not isinstance(vuln, dict):
                continue
            rows.append(
                {
                    "ruleId": str(vuln.get("VulnerabilityID") or ""),
                    "file": _relative(root, target),
                    "line": 0,
                    "severity": str(vuln.get("Severity") or "Unknown"),
                    "evidence": str(vuln.get("Title") or vuln.get("PkgName") or "")[:200],
                }
            )
    return rows


def _spotbugs(binary: str, root: Path) -> list[dict[str, Any]]:
    descriptor, name = tempfile.mkstemp(suffix=".xml")
    os.close(descriptor)
    report = Path(name)
    try:
        _spawn(
            [
                binary,
                "-textui",
                "-xml:withMessages",
                "-nested:false",
                "-output",
                str(report),
                str(root),
            ],
            root,
            timeout=120,
        )
        if not report.is_file() or report.stat().st_size == 0:
            return []
        try:
            tree = ElementTree.parse(report)
        except ElementTree.ParseError:
            return []
    finally:
        report.unlink(missing_ok=True)
    rows = []
    for bug in tree.getroot().iter("BugInstance"):
        line = 0
        source = ""
        source_line = bug.find("SourceLine")
        if source_line is not None:
            line = int(source_line.attrib.get("start") or 0)
            source = str(source_line.attrib.get("sourcepath") or "")
        message = bug.findtext("ShortMessage") or bug.attrib.get("type") or ""
        rows.append(
            {
                "ruleId": str(bug.attrib.get("type") or ""),
                "file": source,
                "line": line,
                "severity": "Medium",
                "evidence": message[:200],
            }
        )
    return rows


def _eslint(binary: str, root: Path) -> list[dict[str, Any]]:
    result = _spawn(
        [binary, "-f", "json", "--no-error-on-unmatched-pattern", "."],
        root,
        timeout=120,
    )
    parsed = json.loads(result.stdout or "[]")
    if not isinstance(parsed, list):
        return []
    rows = []
    for file_row in parsed:
        if not isinstance(file_row, dict):
            continue
        messages = file_row.get("messages")
        if not isinstance(messages, list):
            continue
        for message in messages:
            if not isinstance(message, dict) or not message.get("ruleId"):
                continue
            rows.append(
                {
                    "ruleId": str(message.get("ruleId") or ""),
                    "file": _relative(root, str(file_row.get("filePath") or "")),
                    "line": int(message.get("line") or 0),
                    "severity": "High" if message.get("severity") == 2 else "Low",
                    "evidence": str(message.get("message") or "")[:200],
                }
            )
    return rows


def _dependency_check(binary: str, root: Path) -> list[dict[str, Any]]:
    out = Path(tempfile.mkdtemp(prefix="harbor-dc-"))
    configured = os.environ.get("HARBOR_DC_DATA")
    data_dir = Path(configured or Path.home() / ".harbor" / "dependency-check-data")
    data_dir.mkdir(parents=True, exist_ok=True)
    args = [
        binary,
        "--scan",
        str(root),
        "--format",
        "JSON",
        "--out",
        str(out),
        "--data",
        str(data_dir),
        "--disableOssIndex",
        "--disableAssembly",
    ]
    if any(data_dir.glob("*.mv.db")):
        args.append("--noupdate")
    else:
        args.extend(["--nvdDatafeed", _NVD_DATAFEED])
    parsed: dict[str, Any] = {}
    try:
        _spawn(args, root, timeout=1800)
        report = out / "dependency-check-report.json"
        if not report.is_file():
            return []
        loaded = json.loads(report.read_text(encoding="utf-8"))
        if isinstance(loaded, dict):
            parsed = loaded
    finally:
        shutil.rmtree(out, ignore_errors=True)
    dependencies = parsed.get("dependencies")
    if not isinstance(dependencies, list):
        return []
    rows = []
    for item in dependencies:
        if not isinstance(item, dict):
            continue
        file_name = str(item.get("fileName") or item.get("filePath") or "")
        vulns = item.get("vulnerabilities")
        if not isinstance(vulns, list):
            continue
        for vuln in vulns:
            if not isinstance(vuln, dict):
                continue
            rows.append(
                {
                    "ruleId": str(vuln.get("name") or ""),
                    "file": _relative(root, file_name),
                    "line": 0,
                    "severity": str(vuln.get("severity") or "Unknown"),
                    "evidence": str(vuln.get("description") or vuln.get("name") or "")[:200],
                }
            )
    return rows


def _spawn(args: list[str], root: Path, timeout: int = 90) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        args,
        cwd=str(root),
        capture_output=True,
        text=True,
        timeout=timeout,
        check=False,
    )


def _relative(root: Path, raw: str) -> str:
    path = Path(raw)
    try:
        return path.resolve().relative_to(root.resolve()).as_posix()
    except (OSError, ValueError):
        return path.name or raw


def _status(spec: dict[str, Any], version: str, status: str, message: str) -> dict[str, Any]:
    return {
        "scanner": spec["displayName"],
        "version": version,
        "ruleId": "",
        "file": "",
        "line": 0,
        "severity": "",
        "evidence": message,
        "status": status,
    }
