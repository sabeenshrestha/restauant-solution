# Phase 1 project progress

Updated 11 December 2026. The planning baseline is main at eb66486. That revision contains the five planning documents under DOC. This file tracks implementation evidence independently of the PRD planning statuses.

| PRD task | Status | Built and verified | Remaining |
| --- | --- | --- | --- |
| VEN-02 · Individual staff access | In progress | Hosted staff sign-in, server session, venue selection, role-based workspace entry, denied access and account switching. Automated tests cover the OIDC exchange and membership checks. | Verify with a real provider and MongoDB, then implement invitations, membership management and enforcement in the future refund and feedback endpoints. |

## Staff entry verification

Feature branch `feature/ven-02-staff-entry`, implementation commit `a407c29`. On 11 December, all nine automated tests, lint and TypeScript checks passed. The callback regression tests verify that revisiting a completed sign-in preserves the session and that an older tab returning first preserves the newer sign-in. The sign-in tests use a simulated identity provider and database. The feature production build is still unverified locally because the MongoDB driver could not be installed. Live sign-in and database verification remain open.

## Engineering baseline

The Next.js and TypeScript scaffold runs without service credentials. The pinned Node.js and npm versions, install steps and check commands are in README.md. The clean lockfile install, lint, type check, five staff-access tests and production build passed locally. GitHub Actions also starts the production server and checks the home page. See the Project checks run for the committed revision.

The scaffold is infrastructure. Completed Phase 1 PRD features remain **0 of 35**. Use the scaffold revision on `develop` as the base for the next feature branch.

## Resume here

1. Follow the staff sign-in setup in README.md. Confirm the managed provider, configure a test client and MongoDB database, then verify single-venue, multi-venue, deactivated and switch-account journeys.
2. Implement venue membership invitations, role changes and deactivation against the documented API and data model. Record verification evidence before closing VEN-02.
