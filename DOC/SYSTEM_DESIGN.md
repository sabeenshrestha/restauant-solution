# Restaurant Solution — Phase 1 system design

**Review draft · Single-venue pilot · 8 December 2026**  
Requirements baseline: [Phase 1 PRD](https://github.com/sabeenshrestha/restauant-solution/blob/main/DOC/PRD.md).

## Architecture decision

Deploy one Next.js application on Vercel. React serves guest, kitchen, runner and manager screens. Node.js route handlers own the business rules. Use MongoDB as the system of record, Stripe Checkout for online card payments and Resend for feedback notifications. Proposed implementation defaults are TypeScript and managed MongoDB Atlas. Keep ordering, payment, fulfilment and feedback as modules in the same deployment. Treat route handlers as disposable: keep durable work, sessions and retry state outside process memory.

The venue uses Wi-Fi and a mix of iPads, Android tablets and phones, and iPhones. During an internet outage each signed-in staff device works from its last synced tickets. Staff coordinate verbally until connectivity returns. Phase 1 supports online card payments in AUD and digital receipts. For assisted orders, staff submit from their device and the guest pays by link on their phone. A counter POS and physical receipt printing are deferred beyond the pilot.

```mermaid
flowchart TD
  G["Guest phone"] --> N["Next.js on Vercel"]
  S["Staff phone or tablet"] --> N
  S --- L["Local tickets and pending actions"]
  N --> M["MongoDB"]
  G --> P["Stripe Checkout"]
  N --> P
  P -->|Payment outcome| N
  W["Scheduled retry handler"] --> M
  W --> R["Resend"]
  R --> I["Monitored company mailbox"]
```

### Frontend state management

Use **Redux Toolkit (RTK)** for client state that multiple components share, such as an order draft used by the menu and cart, or the queue filters shared by a toolbar and ticket list. Keep form inputs and controls used by only one component in local React state.

Use **RTK Query**, the data-fetching and caching API included in Redux Toolkit, for client-side requests to the Next.js route handlers. Queue screens with the same venue and query parameters share a cached result. After a successful ticket update, invalidate the affected ticket and venue queue so subscribed screens refresh. Use the foreground polling and reconnect rules in *Live service and offline recovery*. MongoDB holds the authoritative ticket state, and route handlers enforce venue access and validate each update.

Create the Redux store in a client provider scoped to the current app session. A server-rendered request must never share a mutable store with another request. Reset staff state and the RTK Query cache when the signed-in identity or venue changes. IndexedDB retains the original staff member’s pending offline actions across that reset. On reconnect, replay eligible actions through the existing sync flow and refresh the affected queries after server acknowledgement.

## Testing and release checks

Use **Jest** for new frontend component and backend unit tests. Frontend tests use the jsdom environment and React Testing Library to exercise rendered client components. Backend tests run in Node. Jest transforms the app’s ESM modules for the test runner only; the application build is unchanged. Keep those suites deterministic: use synthetic data, no production credentials, and no calls to live MongoDB, Auth0, Stripe or Resend.

From the repository root on Node 24, run `npm ci`, then:

- `npm run test:frontend` runs the frontend Jest suite.
- `npm run test:backend` runs the backend Jest suite.
- `npm run test:predeploy` runs both Jest suites and exits non-zero if either fails.

Place new component suites in `qa/jest/frontend` as `*.spec.tsx` (or `*.spec.jsx`) and backend unit suites in `qa/jest/backend` as `*.spec.mjs`. The `glob` and `test-exclude` dependency overrides pin patched versions for Jest's development dependency tree; review them when upgrading Jest.

The existing `npm test` regression suite stays on `node:test` until its tests are deliberately migrated. It still covers transaction and integration paths the Jest unit tests do not. For the full release check, start a disposable local MongoDB replica set (the **Project checks** workflow shows the setup), then run:

```sh
STAFF_TEST_MONGO_URI='mongodb://127.0.0.1:27017/?directConnection=true' npm run test:coverage
```

This command refuses to run without a writable loopback replica-set primary. It enforces at least **80% lines and 80% branches separately** for the native server modules (`src/server/*.mjs`, regression runner) and for the rest of the executable app source (both regression and Jest runners). Untested executable files count as uncovered. The split avoids combining incompatible native and transpiled offsets for the same server files. The two type-only declarations are not executable and are excluded. LCOV reports are under `coverage/server` and `coverage/app`.

The current **Project checks** workflow runs the full coverage check alongside lint, types, the production build and smoke checks. When a deployment job is added, make **Project checks** a prerequisite. Do not treat jsdom as a real browser: test async server-rendered routes, provider integrations and physical-phone QR acceptance separately in the isolated test environment. No deployment workflow is added by this change.


## Application security and commercial release checks (OWASP)

**Security target:** [OWASP Top 10:2025](https://top10.owasp.org/2025/) and [OWASP API Security Top 10:2023](https://api-security.owasp.org/editions/2023/en/) establish the risk baseline. Use [OWASP ASVS 5.0.0](https://asvs.owasp.org/) Level 2 as the verification target for this application handling staff identities, payment references and potentially identifying feedback. Use the [OWASP Web Security Testing Guide v4.2](https://owasp.org/www-project-web-security-testing-guide/v42/) to design manual and automated tests. Pin the standard version and requirement identifiers when recording evidence. These are engineering and verification targets, not certification, PCI DSS compliance or a claim that the system is vulnerability-free.

### Control requirements and verification matrix

| OWASP 2025 risk | Required system control | Required evidence before commercial release |
|---|---|---|
| A01 — Access control | Server-side deny-by-default roles, venue/object scope and current membership on every protected read/write. Bind guest receipt/recovery grants to the correct browser and order; scope offline replay to the original identity. Reject cross-origin state changes and unauthorised fields/actions. | API/route inventory and negative role matrix: signed-out, wrong venue, each staff role, revoked user, stale membership, another guest/order, replay and cross-origin tests. |
| A02 — Configuration | Separate Development, Preview and Production credentials, data and provider modes. No debug or test switches in commercial traffic. Set appropriate CSP (including frame restrictions), HSTS, MIME sniffing, referrer and permissions policies; sensitive responses must not be cached. Restrict CORS and service/DB access. | Verify actual deployed response headers, cookie attributes, cache behavior, origins, environment gates and least-privilege cloud configuration; verify configuration drift. |
| A03 — Supply chain | Review dependency and CI changes; reproducible installs; pin and verify third-party build actions/artifacts, scan dependencies and secrets. Maintain an inventory/SBOM and patch ownership. | Blocking software composition analysis (including runtime and build tooling), automated secret scanning, static analysis and dependency update workflow. Review findings, exceptions and dependency provenance for the exact release. |
| A04 — Cryptography and sensitive data | TLS end to end; managed strong session/token encryption, expiration, key rotation and high-entropy, revocable grants; store secrets outside source and logs. Restrict database access, encryption at rest, backup keys and retention. Never store card details. | Verify TLS, secret lifecycle, token properties and invalid/expired credentials, Atlas/Vercel controls, encrypted backups and recovery. Check data in logs, URLs, cache, client storage, emails and exports. |
| A05 — Injection | Validate request types, lengths, ranges and allowed properties on the server. Use structured Mongo queries; no untrusted operators or concatenated queries. Escape UI, email, CSV and audit output according to context. Restrict external destinations and uploaded file types/sizes; prevent XSS, NoSQL and spreadsheet formula injection. | Malformed and oversized payloads, operator inputs, script/markup and formula strings, URL and image checks, output encoding and Safe DOM review. |
| A06 — Insecure design | Threat-model entry points, roles, venues, QR/bearer tokens, checkout, webhook, cancellation, refunds, offline and feedback trust boundaries. Protect public and expensive flows with distributed abuse limits; bound cost and data volume. Server calculates price and validates state; preserve paid orders through service changes. | Security misuse cases for spam/DoS, abusive business flows, cross-venue/receipt access, duplicate payment and refund, concurrency, QR rotation, and independent restore/privacy. |
| A07 — Authentication | Auth0/OIDC with exact issuer, audience, verified identity, state, nonce and PKCE; short-lived encrypted Secure/HttpOnly session cookies, safe logout and session revocation. MFA and privileged account lifecycle for management; fail closed on identity/provider failure. | Hosted login, invalid token, callback/redirect, login CSRF, logout, session expiry/revocation, account switching and MFA policy tests. Do not rely on UI checks alone. |
| A08 — Integrity | Verify provider signatures against raw webhook payloads and validated provider state; bind payment amount, currency and reference; deduplicate events and mutations using durable keys/transactions. Treat client/offline actions as untrusted. Verify CI artifacts and restricted deployment rights. | Tampered signature/body, wrong amount or currency, duplicate/late/out-of-order delivery, stale version, concurrent actions, refund and recovery tests; verify release artifact matches reviewed commit. |
| A09 — Logging and alerting | Structured redacted security events for rejected authentication/authorization, abnormal guest/API traffic, failed provider verification, privileged changes, refund decisions and restore/replay. Correlation IDs, access-controlled logs, actionable alerts and tested escalation. Never log credentials, full QR/grant links, signing secrets or identifying feedback. | Confirm event and alert delivery in isolated Preview, retention/access protections and incident drill; verify audit, CSV and logs contain no unnecessary sensitive information. |
| A10 — Exceptional conditions | Consistent sanitized errors, explicit validation, safe timeouts and bounded retries; deny on uncertain authorization/configuration, preserve committed financial/work records, recover idempotently. No stack traces, provider secrets or private data to clients. | Inject database/provider outages, transaction abort, expired config, invalid state and partial failures; verify no unsafe fallback, duplicate charge, lost work, leaked error details or stuck retry. |

API-specific verification also includes object and property authorization, function authorization, resource consumption and sensitive business-flow limits, SSRF-safe outbound calls, complete API/version inventory and validation of external provider responses. Apply these requirements to all route handlers and server-rendered entry points, including internal workers and relay endpoints, not just the staff UI. Browser controls complement but do not replace API authorization. Avoid storing payment or contact secrets in client storage; isolate the minimum offline ticket data by identity and venue.

### Continuous verification and release gate

- **Every PR:** retain the existing Jest/native regression and coverage gates. Add required security CI checks for static application security testing (SAST), dependency/SCA audit and secret scanning. Include explicit security regression tests whenever a route, data model, provider integration, permission or client storage changes. Use reviewed, reproducible scanners and versioned configurations; CI itself runs with minimal permissions and no commercial secrets.
- **Release candidate:** maintain a complete route/role/tenant inventory and ASVS Level 2 requirement-to-evidence matrix, marking each control verified, partial, not verified or justified not applicable. Test the exact commit on an isolated environment using synthetic data; run authenticated and anonymous dynamic application security tests (DAST), plus manual authorization, business-logic, concurrency and browser-storage checks. No intrusive scans or destructive tests against live services.
- **Commercial approval:** block release on unresolved critical/high security findings, failed mandatory controls, unverified critical operational controls or real exposed credentials. Document medium/low findings with agreed remediation date, mitigation and named risk owner. Record the security review, scan results, environment verification, remediation retest and independent penetration-test/assessment decision. A passing coverage percentage does not prove security; a vulnerability scan alone does not establish ASVS conformance.
- **Operations:** verify alert delivery, incident response, monitoring, rate-limit policy, secrets rotation, restricted backups and restore/rollback before enabling real payments or live feedback. Re-evaluate after material changes or security advisories. Keep live feedback off until privacy/erasure and independent restore approval; keep live payment/Production approval separate.

The existing Project checks, mandatory security CI, application-level controls and Sandbox/Preview QA are useful evidence, but complete ASVS verification and operational release-gate evidence are still required before commercial sign-off. Track detailed unresolved vulnerability evidence privately until remediation; keep this public design document focused on requirements and verification status.


### Initial security assessment — 22 December 2026

Baseline reviewed: develop commit [04ac350](https://github.com/sabeenshrestha/restauant-solution/commit/04ac3509da473926a5e2bae0f825daf9b96a05b3). Reviewed the API, server, browser/state and configuration sources and corresponding regression evidence. The exact baseline [Project checks](https://github.com/sabeenshrestha/restauant-solution/actions/runs/50958675936/job/157315532984) passed, including 132 native regression tests, 200 frontend and 79 backend Jest tests. The production dependency audit reported zero vulnerabilities; the complete audit flagged four high-severity development dependency findings. Both results are point-in-time evidence and must be repeated on the release candidate (including the separate relay). Security controls are partially evidenced in all ten risk categories; no category has complete ASVS or hosted control verification. The review does not establish commercial readiness or an independent penetration-test result.

Prioritise remediation and verification of the secure build/release gate, browser hardening, staff identity/session lifecycle, tenant and guest access boundaries, public request limits, retention/privacy and security monitoring. Track exact unresolved findings privately; perform focused regression and authorised isolated staging tests before closure. Retest on the eventual integrated release candidate because feedback changes are pending at the review baseline.


### Security hardening progress — 22 December 2026

The initial review above is historical. The following controls have been integrated into develop; this is not the release candidate or an independent assessment.

| Workstream | Integrated evidence | Remaining release verification |
|---|---|---|
| Supply chain and branch protection | [#135](https://github.com/sabeenshrestha/restauant-solution/pull/135), [#136](https://github.com/sabeenshrestha/restauant-solution/pull/136), [#137](https://github.com/sabeenshrestha/restauant-solution/pull/137): required project verification, dependency audit, secret scan, and full CodeQL checks; protected main and develop require current PR checks. [#142](https://github.com/sabeenshrestha/restauant-solution/pull/142): pinned SBOM generator, reproducible dependency install, four validated CycloneDX inventories with exact commit and checksums, artifacts retained for 90 days. All four npm audits had zero findings at reviewed PR head. | Recheck exact integrated release, dependency provenance/remediation ownership, and review any new findings. |
| API and offline storage | [#139](https://github.com/sabeenshrestha/restauant-solution/pull/139) at 6b118c4: route inventory, bounded staff directory write bodies and scoped offline cache retention. All CI and Vercel checks passed, with 436 combined tests on reviewed head. | Full authorization and input matrices, stale-scope consistency, physical shared-tablet retention and safe pending-action recovery. |
| Security logging | [#140](https://github.com/sabeenshrestha/restauant-solution/pull/140) at 88f2cf1: structured redacted security events, incident threshold evaluation and response runbook; synthetic tests and required CI passed. | Complete event inventory and independent hosted log drain, retention/access and alert-to-response verification. |
| Feedback privacy | [#138](https://github.com/sabeenshrestha/restauant-solution/pull/138) at aa0cac6: synthetic venue-scoped Preview gate, Production fail-closed; 18 focused Mongo tests and independent isolated synthetic restore rehearsal passed; post-merge checks green. | Independent hosted Atlas ledger with local isolated synthetic restore [passed](../PROJECT_PROGRESS.md#fb-04-hosted-ledger-restore-rehearsal--22-december-2026) at `0edd728`. Verified separately scoped writer/reader and exactly two minimal markers. Operational managed backup recovery, hosted restricted follow-up, and named privacy owner approval remain open. Keep live feedback off. |
| Browser headers | [#144](https://github.com/sabeenshrestha/restauant-solution/pull/144), merged `d7bc301`: protected Preview enforced CSP, HSTS, anti-framing, MIME sniffing, referrer and permissions policies; fresh Auth0 sign-in, existing QR image/menu, Stripe Sandbox A$14 return and one kitchen order passed. Optional Vercel toolbar resources intentionally blocked rather than weakening CSP. | Verify deployed headers and security policies again on the integrated release candidate, all screens, providers and deployment configurations. |
| Staff sessions/MFA | [#141](https://github.com/sabeenshrestha/restauant-solution/pull/141), merged `1b08494`: scoped Preview session TTL index; new Auth0 login stored one server session; signing out in one tab revoked both tabs and removed the session; real 30-minute idle expiry redirected to expired sign-in without polling extending activity. Automated coverage verifies absolute expiry. | Scoped Auth0 authenticator trial passed on protected Preview at `e49791c`: pre-existing session without MFA was rejected; a fresh authenticator login with a verified signed MFA claim entered the Super Admin workspace. Temporary configuration was rolled back. A sustainable MFA plan and rollout across authenticated staff, recovery, global revocation/back-channel logout and integrated authentication/browser-storage checks remain. See [hosted trial evidence](../PROJECT_PROGRESS.md#scoped-auth0-mfa-trial--22-december-2026). |
| Guest checkout | [#143](https://github.com/sabeenshrestha/restauant-solution/pull/143), merged `aedef10`: copied guest payment links denied on another device; explicit one-time assisted link claiming; durable scoped TTL quotas blocked repeated unpaid status requests, then recovered the same bill after reset. During QA staff status regression was fixed through the authenticated venue/issuer-only endpoint. Final physical-phone A$14 Sandbox assisted payment, staff confirmation, exactly one kitchen order and competing browser claim denial passed. | Repeat receipt/ownership, limits and hosted authentication and payment tests on final release candidate; verify actual traffic capacity and monitoring. Production keys, live payments and deployment configuration require independent approval. |

### Security verification round — 23 December 2026

[#149](https://github.com/sabeenshrestha/restauant-solution/pull/149) merged at `198263e` after protected Preview testing: assisted-link admission throttled synthetic attempts, with redacted rate-limit events and one successful staff login event containing only the allowed schema fields. Updated project verification, CodeQL, dependency audit, secret scan and Vercel all passed; shared Preview restored to develop. Durable alert delivery and the complete hosted rejection matrix remain open.

The 49-module/57-method route inventory review and targeted test round are recorded in [Project progress](../PROJECT_PROGRESS.md#security-verification-round--23-december-2026). The scoped change in draft #151 is awaiting full CI and hosted testing; physical tablet isolation and broader per-method authorization verification remain pending. Detailed findings and requirement-level evidence are kept private, not in this public repository.

ASVS 5.0.0 Level 2 includes 253 Level 1/2 requirements. Maintain a private requirement-level verification register with versioned IDs, exact commit, test/environment and result; do not mark complete from code review or green automation alone. The merged protections are partial evidence. Independent hosted assessment, approved operations, live payments and feedback privacy remain commercial release gates. No live payment or feedback enablement was included in these PRs.

## Records and ownership

| Collection or record | Fields and invariants |
|---|---|
| Venues and menu | Venue time zone, hours, pause state, floors, table QR identifiers, stations, feedback recipient, menu versions, availability windows, component routing and price in integer AUD cents. Validate the complete cart immediately before starting payment. |
| Staff and assignments | Individual identity, active status, venue membership and role. One current runner assignment per table, with change history. Super admin provisions managers. Managers invite and deactivate venue staff. |
| Orders | Public reference, venue, table and transfer history, originating device flow, immutable purchased line and deal-component snapshots. Each round is a separate order. Store a separate high-entropy guest access credential for order recovery. A public reference alone grants no access. |
| Payments and refunds | Order, amount, currency, Stripe Checkout Session and PaymentIntent IDs, attempt key, state and timestamps. Unique indexes on provider event IDs and operation keys. Pending refunds reserve the refundable amount to prevent competing requests exceeding the payment. |
| Station tickets | Unique order-component dispatch key, station, quantity, current stage counters, acknowledgement time and version. Every purchased preparable unit occupies exactly one current stage, including served and cancelled. |
| Staff actions and audit | Unique client action ID, venue, staff identity, device, ticket, quantity, expected version, server result and any conflict resolution. Audit price changes, transfers, sensitive settings and refund authorisation. |
| Requests and feedback | Service requests record table, owner and completion. Feedback cases record reference, status, assignee and optional restricted contact fields. Keep email attempts and case state separate. |
| Durable jobs | Purpose, business key, due time, attempt count, lease expiry and last result. A worker claims due jobs with an atomic update. Expired leases allow recovery. |

```mermaid
erDiagram
  VENUE ||--o{ DINING_TABLE : contains
  DINING_TABLE ||--o{ ORDER : receives
  ORDER ||--|{ ORDER_LINE : contains
  ORDER_LINE ||--|{ COMPONENT : expands
  COMPONENT ||--o| TICKET : dispatches
  ORDER ||--o{ PAYMENT_ATTEMPT : tracks
  PAYMENT_ATTEMPT ||--o{ REFUND : funds
```

## Order to receipt

1. Guest checkout and staff-assisted checkout invoke the same server-side pricing and availability rules. Show venue, table and total. Preserve unaffected cart lines when a price or availability changes.
2. Create the order and a pending attempt under a client operation key. Create an AUD card Checkout Session on the server with a Stripe idempotency key tied to the attempt. Store its ID and hosted URL. For staff-assisted orders, display an order-specific guest payment link, optionally as a QR on the staff screen. The guest completes that existing order on their phone.
3. Verify the Stripe webhook signature against the raw request body. On checkout.session.completed, verify that the session is paid and matches the stored order, currency and amount before releasing food. Within one MongoDB transaction, record the provider event, update payment state and enqueue uniquely keyed dispatch work. Acknowledge only after commit. Repeated or late events must never regress a paid order.
4. Attempt dispatch immediately after commit. A retry handler picks up overdue work after failure. The kitchen sees one ticket per preparable component. An interrupted return to checkout shows Checking payment and recovers the same order. Reconcile uncertain attempts with Stripe before offering another charge.
5. An authorised manager cancels an unserved quantity with a reason. Select source stage, quantity and ticket version. Atomically update stage counts, write the cancellation and create an awaiting refund decision with the suggested paid allocation. Show it in manager payment details. Only explicit manager confirmation reserves the balance and queues the Stripe refund. Closing without a refund requires a reason. Submit the full or partial refund to Stripe with a stable operation key. A later provider result updates the receipt. A service-recovery refund for a served dish leaves its service history intact.

```mermaid
sequenceDiagram
  participant S as Staff device
  participant A as Next.js app
  participant G as Guest phone
  participant P as Stripe Checkout
  participant K as Kitchen
  S->>A: Submit order and request payment link
  A-->>S: Order reference and link
  G->>P: Pay using order-specific checkout
  P->>A: Confirm payment
  A->>A: Record success and durable dispatch
  A-->>K: Publish paid quantities to station queue
  G->>A: Retrieve confirmation and receipt
```

## Live service and offline recovery

Connected foreground screens initially poll their venue-scoped queue every 10 seconds and refresh on reconnect or return to foreground. Measure the full kitchen-to-runner and kitchen-to-dashboard delay against the 30-second target. Use station heartbeats and last-sync timestamps to distinguish stale screens from an empty queue. Flag any paid ticket lacking acknowledgement after two minutes, including tickets still awaiting dispatch.

Cache the staff app shell and the minimum working ticket data. Store pending actions in IndexedDB before showing Waiting to sync. Partition by staff identity and venue. An incoming user on a shared device cannot view or submit the prior user's pending actions. Preserve those actions across sign-out and require the original user to authenticate before replay, or route recovery through an audited manager workflow. Test device restart, account switching and reconnect on real iOS and Android devices.

```mermaid
flowchart TD
  A["Record offline action"] --> B["Save action ID and ticket version"]
  B --> C["Reconnect and authenticate"]
  C --> D{"Action already processed?"}
  D -->|Yes| E["Return stored result"]
  D -->|No| F{"Permission and quantity still valid?"}
  F -->|Yes| G["Commit action and update ticket"]
  F -->|No| H["Show conflicting facts to manager"]
```

Replay pending actions in order per ticket. Validate station, runner assignment and current quantities on the server. If another actor already served or cancelled the same quantity, preserve both accounts, exclude the disputed change from totals and give the manager an explicit resolution action. A disconnected screen shows its last sync time and cannot promise current cross-device state. Checkout and refunds require connectivity.

The dashboard groups quantities into awaiting dispatch, sent, preparing and ready. Count distinct paid orders per filter, and count each preparable unit once across the stages. Serving or cancelling reduces outstanding units immediately. Allow any signed-in runner to serve unassigned tables and the assigned runner to serve an assigned table. Any staff member can fulfil a water request.

## Feedback, notifications and operations

Save the feedback case and an email job in one transaction. Return its reference immediately. A Resend failure leaves the case in the manager inbox with a retry action. Email a reference and inbox link. Restrict optional contact details to authorised managers and higher roles. Closing a case removes contact details and anonymises identifying free text. Keep sensitive text out of telemetry and job payloads. During restore, reapply recorded erasure actions before reopening access.

Use Resend test addresses with synthetic submissions during development. For live service, managers work cases in the app inbox. Route live notifications through Resend to the company’s monitored receiving address and test delivery, bounce and retry before sign-off. Configure a named technical owner for repeated checkout, dispatch, database or notification failures. Show individual stalled tickets to the shift manager.

Use separate development/preview and live database credentials, payment modes and email destinations. Choose a Vercel region near the MongoDB deployment and venue. Reuse database connections across warm invocations and cap pool size. Start with a commercial Vercel plan for restaurant operations. Track usage for queue polling, function runs, database operations and email; load-test with provisional venue figures before sizing. Confirm scheduler frequency and execution limits for the selected plan. Keep the normal payment-to-kitchen path independent of the scheduler.

Define maximum tolerable data loss and downtime with the venue before launch. Choose a database tier and backup policy supporting those targets. Rehearse restoring into isolation and reconciling payments, refunds, pending dispatches and feedback erasures before resuming service. Store secrets server-side, scope every staff query to authorised venues, and use a managed identity provider for staff sessions. Staff identity provider selection and venue data-residency requirements remain open.

## Cross-document implementation rules

Use the [data model](DATA_MODEL.md) and [OpenAPI contract](openapi.yaml) for field definitions. Retain component-level paid allocations and priced modifiers. An expired unpaid checkout may gain a newly accepted revision under the same order reference. Permit one active or uncertain attempt per order; persist paidAt once with the winning revision. One browser session can hold independent grants for multiple rounds.

Managers can import a stranded device-local action into reconciliation under their own identity. Keep the original reporter and deduplicate by original action ID. Feedback closure replaces original text with a manager-reviewed anonymised summary and records an independent erasure marker for restore. The feedback module owns the marker and operations verifies replay before restoring access.

## Delivery increments

| Increment | PRD coverage | Exit check |
|---|---|---|
| Venue setup, roles and table QR | VEN-01–06 | Runner cannot refund; manager transfers a single order and pauses new orders. |
| Menu, cart and checkout | MEN-01–03, ORD-01–04 | Reprice a deal, sell out a modifier and submit from either originating device. |
| Paid order and refund | PAY-01–05 | Replay payment success, interrupt checkout and retry a refund. Reconcile one charge, correct refund and one dispatch per component. |
| Kitchen and expediter | KIT-01–03 | Drinks and mains progress independently, including multiple identical dishes. |
| Delivery and live oversight | RUN-01–04, QUE-01–04 | Verify partial service, reassignment, two-minute flag and 30-second updates on both receiving screens. |
| Offline continuity | KIT-04–05, RUN-03 | Restart offline, reconnect twice and reconcile a cancellation racing a delivery. |
| Guest feedback | FB-01–04 | Force email failure, retry, assign and close the case; inspect the retained anonymised record. |

## Confirmed pilot decisions and deferred go-live items

1. **Payments.** Use Stripe Checkout for both guest and staff-assisted orders. Use Stripe test mode during development.
2. **Feedback email.** Resend delivers case notifications to a monitored company receiving address. Configure the actual address in venue settings before the pilot.
3. **Deferred until go-live planning.** Decide peak active devices/orders, hosting budget, technical alert recipient, recovery targets and data location. Saved-photo reuse of a table QR remains deferred in the PRD.

References: [Stripe Checkout fulfilment](https://docs.stripe.com/checkout/fulfillment), [Vercel plans](https://vercel.com/docs/plans), [Vercel Hobby terms](https://vercel.com/legal/terms), [Resend test email addresses](https://resend.com/changelog/sending-test-emails).
