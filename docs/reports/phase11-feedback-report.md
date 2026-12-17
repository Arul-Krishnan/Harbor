# Phase 11 feedback report

Review date: 2026-11-25.

## Hands-on

Export HTML report on the failing-check sample showed `html report`. Screenshot: `phase11-01-report.png`.

The lead keeps the higher severity when two rows share a file and description, drops a row with no evidence, and marks what remains `waiting-for-user`. A `returned` row is the unsupported claim. HTML, JSON, and PDF contain only the rows passed in from storage. Choosing approver `backend` is rejected.

## Findings

No further defect was confirmed. The first dedupe kept both severities; the regression test requires a single High row, and the keeper now replaces the lower one.

## Counts

| | |
| --- | --- |
| Findings | 1 |
| Fixed | 1 |
| Open high | 0 |

### P11-1 — Medium — fixed

- File: `apps/backend/src/harbor_backend/reports/export.py`
- Line: 32
- Evidence: two rows for the same file and description were both kept.
- Recommendation: replace the lower severity.
- Status: fixed. `test_lead_dedupes_and_reports_only_stored_rows` expects one High row.
