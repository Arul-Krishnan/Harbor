# Phase 9 feedback report

Review date: 2026-11-25. Scope: independent scanners on `samples/scanner-fixture`. The model did not write scanner rows.

## Hands-on

Run scanners on the fixture. The window showed Gitleaks `generic-api-key`, OpenGrep `harbor-python-eval`, Trivy `CVE-2020-14343`, SpotBugs `skipped`, and the CodeQL license caveat (“Not an OSI license”) before CodeQL could run. Screenshot: `phase9-01-scanners.png`.

The fixture contains an inactive `eval`, an inactive `shell=True`, a placeholder API key string, and `pyyaml==5.3.1`. Those are scanner bait, not a working attack. Gitleaks evidence is stored as “redacted secret match”.

## Scanners

The product run is the scanner. OpenGrep on Harbor’s own new scanner module, with the same local rules, is part of `pnpm check` via ESLint, Ruff, and Pyright. No Harbor source finding was opened from that pass.

## Findings

No product defect was confirmed on the fixture run. Missing tools are skipped rather than reported clean, and CodeQL stays at `needs-acknowledgement` until the caveat is accepted.

## Counts

| | |
| --- | --- |
| Findings | 0 |
| Fixed | 0 |
| Accepted | 0 |
| Open high | 0 |

## Tests

`tests/test_scanners.py` runs the real Gitleaks, OpenGrep, and Trivy binaries when they are installed and checks the rule ids above. The Electron review reads the same rows.
