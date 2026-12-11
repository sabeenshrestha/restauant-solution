# Phase 1 project progress

Updated 11 December 2026. The planning baseline is main at eb66486. That revision contains the five planning documents under DOC. Feature statuses mirror [the Phase 1 PRD](DOC/PRD.md). This tracker records the QA evidence and remaining acceptance work for each active feature.

| PRD task | Status | Built and verified | Remaining |
| --- | --- | --- | --- |
| VEN-01 · Configure venue | In progress | Management settings editor, venue-scoped save and operational destinations on staff workspaces. | Verify the test venue in Chrome with super admin, manager, cook and runner accounts; confirm persistence and venue isolation. |
| VEN-02 · Individual staff access | Done | Hosted staff sign-in, server session, venue selection, role-based workspace entry, denied access and account switching. The merged directory adds the staff directory, verified-email invitations, role changes, deactivation and audit records. | Staff access and membership management signed off. Verify runner restrictions when refund and feedback endpoints ship. |

## Venue configuration verification

VEN-01 implements the [S04 settings workflow](https://stitch.withgoogle.com/projects/8063786424285650992): super admins can save venue identity, weekly service windows, floors, tables, kitchen/bar stations and one feedback recipient. Managers can review without editing. Cook, Runner and Management show role-appropriate destinations from the selected venue. Saving a stale version shows a conflict instead of overwriting newer settings.

The feature branch passed lint, typecheck, the production build, and 24 local tests in an isolated copy. Two replica-set integration tests were skipped without a disposable MongoDB instance. Production smoke checks confirmed the settings page redirects signed-out staff and that anonymous GET and PUT return 401. **Authenticated QA is still pending:** in a disposable test venue, save a complete setup as Super Admin, reload and verify persistence, confirm Manager is read-only, and verify Cook/Runner destinations and isolation from a second venue. Then check a stale save and the audit event. Do not use pilot data or mark VEN-01 Done until these checks pass.

## Staff entry verification

Merged into `develop` at `e8b4f83`. CI passed the clean install, lint, TypeScript, all nine automated tests, production build and production home-page smoke test. Regression tests cover revisiting a completed sign-in and an older tab returning before the newer one. The sign-in tests used a simulated provider and database. Live QA on 11 December 2026 at `404bfc6` passed Auth0 sign-in, the callback and session persistence on reload. The venue page showed “No active venue access”. An active cook membership subsequently routed the same live session to Kitchen for the assigned test venue. All ten current automated tests passed. [PR #1](https://github.com/sabeenshrestha/restauant-solution/pull/1) · [Passing QA run](https://github.com/sabeenshrestha/restauant-solution/actions/runs/48676555321)

Live Chrome QA on 11 December 2026 at `68bdd28` passed the manager-to-cook switch across two tabs. Signing out in one tab cleared the manager directory in the other. After Cook sign-in, opening the former manager directory URL in the second tab showed the 404 page, and opening venue access routed that tab to Kitchen.

## Staff directory verification

[PR #3](https://github.com/sabeenshrestha/restauant-solution/pull/3) merged into develop at `6bfdcba`. All 16 tests passed at `cbaaee2`, including the MongoDB replica-set test for invitation replay, venue boundaries, stale edits, cancellation and revocation. Lint, TypeScript, the production build and the HTTP smoke tests passed. [CI run](https://github.com/sabeenshrestha/restauant-solution/actions/runs/48683738667). A deployed walkthrough requires a provisioned administrator and an invitee with a verified email.

Review loads a specific invitation version without creating a new invitation. Both decisions reject stale reviews. Confirmed replacements require cancellation before reactivation. Reopening checks and locks the former memberships. Claiming a replacement permanently closes cancelled invitations for the same venue, issuer and email. The staff migration repairs older invitations reopened before upgrade. Directory reads, claims and fresh invitation requests also repair stale pending rows. Managers resolve older replacements without a recorded former employee in Edit access or cancel the invitation.

Returning employees require explicit administrator approval to reactivate their selected membership. A replacement invitation preserves the former employee’s access state.

Directory rows and edit forms distinguish repeated display names (including collapsed whitespace) by venue membership reference. Regression coverage includes selective reactivation of two inactive cooks with the same work email.

Directory regression coverage includes two unnamed cooks, consistent names in list and update responses, and a replacement claiming a reused email while the former employee stays inactive. Apply the staff index migration to each deployed database before testing email reuse.

The staff directory uses a venue- and identity-scoped Redux Toolkit store. RTK Query loads the directory and invitation reviews, submits membership changes, and refreshes the affected directory after saves or conflicts. Order drafts, queue filters and durable offline replay belong to the upcoming ordering and queue features.

## Staff access sign-off · 11 December 2026

[PR #14](https://github.com/sabeenshrestha/restauant-solution/pull/14) merged into `develop` at `5de1e55`. Functional QA signed off on the implemented staff-access and membership workflows at `b8ea925`. CI passed, including MongoDB replica-set tests. The invitation fixes commit stale-row repairs before asking the manager to choose and lock the invitation fields while a request is pending.

Live Chrome checks covered Cook, Runner and Manager routing, multi-venue access and two-tab account switching. At Shrestha Family QA 2, a temporary super admin changed a synthetic Cook to Manager and then deactivated the membership. Both audit events recorded the expected actor and before-and-after values. After revocation the directory returned 404, the QA venue had zero active memberships, and the original venue's Manager membership was still active.

Production release review remains open. The dependency audit reported seven advisories, including two critical. Assess exposure and remediation before release.

## Engineering baseline

The Next.js and TypeScript scaffold runs without service credentials. The pinned Node.js and npm versions, install steps and check commands are in README.md. The clean lockfile install, lint, type check, five staff-access tests and production build passed locally. GitHub Actions also starts the production server and checks the home page. See the Project checks run for the committed revision.

The scaffold is infrastructure. Completed Phase 1 PRD features remain **1 of 35**. Start the next feature branch from the latest `develop`.

## Resume here

1. Active feature: VEN-01, Configure venue. Verify a super admin can save pilot settings and see them after reload, a manager has read-only access, and Cook and Runner see only the destinations relevant to their role and venue. Use a disposable test venue, not pilot data.
2. Use the configured destinations for VEN-03 table ordering QR codes. Carry the VEN-02 runner restrictions into refund and feedback endpoint acceptance tests.
