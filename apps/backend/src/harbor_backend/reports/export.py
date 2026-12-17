"""Lead consolidation and report files built only from stored rows."""

from typing import Any

_ORDER = ["Informational", "Low", "Medium", "High", "Critical"]
_DEV = {
    "project-manager",
    "architect",
    "senior",
    "backend",
    "frontend",
    "database",
    "bug-fix",
    "unit-test",
    "documentation",
}


def consolidate(findings: list[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    accepted: list[dict[str, Any]] = []
    returned: list[dict[str, Any]] = []
    best: dict[tuple[str, str], int] = {}
    for finding in findings:
        evidence = str(finding.get("evidence") or "").strip()
        if not evidence and not finding.get("hypothesis"):
            returned.append({**finding, "status": "returned", "reason": "unsupported"})
            continue
        key = (str(finding.get("file") or ""), str(finding.get("description") or ""))
        severity = str(finding.get("severity") or "")
        rank = _ORDER.index(severity) if severity in _ORDER else 1
        if key in best and best[key] >= rank:
            continue
        accepted = [item for item in accepted if _key(item) != key]
        best[key] = rank
        accepted.append({**finding, "status": "waiting-for-user", "severity": _ORDER[rank]})
    return {"accepted": accepted, "returned": returned}


def _key(finding: dict[str, Any]) -> tuple[str, str]:
    return (str(finding.get("file") or ""), str(finding.get("description") or ""))


def producer_cannot_approve(approver: str) -> bool:
    return approver in _DEV


def render(kind: str, findings: list[dict[str, Any]], scanner_rows: list[dict[str, Any]]) -> bytes:
    if kind == "json":
        import json

        return json.dumps({"findings": findings, "scannerResults": scanner_rows}, indent=2).encode()
    if kind == "html":
        rows = "".join(
            f"<tr><td>{_esc(item.get('severity'))}</td><td>{_esc(item.get('file'))}</td>"
            f"<td>{_esc(item.get('evidence'))}</td></tr>"
            for item in findings
        )
        scans = "".join(_scan_item(item) for item in scanner_rows)
        page = f"<h1>Harbor report</h1><table>{rows}</table><ul>{scans}</ul>"
        page = f"<html><body>{page}</body></html>"
        return page.encode()
    if kind == "pdf":
        return _pdf(_summary(findings, scanner_rows))
    raise ValueError("Report format must be pdf, html, or json.")


def _scan_item(item: dict[str, Any]) -> str:
    scanner = _esc(item.get("scanner"))
    rule = _esc(item.get("ruleId"))
    status = _esc(item.get("status"))
    return f"<li>{scanner} {rule} {status}</li>"


def _summary(findings: list[dict[str, Any]], scanner_rows: list[dict[str, Any]]) -> str:
    parts = [f"findings {len(findings)}", f"scanner rows {len(scanner_rows)}"]
    for item in findings:
        parts.append(f"{item.get('severity')} {item.get('file')} {item.get('evidence')}")
    for item in scanner_rows:
        parts.append(f"{item.get('scanner')} {item.get('ruleId')} {item.get('status')}")
    return " | ".join(parts)[:500]


def _pdf(text: str) -> bytes:
    escaped = text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
    stream = f"BT /F1 11 Tf 48 740 Td ({escaped}) Tj ET".encode("latin-1", errors="replace")
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
        b"/Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    body = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for index, obj in enumerate(objects, start=1):
        offsets.append(len(body))
        body.extend(f"{index} 0 obj\n".encode())
        body.extend(obj)
        body.extend(b"\nendobj\n")
    xref = len(body)
    body.extend(f"xref\n0 {len(objects) + 1}\n".encode())
    body.extend(b"0000000000 65535 f \n")
    for offset in offsets[1:]:
        body.extend(f"{offset:010d} 00000 n \n".encode())
    trailer = f"trailer << /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF"
    body.extend(trailer.encode())
    return bytes(body)


def _esc(value: object) -> str:
    text = str(value or "")
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
