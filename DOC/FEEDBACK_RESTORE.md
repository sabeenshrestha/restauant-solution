# FB-04 isolated backup restore and erasure drill

Use this runbook before connecting any restored database to the app, worker, email provider or staff. It is a technical check, not privacy or release sign-off. Leave live feedback disabled. Use synthetic records for the Preview drill; do not restore real guest data into Preview.

## Prerequisites and owner checks

1. The release/privacy owners identify the source snapshot, erasure ledger and isolated restore target. The ledger must be on a separate replica set outside the application's backup and rollback boundary, with a separately administered recovery policy. Different database names, or different replica-set names alone, are not evidence of independent backups. Record the verified operating boundary and ownership without recording connection strings or guest data.
2. Freeze closures/erasure writes on the authoritative source for the recovery window. Using read-only access to the authoritative ledger (not a copy from the application backup), record the expected count of `restaurant_feedback_erasure.caseErasures` at majority read concern and the replica-set name. A drill needs at least one durable marker and a backup containing a matching case. If the ledger is unreachable, not independent, empty or cannot be reconciled, stop. Do not set `FEEDBACK_ERASURE_LEDGER_VERIFIED` merely because the tool completed.
3. Restore to a dedicated offline host and fresh data directory. Run a **standalone** MongoDB bound only to an owner-only Unix socket inside an owner-only directory, e.g. a private `0700` directory on an isolated host. Do not bind TCP, start the app or re-enable jobs or email. The restored application data must be in a new database named `feedback_restore_<identifier>`. The operator's restore connection needs the administrative option/topology readback and access to its dedicated `feedbackCases`; the ledger connection needs read only. Never pass a live app URI as a target.

## Offline replay

Provide these settings in the isolated process, using the owner's approved secret delivery mechanism for the ledger connection; do not put credentials in command history, source, logs or screenshots:

| Setting | Meaning |
|---|---|
| `FEEDBACK_RESTORE_SOCKET` | Absolute path of the dedicated private MongoDB Unix socket (ends in `.sock`). |
| `FEEDBACK_RESTORE_DB` | Exact fresh database name, beginning `feedback_restore_`. |
| `FEEDBACK_RESTORE_LEDGER_URI` | Independently verified authoritative ledger connection, read-only. |
| `FEEDBACK_RESTORE_LEDGER_SET` | Expected verified replica-set name, independently recorded. |
| `FEEDBACK_RESTORE_EXPECTED_MARKERS` | Frozen authoritative ledger marker count, greater than zero. |

1. Run `node scripts/feedback-restore-replay.mjs`. Review the aggregate counts against the snapshot and marker inventory. Dry-run never alters case data. Markers for cases not present in this snapshot are allowed; **at least one** marker must match. A closing case without a marker requires owner reconciliation before proceeding.
2. Run `node scripts/feedback-restore-replay.mjs --apply` only in isolation. The script checks target binding/ownership and ledger topology/inventory, reads the ledger with a snapshot, and marks stale matched cases resolved with a fixed safe summary. It unsets the whole private and pending-closure subdocuments. A clean resolved case keeps its already reviewed summary. Replay changes are journalled; rerun safely after an interruption. The script checks the stored result for all markers and refuses to verify if any resolved case still stores private fields. It never changes the ledger, sends emails, opens access or prints case identifiers.
3. Run again: expect zero updates, a complete stable inventory, and no stale marked cases. If the applied count differs from expectations, application writes might be racing the restore. Keep the environment offline; correct the setup and repeat. The tool always reports `releaseReady: false`: it cannot prove sufficient retention, unmodified backups, external isolation, or owner approval.
4. After sanitisation, keep the validation deployment isolated and disable external sends. Confirm a Manager sees only the reviewed or fallback summary and safe closure metadata; a Runner, Cook, outsider and signed-out guest see no private case data. Verify contact, identifying free text, table/order links and pending closure content are absent from restored storage, case/detail/list payloads, notification jobs, audit and outputs. Check an unrelated open test case remains open. Recheck authoritative marker completeness immediately before any controlled cutover. Stop for any mismatch or unexpected exposure; obtain independent privacy/release approval before re-enabling live feedback.

## Reproducible synthetic drill

From a fresh repository checkout with the pinned Node/npm packages installed, run:

```sh
node scripts/feedback-restore-drill.mjs /absolute/path/to/mongod
```

Use a trusted local MongoDB 8 binary on Unix. This starts disposable app and ledger replica sets and a private standalone restore server with independent temporary data directories. It records pre-closure and post-marker interruption logical BSON snapshots, restores each copy in isolation, runs the real replay command in check/apply/reapply modes, and checks the transaction-backed staff case read, submission replay, fake notification and audit records. It supplies its own test values and never calls Resend or reads project settings. The temporary snapshots contain synthetic data only and are removed with the processes at the end. This validates the logic on local independent databases; it does not certify the hosted backup boundary or an Atlas snapshot restore.
