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
