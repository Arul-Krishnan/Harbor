"""License policy for the model and scanner catalogs.

The default model policy admits only OSI permissive licenses (Apache-2.0, MIT,
BSD, and the other permissive SPDX ids listed here). Revenue caps, acceptable-use
community licenses, research licenses, and OpenRAIL fail it.
"""

from harbor_backend.catalog.schema import CatalogModel, LicenseRecord, ScannerRecord

OSI_PERMISSIVE = frozenset(
    {
        "Apache-2.0",
        "MIT",
        "MIT-0",
        "BSD-2-Clause",
        "BSD-3-Clause",
        "ISC",
        "0BSD",
        "Unlicense",
        "Zlib",
        "PostgreSQL",
    }
)

OSI_COPYLEFT = frozenset(
    {
        "LGPL-2.1-only",
        "LGPL-2.1-or-later",
        "LGPL-3.0-only",
        "LGPL-3.0-or-later",
        "GPL-2.0-only",
        "GPL-2.0-or-later",
        "GPL-3.0-only",
        "GPL-3.0-or-later",
        "AGPL-3.0-only",
        "AGPL-3.0-or-later",
        "MPL-2.0",
        "EPL-2.0",
    }
)

MODEL_POLICIES = frozenset({"osi-permissive", "allow-all"})
SCANNER_POLICIES = frozenset({"osi-including-copyleft", "allow-all"})


def model_block_reason(record: LicenseRecord, policy: str) -> str | None:
    if policy == "allow-all":
        return None
    if policy != "osi-permissive":
        return "unknown-policy"
    if not record.osi or record.classification != "osi-permissive":
        return "not-osi-permissive"
    if record.spdx not in OSI_PERMISSIVE:
        return "spdx-not-permitted"
    if record.commercial_use != "allowed":
        return "commercial-use-restricted"
    if record.verified_from.scheme not in {"http", "https"}:
        return "license-source-missing"
    return None


def scanner_block_reason(record: LicenseRecord, policy: str) -> str | None:
    if policy == "allow-all":
        return None
    if policy != "osi-including-copyleft":
        return "unknown-policy"
    if not record.osi or record.classification not in {"osi-permissive", "osi-copyleft"}:
        return "not-osi"
    allowed = OSI_PERMISSIVE | OSI_COPYLEFT
    if record.spdx not in allowed:
        return "spdx-not-permitted"
    if record.commercial_use != "allowed":
        return "commercial-use-restricted"
    return None


def split_models(
    models: list[CatalogModel], policy: str
) -> tuple[list[CatalogModel], list[dict[str, str]]]:
    visible: list[CatalogModel] = []
    blocked: list[dict[str, str]] = []
    for model in models:
        reason = model_block_reason(model.license, policy)
        if reason is None:
            visible.append(model)
        else:
            blocked.append({"id": model.id, "reason": reason})
    return visible, blocked


def split_scanners(
    scanners: list[ScannerRecord], policy: str
) -> tuple[list[ScannerRecord], list[ScannerRecord], list[dict[str, str]]]:
    defaults: list[ScannerRecord] = []
    optional: list[ScannerRecord] = []
    flagged: list[dict[str, str]] = []
    for scanner in scanners:
        reason = scanner_block_reason(scanner.license, policy)
        if reason is not None:
            flagged.append({"id": scanner.id, "reason": reason})
            continue
        if scanner.default_enabled:
            defaults.append(scanner)
        else:
            optional.append(scanner)
    return defaults, optional, flagged
