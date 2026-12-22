# Restaurant Solution

A Next.js App Router application for Phase 1 dine-in service and feedback. The home page provides a startup check. The scaffold runs without external accounts or environment variables.

## Run locally

Install the Node.js version in `.nvmrc` (24.6.0 with npm 11.5.1). With nvm installed, run these commands from the repository root.

```sh
nvm install
nvm use
npm ci
npm run dev
```

Open [localhost:3000](http://localhost:3000).

## Project checks

| Command | Purpose |
| --- | --- |
| `npm run lint` | Lint application and test code with Biome. |
| `npm run typecheck` | Generate Next.js route types and check TypeScript. |
| `npm test` | Run the Node.js test suite, including VEN-02 staff access. |
| `npm run build` | Build the production application. |
| `npm start` | Serve the production build locally. |

GitHub Actions installs with `npm ci`, runs the checks, starts the production server and checks the home page for pushes and pull requests targeting `main` or `develop`.

## Working on a feature

Read [PROJECT_PROGRESS.md](PROJECT_PROGRESS.md) for the next PRD task. The requirements and contracts live in [DOC](DOC/). App Router pages and route handlers belong under `src/app/`, server-side logic under `src/server/`, and automated tests under `test/`.

Start each feature branch from the latest `develop`. Open its pull request against `develop` and update the tracker with acceptance checks and test evidence. For release, freeze the candidate, complete QA against that revision, then merge `develop` into `main` through a release pull request.

## Staff sign-in and venue entry (VEN-02)

Open **Staff sign-in** on the home page or visit `/staff`. For a live walkthrough:

1. Register a confidential web client with your managed OpenID Connect provider. Enable authorization code with S256 PKCE, RS256 ID tokens and client-secret Basic authentication. Register the exact callback URL `<STAFF_APP_URL>/staff/auth/callback`.
2. Copy `.env.example` to `.env.local`. Fill in the issuer exactly as supplied by the provider, client credentials, a 32-byte base64 session key, and the MongoDB connection and database name. Use HTTPS for deployed environments. Restart the server after configuration.
3. Create the required indexes with `node --env-file=.env.local scripts/staff-indexes.mjs`. On upgrade, rerun this command to close historically superseded invitations and release their email reservations. It is safe to rerun. Provision a venue with an ObjectId, a unique URL-safe string `publicId`, and a name. Create or label the identity with `node --env-file=.env.local scripts/staff-identity.mjs "<verified subject>" "<staff name or venue badge label>"`. Use a name or badge label the manager recognises. The command uses the configured issuer and requires a nonblank display name. Create a membership referencing the venue ObjectId and the returned staff ObjectId, with `active: true`, `version: 1`, and the assigned role.
4. Sign in with that identity. One active membership opens its workspace. Several display a venue chooser. A person with no active membership can switch accounts. Each workspace request resolves the public venue ID and rechecks the membership. Workspace pages currently show their name and venue.

The sign-in page also works before service configuration and shows a retry message when the provider is unavailable.

## Venue staff directory

From a management workspace, open **Staff directory**. Managers administer cooks and runners. Super admins may also administer venue managers. Create an invitation and share the staff sign-in link with the invitee. The invitation is bound to the configured issuer and the verified email in its signed ID token. An invited person must sign in with email verification completed. The application creates the membership on venue entry. The first administrator must already have a provisioned membership.

For assignments lost to unchanged Runner saves before PR #27, run `node --env-file=.env.local scripts/repair-runner-assignments.mjs` to preview the configured database. Append `--apply` to restore eligible assignments across its venues. Each repair advances the table assignment version and records the recovery in Audit history. Reruns skip repaired tables. Managers can review unverified assignments in Table assignments.

Run the staff index script after upgrading and before inviting a replacement at a reused email address. It installs the pending-only unique index before retiring the old reservation index. Older unnamed accounts show a stable venue staff reference matching the membership record ID. Use the identity command above to backfill their names. Membership writes and audit events use transactions and require a MongoDB replica set or Atlas. To run the database integration test, set `STAFF_TEST_MONGO_URI` to a disposable replica set before running `npm test`. The test creates and removes its own randomly named database.

### Automatic staff invitation email (S03)

Creating or explicitly confirming a replacement invitation saves pending venue access before attempting email. No email is sent for existing invitations when the setting is turned on, and accepting or reactivating access does not send one. The message contains the generic staff sign-in link, not a password, token or permission-granting link. Staff still need to sign in using their invited, verified email with the configured identity provider.

Delivery is **off by default**. In a protected Vercel Preview, set these values for **Preview only**, then redeploy:
- `STAFF_INVITATION_EMAIL_ENABLED=true`
- `STAFF_INVITATION_EMAIL_FROM`: a bare address on a Resend-verified sending domain
- `STAFF_INVITATION_PREVIEW_RECIPIENT`: the one approved test inbox (the invitation address must match)
- Preview's own sending-only `RESEND_API_KEY` and reachable HTTPS `STAFF_APP_URL`

Use an isolated test venue and confirm one arrival without copying Preview values to Production. No cron or standalone worker is needed for the initial send. The app attempts a given invitation revision at most once after reserving delivery. Provider acceptance is not proof of inbox delivery. If the send fails or cannot be confirmed, the invitation remains pending and the drawer offers the sign-in link for manual sharing; the app will not silently resend. The branch does not change any deployment settings.

## Table ordering QR codes (VEN-03)

Before first use in a test or pilot database, run `node scripts/table-qr-indexes.mjs` with that database’s already-configured MongoDB environment. The command adds the partial unique digest index. Set the application origin to its reachable HTTPS URL for physical scans; a code generated with a localhost origin does not work from a phone. Use **Management → Table ordering QR codes** as Super Admin and keep the downloaded PNG.

### Test-only feedback QR (FB-01)

In a disposable test deployment, use the existing application HTTPS origin and MongoDB replica-set configuration. Apply the feedback indexes with node scripts/feedback-indexes.mjs and set FEEDBACK_QR_ENABLED=true only in that test deployment. Sign in as a Super Admin, open Management → Feedback QR code, download the PNG and scan it on a phone. Use synthetic submissions only; feedback and notifications are not released for real guests; anonymisation remains separate. Leave feedback intake disabled for public deployments. Do not log raw feedback-link paths or request bodies.

For protected hosted Preview, also set `FEEDBACK_QA_VENUE` to the exact synthetic venue public ID. Other venue codes cannot issue or accept feedback through this deployment. For contact testing, separately set `FEEDBACK_CONTACT_QA_ENABLED=true` and `FEEDBACK_CONTACT_QA_VENUE` to that same public ID; only `example.test` or `example.invalid` addresses with explicit consent are accepted. Keep email disabled. Production QR and guest intake stay unavailable even if `FEEDBACK_QR_ENABLED=true`; release requires a separate privacy approval and rollout change.

### Feedback notification worker (FB-02)

Run the app and worker against the same isolated test database. Re-run node scripts/feedback-indexes.mjs. Configure the venue’s monitored test mailbox in Venue settings, and give the worker an HTTPS STAFF_APP_URL, a verified sender address in FEEDBACK_EMAIL_FROM and a sending-only RESEND_API_KEY in deployment secrets. Set FEEDBACK_EMAIL_ENABLED=true only for the intended test worker. Run node scripts/feedback-notification-worker.mjs --watch alongside the app, or omit --watch for a bounded one-off drain. With the flag off, the worker exits without sending. The guest form uses its separate FEEDBACK_QR_ENABLED flag; leave it off for real guests until the privacy workflow is ready.

#### Send one test notification in a protected Vercel Preview

Set **Preview only**: FEEDBACK_PREVIEW_SEND_ENABLED=true, FEEDBACK_PREVIEW_RECIPIENT to your test mailbox, and supply a test RESEND_API_KEY and FEEDBACK_EMAIL_FROM. The test venue's **Venue settings → Feedback email** must match that mailbox. Redeploy the protected Preview and use **Management → Feedback inbox → Send test email** on the queued synthetic case. Only a Super Admin can trigger it. It attempts only the selected case and does not require enabling FEEDBACK_EMAIL_ENABLED or setting up cron. Confirm the case reference in the recipient's mailbox; provider acceptance is not proof of delivery. Leave this control off outside an isolated Preview.

#### Scheduled delivery on Vercel

The web app includes a bounded queue drain at `GET /api/internal/feedback-email`. It accepts only the scheduler's `Authorization: Bearer ...` header using `CRON_SECRET` (use a randomly generated value of at least 32 characters), returns no case details, and does nothing unless `FEEDBACK_EMAIL_ENABLED=true`. It uses the same MongoDB queue and Resend idempotency keys as the standalone worker. A run handles at most 20 jobs, starts no new job after 35 seconds, spaces jobs out, and stops the batch if Resend rate-limits it; a result counts handled jobs, not delivered messages. Inspect test cases in the feedback inbox for the delivery result; a failed send still needs staff review/retry.

- **Protected Preview:** Vercel's built-in cron runs on Production deployments only. For an isolated email test, run the standalone worker against the same synthetic database and preview HTTPS origin. A Vercel Preview with email off requires no scheduler or email credentials.
- **Approved future Production rollout:** On a plan supporting one-minute cron, copy the opt-in [configuration](deploy/vercel-feedback-cron.json) to root `vercel.json` (merge the `crons` entry if one already exists) as part of the release. Configure `CRON_SECRET`, the MongoDB connection, `STAFF_APP_URL`, verified `FEEDBACK_EMAIL_FROM`, and sending-only `RESEND_API_KEY` in the target environment before enabling email. Set up the independent alert below, then confirm the invocation in Vercel and one synthetic delivery and sign-in round trip in the inbox. [Vercel cron limits and schedules](https://vercel.com/docs/cron-jobs/usage-and-pricing). Keep real feedback disabled until the privacy workflow is signed off.
- **Operations:** Do not run both schedulers routinely; leases and stored provider keys protect retries but do not replace queue monitoring. Confirm the oldest queued job is clearing under expected load and investigate `failed` or `needs_review` cases. Disable the email flag and remove the schedule to stop future runs; an already in-flight provider request cannot be recalled.

Managers can open **Management → Feedback inbox → Notifications needing attention** to find unresolved failures and uncertain deliveries even when they are older than the latest 50 cases.

#### Automatic stalled-queue alert

Before enabling live email, configure a production HTTP monitor in a separate uptime service so it can still alert if Vercel Cron stops. Give the route and monitor a dedicated random `FEEDBACK_QUEUE_HEALTH_SECRET` of at least 32 characters, different from `CRON_SECRET`. Do not put it in the URL. Have the monitor make a GET to `/api/internal/feedback-queue-health` with `Authorization: Bearer <health secret>` every minute, require HTTP 200, and notify the operations owner after two consecutive failures and on recovery. The alert recipient is configured in the monitoring service, not the feedback sender.

The endpoint is read-only. It returns 503 for a feedback job due at least 10 minutes ago or a lease expired for at least 10 minutes, or if it cannot verify the database or email configuration, or if the scheduler secret is missing or invalid. It returns 204 with email off and 404 if the health secret is missing or incorrect. It reports only a coarse status and never shows case data. Confirm the monitor alerts and recovers in a test environment using a synthetic aged job; then remove it. If Deployment Protection is on, grant the monitor narrowly scoped access; do not make the environment public to pass the check.

A minute schedule can process up to 20 jobs per invocation under healthy conditions. This is a ceiling, not a delivery guarantee. Watch the oldest queued job and provider rate limits, especially across multiple venues. A sustained backlog calls for the separate worker or more measured capacity; do not turn off the alert to mask it.

### Isolated backup restore and erasure drill (FB-04)

For an isolated **hosted-ledger** rehearsal, use a local Node 24+ install, project dependencies, and a supported local MongoDB executable. Work from the repository root in an interactive Terminal. After the owner has verified an empty dedicated Atlas cluster named `privacy-ledger-preview`, temporarily allowed only the rehearsal computer, and issued separate scoped writer and reader accounts, run:

```sh
node scripts/feedback-restore-drill.mjs /absolute/path/to/mongod --atlas <approved-Atlas-SRV-hostname> <writer-username> <reader-username>
```

Use the bare Atlas hostname (no URI scheme, username, or password), and replace the placeholders before running. Enter the two passwords at the hidden prompts, not on the command line. The source, snapshots and restore are local synthetic fixtures; only two minimal synthetic erasure markers are written to Atlas. The replay uses the reader account, and the temporary roles need no deletion access. This is intentionally one-shot: it refuses a non-empty ledger. After evidence is recorded, the owner should revoke both rehearsal accounts and the temporary network entry and decide how to retire the isolated drill cluster. The result proves a live independent ledger can drive synthetic restore replay; it does not prove Atlas managed-backup recovery or grant release approval. Production and live feedback remain unchanged.

Use this runbook before connecting any restored database to the app, worker, email provider or staff. It is a technical check, not privacy or release sign-off. Leave live feedback disabled. Use synthetic records for the Preview drill; do not restore real guest data into Preview.

#### Prerequisites and owner checks

1. The release/privacy owners identify the source snapshot, erasure ledger and isolated restore target. The ledger must be on a separate replica set outside the application's backup and rollback boundary, with a separately administered recovery policy. Different database names, or different replica-set names alone, are not evidence of independent backups. Record the verified operating boundary and ownership without recording connection strings or guest data.
2. Freeze closures/erasure writes on the authoritative source for the recovery window. Using read-only access to the authoritative ledger (not a copy from the application backup), record the expected count of `restaurant_feedback_erasure.caseErasures` at majority read concern and the replica-set name. A drill needs at least one durable marker and a backup containing a matching case. If the ledger is unreachable, not independent, empty or cannot be reconciled, stop. Do not set `FEEDBACK_ERASURE_LEDGER_VERIFIED` merely because the tool completed.
3. Restore to a dedicated offline host and fresh data directory. Run a **standalone** MongoDB bound only to an owner-only Unix socket inside an owner-only directory, e.g. a private `0700` directory on an isolated host. Do not bind TCP, start the app or re-enable jobs or email. The restored application data must be in a new database named `feedback_restore_<identifier>`. The operator's restore connection needs the administrative option/topology readback and access to its dedicated `feedbackCases`; the ledger connection needs read only. Never pass a live app URI as a target.

#### Offline replay

Provide these settings in the isolated process, using the owner's approved secret delivery mechanism for the ledger connection; do not put credentials in command history, source, logs or screenshots:

| Setting | Meaning |
|---|---|
| `FEEDBACK_RESTORE_SOCKET` | Absolute path of the dedicated private MongoDB Unix socket (ends in `.sock`). |
| `FEEDBACK_RESTORE_DB` | Exact fresh database name, beginning `feedback_restore_`. |
| `FEEDBACK_RESTORE_LEDGER_URI` | Independently verified authoritative ledger connection, read-only. |
| `FEEDBACK_RESTORE_LEDGER_SET` | Expected verified replica-set name, independently recorded. |
| `FEEDBACK_RESTORE_EXPECTED_MARKERS` | Frozen authoritative ledger marker count, greater than zero. |

1. Run `node scripts/feedback-restore-replay.mjs`. Review the aggregate counts against the snapshot and marker inventory. Dry-run never alters case data. Zero markers or zero matching cases intentionally fail closed; an empty deployment is not recovery evidence. The operations owner must review these cases manually. Markers for cases not present in this snapshot are allowed; **at least one** marker must match. A closing case without a marker requires owner reconciliation before proceeding.
2. Run `node scripts/feedback-restore-replay.mjs --apply` only in isolation. The script checks target binding/ownership and ledger topology/inventory, reads the ledger with a snapshot, and marks stale matched cases resolved with a fixed safe summary. It unsets the whole private and pending-closure subdocuments. A clean resolved case keeps its already reviewed summary. Replay changes are journalled; rerun safely after an interruption. The script checks the stored result for all markers and refuses to verify if any resolved case still stores private fields. It never changes the ledger, sends emails, opens access or prints case identifiers.
3. Run again: expect zero updates, a complete stable inventory, and no stale marked cases. If the applied count differs from expectations, application writes might be racing the restore. Keep the environment offline; correct the setup and repeat. The tool always reports `releaseReady: false`: it cannot prove sufficient retention, unmodified backups, external isolation, or owner approval.
4. After sanitisation, keep the validation deployment isolated and disable external sends. Confirm a Manager sees only the reviewed or fallback summary and safe closure metadata; a Runner, Cook, outsider and signed-out guest see no private case data. Verify contact, identifying free text, table/order links and pending closure content are absent from restored storage, case/detail/list payloads, notification jobs, audit and outputs. Check an unrelated open test case remains open. Recheck authoritative marker completeness immediately before any controlled cutover. Stop for any mismatch or unexpected exposure; obtain independent privacy/release approval before re-enabling live feedback.

#### Reproducible synthetic drill

From a fresh repository checkout with the pinned Node/npm packages installed, run:

```sh
node scripts/feedback-restore-drill.mjs /absolute/path/to/mongod
```

Use a trusted local MongoDB 8 binary on Unix. This starts disposable app and ledger replica sets and a private standalone restore server with independent temporary data directories. It records pre-closure and post-marker interruption logical BSON snapshots, restores each copy in isolation, runs the real replay command in check/apply/reapply modes, and checks the transaction-backed staff case read, submission replay, fake notification and audit records. It supplies its own test values and never calls Resend or reads project settings. The temporary snapshots contain synthetic data only and are removed with the processes at the end. This validates the logic on local independent databases; it does not certify the hosted backup boundary or an Atlas snapshot restore.

### Reusable QA preview

Use [the disposable QA preview](DOC/QA_PREVIEW.md) to test a committed branch with five synthetic staff roles, sample tables, and QR images. It leaves your checkout and existing database untouched.

### Protected Preview: Stripe-to-kitchen sandbox QA

Scope `SANDBOX_KITCHEN_DISPATCH_VENUE=shrestha-family-test` to **Preview / develop** only, then redeploy the correct develop commit. Use the isolated Preview database and existing Stripe sandbox setup; never use this for real payment or production service. In the test venue, publish one item assigned to its kitchen station, scan a current test table QR, and create a **new** test bill. Complete one sandbox payment, return to the bill, and verify that one order reference and its routed quantities appear in the kitchen/staff queues; reopen the same bill and verify the counts do not increase. The paid A$16 S14 regression bill is historical and will not be sent to the kitchen. Guest return or reopening remains the fallback if the optional webhook is disabled.

### Sandbox dispatch without a guest return

- When the app Preview requires Vercel Authentication, deploy only `deploy/stripe-sandbox-relay` as a separate Vercel project in the same team (Framework: Other, Root Directory: `deploy/stripe-sandbox-relay`). The public relay serves only the signed POST to `/api/stripe`. It has no database access and no Stripe API key.
- In the restaurant Preview project's Deployment Protection settings, use [Vercel Trusted Sources](https://vercel.com/docs/deployment-protection/methods-to-bypass-deployment-protection/trusted-sources) to add only the dedicated relay project, with **relay production → restaurant preview** as its only rule. Here “relay production” means the relay's own stable hostname, not restaurant Production. Keep Vercel Authentication on; do not put an access credential in the Stripe URL.
- In **Stripe Sandbox** only, register that stable relay endpoint for `checkout.session.completed`. Enter its signing secret as a Sensitive `STRIPE_SANDBOX_WEBHOOK_SIGNING_SECRET` in the relay's Production scope and the restaurant project's **Preview / develop** scope. Enable `RESTAURANT_SANDBOX_RELAY_ENABLED=true` only in the relay's Production scope, then redeploy both. Do not share the secret in chat or logs. Unless enabled, the relay returns 404. It verifies signed sandbox events and forwards their exact bytes; the restaurant Preview checks the signature again and verifies the linked payment with Stripe.
- To stop this test integration, disable the Stripe Sandbox event destination, turn off the relay flag and remove its Trusted Sources grant. Do not change restaurant Production.
- On the isolated test venue, complete a **new** Sandbox payment without letting the guest return page run. On the already open staff board, verify one paid order and its station tickets. Resend the same Stripe event and reopen the bill; confirm no duplicate. Verify the Stripe delivery history and record the deployment and order reference. A disabled or inaccessible endpoint leaves the browser-return fallback unchanged. Do not treat a provider test event with no matching test bill as end-to-end proof.



### Security monitoring and incident response (OWASP A09 / ASVS V16)

The server emits UTC JSON security events using schema `restaurant.security.v1`.
Only an event ID, timestamp, event kind, severity and fixed component label are
emitted. No request or identity, IP, body, URL, bill/receipt key, Stripe
signature, provider error, credential or feedback text is included. Existing
venue audit history remains the authoritative actor-attributed record for role,
membership and business changes; do not export that history into the security
stream. Application logging does not query MongoDB or send email, and log-sink
failure does not change the original authentication, payment or scheduler
decision. Use separate, access-controlled durable drains for Preview and
Production; redact infrastructure URL/query logs separately.

| Signal | Initial threshold per fixed five-minute UTC window |
| --- | --- |
| Staff authentication rejection | 10 (warning) |
| Staff permission rejection | 5 (warning) |
| Request rate limiting (for instrumented routes) | 20 (warning) |
| Invalid Stripe Sandbox webhook | 5 (warning) |
| Stripe webhook retry/uncertain dispatch | 1 (critical) |
| Unauthorized feedback scheduler/health call | 5 (warning) |
| Scheduler or authenticated queue health failure/backlog | 1 (critical) |

Initial instrumentation covers staff callback, service queue, refund decisions,
venue settings and staff profile, Stripe Sandbox webhook, and feedback
scheduler/health. Extend the same fixed-label helper to remaining API families,
checkout throttles and relay after integrating their independent branches.
Do not convert concealed 404s to explicit authorization errors to improve logs.
Normal stale-version 409s are not security events.

Use the existing authenticated feedback queue health check independently of the
scheduler every five minutes. When that check is expected, absence of any
authenticated health result for 15 minutes is critical, including a failed or
missing log drain. Disabled email is explicitly reported (not healthy). The
monitor must be configured to flag disabled health when service is expected on.
No heartbeat is assumed for a deliberately disabled or unconfigured service.

For a trusted JSON-lines export of the application security stream, run
`node scripts/security-evaluate.mjs --require-queue-heartbeat < security-events.jsonl`.
Omit the heartbeat flag only when the check is deliberately not scheduled.
The evaluator considers the preceding 30 minutes and groups by fixed event kind
and UTC window. Duplicate transport copies of an event ID count once. A stable
incident ID lets an external durable destination upsert (rather than duplicate)
alerts, across evaluator restarts; the evaluator itself maintains no persistent
state, alert acknowledgement, retention or delivery. Collect only normalized
application event records, never public-client messages. Exit 0 = no incidents,
2 = incidents, 1 = evaluator failure. Repeated warnings and fixed-window limits
are starting thresholds, not abuse prevention; tune with protected Preview
evidence. A log drain that cannot deliver or a failed evaluator must be monitored
out of band; never infer that a silent source is healthy.

Before enabling any monitored destination, the release owner approves its
security access controls, independently retained append-only logs, redaction
rules, retention/cleanup, separate environment scope, alert recipients, on-call
coverage, and incident-ID acknowledgement/escalation. Store no secrets in the
log export. Test one alert and one duplicate delivery, an unavailable collector,
a missed heartbeat, and reopening a still-unresolved incident. No live
notification destination is provisioned by this code.

**Incident response:** For repeated staff rejection, investigate access and
Auth0 security logs without revealing session tokens or personal data; if
compromise is suspected, revoke affected sessions with the identity owner and
review privileged grants. For uncertain payment dispatch, verify the original
Stripe Sandbox payment and the existing order/ticket/refund ledger; replay only
the original verified event, never create a second charge or automatic refund.
For feedback queue failure, check the authenticated health signal, pause intake
if necessary under the privacy owner's approval, preserve existing jobs, and
recover using their original idempotency keys. For every critical incident
record the incident ID, UTC detection, release/affected environment, containment,
owner, evidence, recovery and approval in the restricted incident record. Do not
publish sensitive evidence in GitHub. The detector fixtures exercise threshold,
redaction, duplicate, outage and stale-heartbeat behavior. Hosted drain,
notification delivery, independent assessment and owner sign-off remain
release gates.
