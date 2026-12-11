# Restaurant Solution agent guidance

## Working rules

- Avoid reading or searching generated folders (`node_modules`, `.next`, `build`, `dist`, `coverage`), TypeScript build-info files, and dependency lockfiles.
- For API endpoints and schemas, start with `DOC/API_REFERENCE.md` and `DOC/DATA_MODEL.md`. Read `DOC/openapi.yaml` only when explicitly asked to edit or validate the OpenAPI specification.
- Never read, print, search, or modify `.env`, `.env.*`, or credential files. The only exception is reading `.env.example` for variable names. Do not copy values or modify the example without an explicit request.

## Code Review Rules

- Record the exact PR head SHA after each review. On follow-up, if the last reviewed SHA for this PR is a verified ancestor of the current head, review the diff between those SHAs. Otherwise, review the full PR diff from its merge base and say why. Read surrounding code and tests only when needed.
- Check the **Project checks** result for the current PR revision. If it passed, do not repeat routine install, lint, typecheck, full tests, build, or smoke tests. If it failed, inspect the failing step and rerun only what is needed. Report pending or unavailable checks as such.
- Map changes to affected flows. Run targeted QA with test accounts and test data in a test environment only. When shared sign-in, sessions, permissions, or API contracts change, check affected roles, adjacent flows, and access-denied behavior. Passing CI is not evidence of live QA.
- If dependencies change, use the manifest and dependency or CI reports without opening lockfiles. Report any verification gaps.
- Report new findings with file references, CI status, QA passed/failed/not run, and the reviewed head SHA. Keep reviews read-only unless explicitly asked to edit or merge.
