# SpotBugs, Dependency-Check, and ESLint

Review date: 2026-11-26.

## What was exercised

The scanner manager runs the three tools when their executables are on `HARBOR_SCANNER_DIR` or `PATH`.

| Tool | Version checked | License file read |
| --- | --- | --- |
| SpotBugs | 4.10.5 | `LICENSE.txt` is LGPL-2.1 |
| OWASP Dependency-Check | 13.0.0 | `LICENSE.txt` is Apache-2.0 |
| ESLint | 9.39.5 | `node_modules/eslint/LICENSE` is the MIT License |

SpotBugs on the compiled `UnsafeNote` class reported `NP_ALWAYS_NULL`. Screenshot: `scanners-01-spotbugs.png`. ESLint on `samples/scanner-fixture/lint.js` reported `no-eval` (“eval can be harmful.”). The phase 9 window shows that finding.

Dependency-Check 13 refuses the NVD REST API without a key (`Invalid API Key, length of 0`). Harbor fills `~/.harbor/dependency-check-data` from the project’s JSON mirror `https://dependency-check.github.io/DependencyCheck_Builder/nvd_cache/nvdcve-{0}.json.gz`, then later scans pass `--noupdate`. The cache on this machine is `odc.mv.db` (252 MB). Scanning `samples/spring-notes/lib/spring-core-5.2.0.RELEASE.jar` reported `CVE-2022-22965` (CRITICAL) and 30 other CVEs. Screenshot: `scanners-02-dependency-check.png`.

## Findings

A pom.xml alone produced no dependencies. The CLI fingerprints the jar, so the sample now includes the upstream 5.2.0 jar. The test copies that jar and expects `CVE-2022-22965`.

## Counts

| | |
| --- | --- |
| Open high | 0 |
