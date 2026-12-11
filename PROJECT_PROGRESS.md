# Phase 1 project progress

Updated 11 December 2026. The planning baseline is main at eb66486. That revision contains the five planning documents under DOC. Feature statuses mirror [the Phase 1 PRD](DOC/PRD.md). This tracker records the QA evidence and remaining acceptance work for each active feature.

| PRD task | Status | Built and verified | Remaining |
| --- | --- | --- | --- |
| VEN-02 · Individual staff access | In progress | Hosted staff sign-in, server session, venue selection, role-based workspace entry, denied access and account switching. Automated tests cover the OIDC exchange and membership checks. | Verify assigned roles and membership changes live, then implement invitations, membership management and enforcement in the future refund and feedback endpoints. |

## Staff entry verification

Merged into `develop` at `e8b4f83`. CI passed the clean install, lint, TypeScript, all nine automated tests, production build and production home-page smoke test. Regression tests cover revisiting a completed sign-in and an older tab returning before the newer one. The sign-in tests used a simulated provider and database. Live QA on 11 December 2026 at `404bfc6` passed Auth0 sign-in, the callback and session persistence on reload. The venue page showed “No active venue access”. An active cook membership subsequently routed the same live session to Kitchen for the assigned test venue. All ten current automated tests passed. [PR #1](https://github.com/sabeenshrestha/restauant-solution/pull/1) · [Passing QA run](https://github.com/sabeenshrestha/restauant-solution/actions/runs/48676555321)

## Engineering baseline

The Next.js and TypeScript scaffold runs without service credentials. The pinned Node.js and npm versions, install steps and check commands are in README.md. The clean lockfile install, lint, type check, five staff-access tests and production build passed locally. GitHub Actions also starts the production server and checks the home page. See the Project checks run for the committed revision.

The scaffold is infrastructure. Completed Phase 1 PRD features remain **0 of 35**. Start the next feature branch from the latest `develop`.

## Resume here

1. Verify runner, multi-venue manager, deactivated membership and switch-account journeys.
2. Implement venue membership invitations, role changes and deactivation against the documented API and data model. Record verification evidence before closing VEN-02.
