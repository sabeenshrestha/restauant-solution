# Phase 1 project progress

Updated 8 December 2026. The planning baseline is main at eb66486. That revision contains the five planning documents under DOC. This file tracks implementation evidence independently of the PRD planning statuses.

| PRD task | Status | Built and verified | Remaining |
| --- | --- | --- | --- |
| VEN-02 · Individual staff access | In progress | Server helper resolves a verified issuer and subject to a staff identity and an active venue membership. Five unit tests cover the four roles, workspace selection, runner restrictions and denied access. | Live sign-in, membership management, workspace routing and end-to-end enforcement. |

## Engineering baseline

The Next.js and TypeScript scaffold runs without service credentials. The pinned Node.js and npm versions, install steps and check commands are in README.md. The clean lockfile install, lint, type check, five staff-access tests and production build passed locally. GitHub Actions also starts the production server and checks the home page. See the Project checks run for the committed revision.

The scaffold is infrastructure. Completed Phase 1 PRD features remain **0 of 35**. Use the scaffold revision on `develop` as the base for the next feature branch.

## Resume here

1. Start in the restauant-solution Git checkout. Review git status for uncommitted work. Run `npm ci` and `npm test`. The tests use an in-memory stand-in for MongoDB.
2. Review VEN-02 and the permissions paragraph in DOC/PRD.md. DOC/SYSTEM_DESIGN.md leaves the managed identity provider open. Clerk is recommended, pending selection. Use verified server-side sessions and resolve venue permissions from MongoDB on each protected request.
3. Wire the first signed-in request to src/server/staff-access.mjs. Resolve the opaque public venue ID to its internal ObjectId before calling it. Add the unique identity and membership indexes in DOC/DATA_MODEL.md and check with a real MongoDB test database.
4. Implement the cook, runner and management workspace entry points. Enforce refund and feedback-contact restrictions on the server. Use the VEN-02 listMemberships, inviteStaff and updateMembership operations in DOC/API_REFERENCE.md and DOC/openapi.yaml for venue access management. Test account switching, deactivation, cross-venue access and attempted role escalation.
5. Update the task row after each tested change. Record remaining acceptance criteria and the next command or operation to resume. Other Phase 1 tasks remain at their documented planning baseline.
