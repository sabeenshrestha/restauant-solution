# Restaurant Solution — Phase 1 API reference

**Contract version 0.2.0 · Base path `/api/v1` · Proposed API**

Use the endpoint index to find an operation by workflow, caller or PRD feature ID. Search the YAML for the operation ID to see its exact payloads, parameters and response schemas. Update this reference alongside the contract when an operation changes. [OpenAPI contract](openapi.yaml) · [Product requirements](PRD.md) · [System design](SYSTEM_DESIGN.md)

## Implemented API conventions · 23 December 2026

The [route register](API_ROUTE_REVIEW.md) lists the deployed application paths supported by this code. The endpoint index below also contains planned operations. New clients should use the resource paths in the register. The older v1 paths remain aliases.

All venue API calls now require the current X-Staff-Scope supplied by the signed-in workspace. A missing or stale scope returns 409 after authentication. Reload the workspace before trying again. Membership PATCH requires a quoted numeric If-Match. Existing app clients send both. Consumers relying on omitted headers must update before rollout.

The shared proxy uses one-minute windows per trusted deployment source and request group. An absent trusted address uses a shared bucket. A 429 response includes Retry-After in seconds. A quota storage outage returns 503. Preserve the original operation key when retrying. Source quotas supplement the existing checkout and feedback controls.

| Budget | Requests per minute |
| --- | ---: |
| Menu reads and checkout, separately | 2400 |
| Staff reads | 1800 |
| Stripe webhook | 1200 |
| Staff writes, guest writes and staff session, separately | 600 |
| Feedback submission and internal scheduler, separately | 120 |
| Feedback contact | 60 |

### List parameters

Use limit and offset with the same filters on every page. A minus prefix reverses the sort. Duplicate keys, unsupported sort columns and unrecognised filters return 400 on these paged queries. Refresh from the start if the underlying records change.

- GET /venues/{venueId}/orders with table, from and to accepts limit up to 30, offset and sort=createdAt or -createdAt. Continue with nextOffset while truncated. Exact-reference lookup remains unique and cannot be paged.
- GET /venues/{venueId}/members with list parameters accepts limit up to 100, offset, sort=name or -name, role and status=active|inactive|invited. Paged responses return rows and nextOffset. Without parameters the original directory array is preserved.
- GET /venues/{venueId}/requests accepts limit up to 100, offset, sort=createdAt or -createdAt, kind and state=open|claimed. Counts remain venue-wide. Without parameters the bounded active board remains intact.
- Service tickets, feedback, conflicts, refund decisions and audit history retain cursor paging. Configuration and menu snapshots stay complete for revision checks.

### Legacy checkout recovery

A pilot attempt without its dispatch snapshot cannot start or resume Checkout. A verified terminal unpaid attempt can use normal retry checks. For a verified payment, the signed webhook or private status check can create a single financial hold from the saved bill. No kitchen work is inferred. A conflicting ledger, ambiguous venue or inconsistent total leaves the payment for investigation. The confirmation screen allows 45 seconds for recovery including provider discovery, then uses 15 seconds for routine paid refreshes.

## Reading a request

Append the path in the index to `/api/v1`. Substitute the actual identifiers for values in braces. Requests and responses with bodies use JSON. Amounts are integer AUD cents (2400 means A$24.00). Timestamps use RFC 3339.

A table QR identifies the venue and table. The guest session grants access to that guest’s orders. Staff operations use a staff session and venue-scoped permissions. Stripe signs its webhook requests. For operations marked **Key**, send an `Idempotency-Key` header and reuse it for retries of the same payload. A changed payload under the same key returns 409.

## Staff session lifecycle (implemented)

The encrypted staff cookie must match an unexpired server-side session for the verified issuer/subject. Absolute expiry remains the shorter of eight hours and the provider token expiry; inactivity is limited to 30 minutes. Background board polling and station check-ins do not renew it. The signed-in staff UI checks `GET /staff/session` and sends a same-origin `POST /staff/session` on staff interaction (throttled). Both require the browser revision header and return only an expiry timestamp, or 401/503, with no caching. Sign-out and successful replacement login revoke the previous application session. Older stateless cookies must sign in again; no fallback accepts them. Offline actions remain subject to a current authenticated session, membership and original identity when replayed.

Optional `STAFF_MFA_REQUIRED=true` enforces MFA for all staff (including Manager and Super Admin), only after the provider reliably issues an explicit boolean `https://restaurant.sabeenshrestha.info/claims/mfa` claim following completed MFA in the verified ID token. Email verification is not MFA. The switch must remain off until separate Auth0 Preview setup, enrolled test accounts/recovery and positive/negative hosted tests are approved. The application does not change provider MFA or sign out other devices; global session revocation and provider back-channel logout remain release-gate work. Test/Production configurations are independent.

## Guest and staff-assisted checkout

**Implemented cart review (Stitch S11–S12):** POST `/api/v1/tables/{tableToken}/cart-review` with JSON containing `revision`, `totalCents` and 1–150 unique `lines` of `id`, `quantity` (1–99), `unitPriceCents` and optional `optionIds` (up to seven) or the fixed deal’s `dealKey`. An item with different choices is a separate line. The server recalculates all chosen option surcharges and flags invalid or removed combinations for review without silently substituting choices. A changed deal fingerprint requires the guest to remove or explicitly reselect the deal, even if the price is unchanged. Notes stay on the device. A saved draft can retain its original displayed unit price and revision across reloads. The server treats these as comparison inputs, not authoritative prices, and the guest explicitly accepts changes before the draft adopts the new values. The server resolves the current active table and checks venue pause, local service hours, published category availability, menu revision and AUD prices from one snapshot. A matching cart returns 200 `kind: "ready"`; a changed one returns 409 `kind: "changed"` with the current visible menu, changes and proposed total; a closed or paused venue returns 409 `kind: "blocked"`. A no-longer-valid table code returns 404. This is a read-only check, not a quote guarantee, order, or payment. The write path must revalidate before creating anything.

**S13 protected Preview handoff:** POST `/api/v1/tables/{tableToken}/checkout` from the configured application origin with JSON `{action: "prepare", key, cart}` (the S12 cart shape). The same private bill key reopens the same prepared bill. After 15 minutes, the original device can renew an unopened guest bill with the same cart after a fresh eligibility check. This cannot renew an assisted, started, cancelled or paid bill. An optional 32-character lowercase hexadecimal `round` on preparation binds both provider callbacks to that cart. Paid status can include the same verified refund totals as the private receipt. A second POST with `{action: "open", key}` checks current service, QR, menu revision, item availability and confirmed prices before reserving a single Stripe test attempt. Identical attempts share one provider idempotency key. A changed cart at preparation returns the S12 change proposal; a change before opening requires a return to the cart. Missing/invalid checkout configuration disables the route. A Stripe redirect is not payment confirmation. No production orders, receipts or dispatch are written by this route. Guest checkout preparation (not cart review or staff-assisted submission) accepts an optional per-line `note` of up to 160 characters. Notes are trimmed and stored on the prepared bill and routed order, not sent to Stripe or included on guest receipts. An expired, unopened guest bill can renew with added, edited or removed notes on the original device. All non-note fields and the revalidated table and prices must still match. Active or started bills retain their original notes.

**S14 Sandbox recovery (PAY-02):** The same Preview-only endpoint accepts `{action: "status", key}`. It verifies the linked canonical Stripe Session against the Sandbox mode, original reference, amount, AUD currency and private callback. An open Session can resume (including after a card decline); an unknown or processing outcome remains `checking` and never enables retry. `retryable` includes the current `checkoutGeneration` and requires an expired, unpaid Session with no PaymentIntent or a verified Sandbox PaymentIntent that was cancelled with zero funds received. A never-opened expired or revoked link remains closed. A return flag does not prove payment. Paid and open reads can return the current public bill summary; paid reads may include the dispatch outcome.

**S14 guest food progress:** The same Preview Sandbox endpoint accepts `{action: "progress", key}` for an already paid, dispatched bill. It uses the private checkout key and its table/assisted scope to read only the saved order's venue-scoped kitchen tickets. It returns only `{kind: "progress", progress}` with `sent`, `preparing`, `ready`, or `cancelled`. Partially ready is still Preparing; Ready requires all non-cancelled units to be ready or served. Unknown, unpaid, or held bills have no progress result. Requests never look up a Stripe session, change a bill, or expose station or staff details. An open paid screen checks food progress every ten seconds while visible. While visible and online, sent, held and review screens also refresh verified refund totals through paid status every 30 seconds and on focus or reconnect.

Send `{action: "retry", key, checkoutGeneration}` on the same bill. The server checks the provider again and revalidates ordering, table, routing and prices. If the bill changed it returns `retry_review` with the prior total, proposed lines and total, and a quote. Explicit acceptance resends the same generation with `quote`; a stale quote gets a fresh review, not another charge. Unavailable service, routing or an empty bill returns `retry_blocked`. One replacement generation can open for a terminal attempt; stale or concurrent requests can only check or resume the current attempt. No provider identifiers are returned in status or review responses. No Production configuration changes.

The kitchen pilot venue requires dispatch for both first payment and retry. If routing is unavailable at reservation, the original session, generation and order ID remain unchanged. Payment-only Sandbox demonstrations remain available at other venues.

A verified payment with a previously reserved dispatch snapshot must produce a Manager routing hold if the dispatch setting disappears. The signed Preview webhook still requires the configured origin, Sandbox credentials, signature, original allowlisted venue and matching private session. A verified redelivery can repair a legacy held bill with no order or associated records. It cannot release held work to the kitchen.

**Sandbox kitchen handoff:** With Preview-only `SANDBOX_KITCHEN_DISPATCH_VENUE=shrestha-family-test` and sandbox checkout already configured, `open` refuses `routing_unavailable` before Stripe when a dish or fixed-deal component has no configured station. A server-verified payment recovered by `status` creates one routed test order plus station tickets atomically and returns `dispatch: "sent"`; an unavailable destination returns `dispatch: "held"` while the Sandbox payment remains confirmed. For the configured test venue, the paid order appears in Manager Order & Payment Lookup and links to one S31 refund decision for the full amount. No kitchen ticket or automatic refund is created. Other venues and previously held bills are unaffected. Both guest return and the signed Sandbox webhook share this settlement behavior.

**S18 protected Preview (configured test venue only):** POST `/api/v1/venues/{venueId}/assisted-order` from the configured origin with a verified active Runner, Manager or Super Admin session and the current `X-Staff-Scope` header from the staff workspace. The same header applies to submit, cancel and staff-side status. A stale or missing scope returns 409 `{kind:"scope_changed"}` with `X-Staff-Scope-Changed: 1`; reload and reconcile the existing order before continuing. Submit JSON `{action: "submit", table, key, cart}`; `table` is the venue-local public table identifier and `key` is a fresh random 256-bit hex value. Matching retries return the same reference and private order-only URL and QR. A changed menu returns a review proposal; unavailable service, table or routing prevents submission. Send `{action: "cancel", key}` to revoke the submitting staff member’s link before Checkout is opened. The guest uses the shared Sandbox checkout and confirmation at `/t/staff-assisted/pay?attempt=…`, not the table QR. Opening the same link does not create a second payment attempt; browser recovery and signed webhook share one dispatch. No Production payment or assisted receipt is exposed.

**Stripe Sandbox callback (Preview only):** POST `/api/v1/webhooks/stripe` accepts signed `checkout.session.completed` events for the configured test venue. It verifies the raw body and delivery timestamp, then retrieves the exact linked Sandbox Checkout Session from Stripe and verifies the private bill binding, paid status, intent, currency and amount. It reuses the same atomic confirmation and release as guest return. An invalid signature is rejected before database access; unrelated or unbound events are ignored; transient provider or database failures return 503 for retry. No guest or provider identifiers are returned. Missing Preview/test configuration returns 404.



1. Resolve the table token, fetch the menu and show the table and total. Send the menu revision and confirmed total when submitting the cart.
2. A guest submits on their own phone using `submitGuestOrder`. For an assisted order, staff use `submitAssistedOrder` on their device and give the guest the returned application link. The guest’s phone exchanges its secret using `resolvePaymentLink`, then follows the indicated action.
3. If the order is paid, show its digital receipt. If the outcome is uncertain, show **Checking payment** and recover the same order. An expired unpaid checkout needs a fresh availability and price check before another attempt. A 409 after a cart change requires the guest to review the revised total.
4. The Stripe webhook verifies payment and releases work to the kitchen. A duplicate success event produces one dispatch per preparable component.

**Example assisted order** — `POST /api/v1/venues/pilot/tables/up-12/orders`, with the staff session and a fresh idempotency key.

```json
{
  "menuRevision": 3,
  "confirmedTotalCents": 2400,
  "lines": [
    {
      "itemId": "main-1",
      "quantity": 1,
      "choiceIds": [

      ]
    }
  ]
}
```

**Example response · 201 Created**

```json
{
  "order": {
    "orderId": "ord-12",
    "reference": "R-1201",
    "tableId": "up-12",
    "totalCents": 2400,
    "currency": "AUD",
    "paymentState": "awaiting_payment",
    "checkoutRevision": 1
  },
  "paymentUrl": "https://venue.example/pay/example-token"
}
```

**ORD-04 / VEN-06 Sandbox settlement:** Both guest and assisted paths recheck service, price and availability before the initial provider checkout. Verified settlement keeps the paid total and original dish/deal quantities even after a pause or price change. The shared status response returns `kind: "paid", dispatch: "review"` when purchased items/options become unavailable: only available quantities are released to kitchen, and each cancelled component enters the staff refund-decision list at its original paid share. No refund is issued. A retired destination holds the whole paid order without tickets and sends it to Manager refund review.

## Reading the kitchen queue

`readServiceQueue` returns a complete snapshot for the caller’s authorised view. Each screen replaces its previous snapshot, groups rows by stage and sums `quantity`. Count distinct `orderId` values for order totals. A single order can contribute to multiple stage filters. A deal header contributes no dish quantity.

| Example for one order at Table 12 | Preparing | Ready | Outstanding | Active orders |
|---|---:|---:|---:|---:|
| One main cooking, two ready | 1 | 2 | 3 | 1 |
| The runner serves both ready mains | 1 | 0 | 1 | 1 |

Use `asOf` and station connectivity to show stale data. Connected foreground screens poll about every 10 seconds to meet the 30-second update target. A paid ticket that lacks acknowledgement after the venue's configured two or five minutes needs the shift manager’s attention.

The first online S19/S21/S26 implementation uses the existing staff session and venue scope. `GET /venues/{venueId}/service/queue` returns bounded, role-specific rows and an `asOf` timestamp. A paid order must have a persisted `paidAt`; drafts never contribute. Managers see stage counts from the snapshot, cooks see station components, and runners see assignment status without another runner's identity. Stale views are read-only. Each page contains up to 240 components. When `truncated` is true, pass the opaque `nextCursor` as the URL-encoded `cursor` query parameter on the same venue endpoint. An invalid cursor returns 400. Every page checks the current staff scope and permissions.

The boards and handover preview collect all pages before replacing the previous result. Each page has its own database snapshot. Tickets can change during a refresh, so the client deduplicates ticket IDs, keeps the later copy and polls again from the start. Failed refreshes leave the previous view read-only, and access failures hide it. Freshness uses elapsed time since the first request on the device, with a 30-second limit. Displayed waits use server timestamps.

`POST /venues/{venueId}/service/actions` currently accepts one online action per request: `actionId` (UUID v4), `ticketId`, `expectedVersion`, `kind` and `quantity`. Cooks may `acknowledge` with quantity zero, `start` after acknowledgement, or mark preparing quantities `ready`. Runners may `serve` a ready quantity by also supplying the displayed `tableId` and `assignmentVersion`. A same-origin request and matching staff scope are required. Replays by the same actor with the exact successful payload return its previous version. A competing edit returns 409; unauthorised writes return 403. Offline reports use the distinct replay endpoint below. Payment-triggered dispatch and alerts outside the dashboard remain separate.

## Offline updates and retries

`submitServiceActions` uses individual action IDs for both live and replayed work. Retain the actor, venue, ticket version and dependencies. On reconnect, submit as the original staff member. Inspect every result even when the HTTP request succeeds: an independent delivery may succeed while another conflicts with a cancellation. Route disputes through the manager’s conflict view.

S24 can check resolution without replaying any work. Send `{deviceId, conflictIds}` to the replay endpoint with 1–80 conflict IDs. The response contains an empty `results` array and only the `resolvedIds` for that active staff member, venue, role and device. Pending work stays on the device. Blocked notices without a server reference require explicit manual review before dismissal.

S24 sends `POST /venues/{venueId}/service/replay` with `deviceId` and up to 12 `actions`, each with the ordinary service `body`, a UTC `occurredAt` and optional `dependsOn` action ID. The current staff scope and same origin are required. A dependency must be a successful action by the same actor on the same ticket and expected version. The server returns each result independently; action IDs and fingerprints deduplicate success and terminal conflicts. Conflicts retain the reported facts and current ticket balance when available. Manager resolution (S25) remains separate.

**Example batch result** — the first action applies, the second conflicts, and the third depends on the second.

```json
{
  "results": [
    {
      "actionId": "a1",
      "status": "applied",
      "ticketVersion": 5
    },
    {
      "actionId": "a2",
      "status": "conflict",
      "conflictId": "c2",
      "reason": "Quantity already cancelled"
    },
    {
      "actionId": "a3",
      "status": "blocked",
      "reason": "Depends on a2"
    }
  ]
}
```

## Feedback and follow-up

The Phase 1 feedback workflow accepts anonymous cases and returns a reference. Resend delivers notifications to the monitored company address. If delivery fails, retry the notification against the saved case. Managers and authorised super admins can assign or resolve the case. Resolution removes contact details and anonymises identifying free text.

## Checkout revisions, cancellations and recovery

- For an expired unpaid checkout, keep the existing order ID and reference. On changed prices the 409 response supplies a proposed cart and current checkout revision. Send the revised cart, confirmed total and expected revision after guest acceptance. Two phones share one active or uncertain attempt. Paid receipts and queue rows use the same immutable paidAt.
- A browser session accumulates private grants per order across rounds. A guest at the same table on another device sees only their own grants.
- At menu publication, persist a paid share for each deal component. To cancel, send the source stage, quantity and expected ticket version. The response returns a cancellation ID and suggested cents. For a $25 deal with a $5 drink, the drink immediately leaves service and the manager sees **Awaiting refund decision · $5.00**. Request a refund to confirm or close the decision with a reason. Both actions check that the decision is still open.

S30 opens `GET /venues/{venueId}/service/cancellation?reference=...` for one exact paid order. An active Manager or Super Admin submits the selected ticket, `expectedVersion`, `sourceStage`, `quantity`, allowed `reason`, and optional 250-character `note` to the cancellation endpoint. The write requires a same-origin staff-scoped request and a UUIDv4 `Idempotency-Key`. The same actor can recover the result using the same key and input. A competing ticket change returns 409; refresh and obtain explicit review before retrying. A success changes only service quantities and records a refund decision. If the paid allocation cannot be reconciled, `suggestedCents` is null. No provider operation is executed.

- Use importOfflineReport on the original device when a manager recovers a signed-out runner’s work. Import records the reporter and reviewing manager separately and does not silently mark food served.
- On feedback resolution send a reviewed anonymised summary. Resolved cases return that summary and closure metadata; open cases expose the original message only to authorised staff. Staff have one active role per venue, and table assignments persist through turnover.

## Endpoint index

The **Success** column shows the HTTP status specified by the contract. **Key** marks a required idempotency header. Use the operation ID for an exact YAML lookup.

S25 uses the documented conflict routes above. List open or resolved reports with the optional state, id and cursor. Results include the original action, current venue ticket quantities, safe staff display labels and a review fingerprint. POST the selected review fingerprint, mode (retain or correct), and an allowlisted reason. A same-actor retry of the exact confirmed review is idempotent. Current scope and same origin are required. The only correction records a Manager-confirmed delivery from existing ready units at an unchanged table assignment. Cancelled units, blocked dependencies, payment amounts and refunds cannot be changed by this route. Stale decisions return 409.

### Guest ordering and receipts

**S15 Sandbox receipt:** A new prepared guest bill can set a private HTTP-only browser grant. The paid receipt page (`/t/{tableToken}/receipt?attempt={key}`) requires the exact bill key, originating browser grant and a recorded Sandbox payment confirmation. The table QR or copied receipt link alone does not grant access. It reads only the saved purchase snapshot, hides Stripe and guest identifiers, and has no payment, refund or dispatch side effects. The planned general receipt API remains separate.

| Method and path | Operation ID | Caller | Success | Key | PRD |
|---|---|---|---:|---|---|
| `GET /tables/{tableToken}` | `resolveTable` | public | 200 | — | VEN-03 |
| `GET /tables/{tableToken}/menu` | `browseMenu` | public | 200 | — | MEN-01, MEN-02, MEN-03, VEN-06 |
| `POST /tables/{tableToken}/cart-review` | `reviewGuestCart` | public, same-origin | 200 / 409 | — | ORD-01, ORD-04 (read-only check) |
| `POST /tables/{tableToken}/orders` | `submitGuestOrder` | public | 201 | Yes | ORD-01, ORD-02, ORD-04, PAY-01, PAY-02 |
| `POST /venues/{venueId}/tables/{tableId}/orders` | `submitAssistedOrder` | authorised venue staff | 201 | Yes | ORD-03, ORD-04, PAY-01 |
| `POST /guest/payment-links/resolve` | `resolvePaymentLink` | public | 200 | — | ORD-03, PAY-02, PAY-03 |
| `POST /guest/orders/{orderId}/checkout` | `openCheckout` | guest | 200 | Yes | ORD-04, PAY-01, PAY-02 |
| `GET /guest/orders/{orderId}` | `recoverGuestOrder` | guest | 200 | — | PAY-02 |
| `GET /guest/orders/{orderId}/receipt` | `getGuestReceipt` | guest | 200 | — | PAY-03 |
| `GET /venues/{venueId}/orders` | `lookupOrders` | manager or super admin | 200 | — | PAY-02, PAY-03 |

S28 provides read-only `GET /venues/{venueId}/orders` to Managers and Super Admins with a claimed venue membership and the current staff scope. No query returns venue table choices and time zone. Search with either `reference` (exact) or `table`, `from`, and `to` (UTC ISO instants, at most three hours). The time search matches orders created in the interval, falling back to the recorded paid time for legacy rows. Results are capped at 30; narrow the window or use a reference if truncated. Only saved order and payment summaries are returned. No guest data, provider identifiers, external status check, receipt link or financial operation is included.


### Table QR implementation (VEN-03)

The printed QR opens `/t/{tableToken}` on the configured application origin. The guest can confirm the venue, floor and table without signing in. The resolver returns only `venueId`, `venueName`, `floorName`, `tableId` and `tableLabel`. Unknown, replaced and retired codes return 404 with the same unavailable message. This is a destination locator, not an order or account credential. For menu browsing, see the MEN-01 section below.

`POST /venues/{venueId}/tables/{tableId}/qr` is a same-origin operation for an active Super Admin of that venue. Use the quoted QR revision in `If-Match` (0 before issuance); stale requests return 409. On success it returns 201 with the application URL, the PNG as a data URL, and the new version. The selected table’s current printable copy is available via authenticated `GET` on the same path (`{ version, code }`, where `code` is the URL, image and version or null). `PATCH` accepts the original token as a 43-byte plain-text body with the same origin, staff scope and If-Match requirements as POST; it restores a printable copy only if the token matches the current digest, without replacing the QR. A nonmatching token returns 422. Replacement revokes the previous code, and member access is not broadened. Guest resolution and issuance responses are not cached.

### Stripe and refunds

| Method and path | Operation ID | Caller | Success | Key | PRD |
|---|---|---|---:|---|---|
| `POST /webhooks/stripe` | `receiveStripeEvent` | Stripe | 200 | — | PAY-01, PAY-02, PAY-05, KIT-01 |
| `POST /venues/{venueId}/orders/{orderId}/cancellations` | `cancelUnservedQuantity` | manager or super admin | 200 | Yes | PAY-04, RUN-03 |
| `POST /venues/{venueId}/orders/{orderId}/refunds` | `requestRefund` | manager or super admin | 202 | Yes | PAY-05, VEN-05 |
| `GET /venues/{venueId}/orders/{orderId}/refunds` | `listRefunds` | manager or super admin | 200 | — | PAY-05 |
| `GET /venues/{venueId}/orders/{orderId}/refund-decisions` | `listRefundDecisions` | manager or super admin | 200 | — | PAY-04, PAY-05 |
| `POST /venues/{venueId}/orders/{orderId}/refund-decisions/{cancellationId}/close` | `closeRefundDecision` | manager or super admin | 200 | Yes | PAY-04, PAY-05, VEN-05 |

**S31 Stripe Sandbox refunds (PAY-05):** `GET /venues/{venueId}/refund-decisions` lists decisions by state, with an optional cursor and selected decision ID. `POST /venues/{venueId}/refund-decisions/{decisionId}` requires Manager/Super Admin access, current staff scope, same origin, a UUIDv4 `Idempotency-Key`, and the current decision version. Submit `{action:"confirm", version, amountCents}` for an eligible amount; `{action:"check", version}` rechecks a pending refund, and `{action:"close", version, reason}` closes a decision without refund when permitted. Confirmation reserves the approved amount before calling Stripe. A lost or unclear response stays pending and uses the same recorded operation key; beyond the replay window the app only reads Stripe, and never creates a new refund for that approval. A verified success or terminal failure updates the reserved balance once. No Stripe identifiers or raw provider errors are returned.

Sandbox execution additionally requires branch-scoped Preview opt-in `STRIPE_SANDBOX_REFUNDS_ENABLED=true`, the existing Sandbox checkout settings, and the configured test venue. Use a Stripe Sandbox key with PaymentIntents read and Refunds read/write access. An order needs the verified payment record captured by this release; older test payments without that ledger link can be reviewed but not refunded by the app. Production refunds, real-money transfers and manual payouts remain off. For a paid guest bill with its original private receipt grant, S15 displays recorded pending, verified refunded or follow-up states without changing the original paid total or purchase lines.


### Venue and menu

| Method and path | Operation ID | Caller | Success | Key | PRD |
|---|---|---|---:|---|---|
| `GET /venues/{venueId}/settings` | `readSettings` | manager or super admin | 200 | — | VEN-01 |
| `PUT /venues/{venueId}/settings` | `saveSettings` | super admin | 200 | — | VEN-01, VEN-05 |
| `PUT /venues/{venueId}/ordering` | `setOrderingPause` | manager or super admin | 200 | — | VEN-06 |
| `GET /venues/{venueId}/members` | `listMemberships` | manager or super admin | 200 | — | VEN-02 |
| `POST /venues/{venueId}/members` | `inviteStaff` | manager or super admin | 201 | Yes | VEN-02 |
| `PATCH /venues/{venueId}/members/{staffId}` | `updateMembership` | manager or super admin | 200 | — | VEN-02 |
| `GET /venues/{venueId}/audit` | `readAudit` | manager or super admin | 200 | — | VEN-05 |
| `PUT /venues/{venueId}/orders/{orderId}/table` | `transferOrder` | manager or super admin | 200 | — | VEN-04 |
| `PUT /venues/{venueId}/menu` | `publishMenu` | manager or super admin | 200 | — | MEN-01, MEN-02, MEN-03, VEN-05 |
| `PATCH /venues/{venueId}/menu/items/{itemId}/availability` | `changeAvailability` | manager or super admin | 200 | — | MEN-03 |

S03 invitations accept an optional `directoryName` of 1–80 characters. A name-only PATCH sends `directoryName` and `nameVersion` (initially zero) with the membership version in If-Match. Managers and super admins may name their own membership and roles they administer. A name change leaves the access version and assignments intact. Subsequent access changes must include the latest nonzero `nameVersion`. Stale edits return 409.

`GET /venues/{venueId}/service/shift` returns the signed-in member’s `clockedIn`, `version` and optional server timestamp `at`. POST accepts only the desired boolean `clockedIn` and current `version`. The session must match the venue scope and have active claimed access. A duplicate or stale transition returns 409. A successful transition creates an audit event in the same transaction. Signing out does not end a shift.

S03 membership lists may include `recentActions` for a claimed member. Each item contains an allowlisted action title with a ticket reference when available, an ISO timestamp (`at`) and an icon (`flame`, `check` or `clock`). The list combines up to three latest recorded service and supported audit actions by that identity in the requested venue. It excludes raw audit payloads, device IDs and actor IDs. Service timestamps use server receipt time.

If an invitation matches a previously claimed, inactive venue membership, POST returns 409 (`return_or_replacement`) with the eligible records. To approve a returning employee, PATCH the selected membership using its version. To invite a different account, POST with `replacement: true` and a new idempotency key. For a held invitation, GET `/venues/{venueId}/members/{staffId}/review?version=N` and pass the returned `review` reference on the decision. A cancelled or changed invitation returns 409. A confirmed replacement must be cancelled before reactivation. Reopening requires the linked former employees to be inactive. Claiming a replacement permanently closes cancelled invitations for the same venue, issuer and email. For an unlinked legacy replacement, cancel the invitation or select an inactive former employee in Edit access and submit its staffId as formerStaffId with the invitation version. Claims and same-venue, same-issuer reactivation are held until reconciliation or cancellation. A legacy invitation that first encounters a returning account at sign-in flags the directory row for this decision.

### Venue audit history (VEN-05)

GET /venues/{venueId}/audit returns up to 20 newest-first audit events to an active Manager or Super Admin of that venue. Optional category values are settings, staff, qr, menu, ordering and assignments; omit for all implemented categories. Pass nextCursor unchanged to read the next page with the same category. The response is private and no-store. It shows the actor’s venue staff reference, safe display name where available, the role at the event time, timestamp, and allowlisted changes. It does not return raw audit objects, invite addresses, feedback recipient addresses or QR tokens. The settings category summarizes additions, removals and edits across the full supported layout of up to 300 tables per venue, including floor moves. It counts edits to valid labels, including punctuation and emoji, without showing the labels themselves. The menu category shows publication revisions and item price changes in AUD, including additions and removals. Names are snapshots from publication, where safe and available; older entries without names use a numbered label. The ordering category shows manual pauses and resumes with their version changes. Resume only lifts the manual pause; it does not imply the venue is inside service hours. The assignments category shows assignment, handover and clearing events with the table label, floor and version where available; it never exposes the previous or new runner’s identifier. The QR category includes both feedback and table ordering QR events. Table events distinguish issuance from replacement and show QR versions and, when recorded and safe to display, the table label at the time. Table QR and Runner assignment events show the floor at the time of the event when recorded. A hidden floor name is replaced by its configured position. Older events still appear without a floor snapshot; no current floor is inferred. Audit never returns QR URLs, tokens, digests, or images. Unknown event types remain hidden until a reader is explicitly defined for them.

S32 supports literal case-insensitive `search` (up to 100 characters) across authorised, display-safe actions, staff labels and change details, and optional inclusive `from` and `to` dates as `YYYY-MM-DD` in the venue time zone. Search can reach older history rather than filtering only the visible page. A filtered page scans up to 200 events and may return zero matches with a continuation cursor; keep the same filters until the cursor is exhausted. CSV export follows the same authenticated filters, redaction and pagination. It refuses incomplete exports over 2,000 events, 120 reads or 8 MB and asks for a narrower range.

### Ordering control implementation (VEN-06)

GET /venues/{venueId}/ordering reports paused, service, acceptingNewOrders, timeZone and version to a Manager or Super Admin of that venue. Service is open, outside_hours or hours_unavailable. The latter covers missing or invalid hours and prevents ordering. Weekly hours use the venue-local clock and may span midnight. Responses are private and no-store.

The same roles can PUT /venues/{venueId}/ordering from the configured origin with JSON containing only paused (boolean) and a quoted version in If-Match. A stale write returns 409. An unchanged command does not advance the version or generate another audit event. Resuming removes only the manual pause, not the hours requirement. Guest/assisted checkout, payment and kitchen enforcement are not part of this endpoint.

### Venue settings implementation (VEN-01)

The management UI reads `GET /venues/{venueId}/settings` with a staff session. It returns `name`, `timeZone`, `serviceHours`, `floors`, `tables`, `stations`, `feedbackRecipient`, `acknowledgementWarningMinutes`, and `version`. The warning accepts only numeric 2 or 5; existing venues without a setting use 2. A settings save without the field preserves the current value. The paid service queue returns the effective warning value and the ticket’s acknowledgement timestamp when present. A super admin sends the same settings fields, without `version`, in a same-origin JSON PUT and passes the quoted latest version via `If-Match`. A stale version returns 409; load the latest settings before retrying. A manager can read settings but cannot save them.

Service windows use `{ day, opensAt, closesAt }`, where Monday is 0 and times are 24-hour venue-local strings. A closing time earlier than the opening time means the following day. Intervals cannot overlap. Floors use `{ id, name }`, tables `{ id, floorId, label }`, and stations `{ id, name, type }` with `kitchen` or `bar`. Edit existing rows by stable ID.

The response contains no provider credentials or QR secrets. Staff workspaces show role-appropriate destinations without the feedback address. Guest QR creation and live ordering are tracked separately.

An inactive venue is omitted from staff venue selection. Its settings and staff directory are unavailable, and existing invitations remain pending until the venue is active again.

Staff invitations create an inactive, pending venue entry. With staff invitation email enabled and configured, POST attempts to email the generic staff sign-in URL after committing the invitation. The 201 response adds `emailDelivery` (`accepted` by the provider, `not_sent`, or `unconfirmed`). If email was not sent or unconfirmed, the manager can still share the link manually. An idempotent replay cannot create a second email attempt for the same revision. A matching verified provider email and issuer activate that entry at venue entry. Membership responses include the display name, status and version. The directory sends the quoted version in `If-Match` when editing and reloads after a conflict. Re-saving unchanged active access returns the existing membership without advancing its version or recording a change. Browser writes require the configured app origin.

### Kitchen and runner

| Method and path | Operation ID | Caller | Success | Key | PRD |
|---|---|---|---:|---|---|
| `GET /venues/{venueId}/service/expediter?reference={reference}` | `readExpediterOrder` | Manager or Super Admin | 200 | — | KIT-03 |
| `GET /venues/{venueId}/service/queue` | `readServiceQueue` | authorised venue staff | 200 | — | KIT-01, KIT-02, KIT-03, RUN-01, RUN-02, QUE-01, QUE-02, QUE-03, QUE-04 |
| `POST /venues/{venueId}/stations/{stationId}/heartbeat` | `reportStationHeartbeat` | cook | 200 | — | QUE-04 |
| `PUT /venues/{venueId}/tables/{tableId}/assignment` | `setRunnerAssignment` | manager or super admin | 200 | — | RUN-01 |
| `POST /venues/{venueId}/service/actions` | `submitServiceActions` | cook or runner | 200 | — | KIT-02, KIT-04, KIT-05, RUN-02, RUN-03, QUE-03 |
| `GET /venues/{venueId}/service/conflicts` | `listSyncConflicts` | manager or super admin | 200 | — | KIT-05 |
| `POST /venues/{venueId}/service/conflicts/{conflictId}/resolution` | `resolveSyncConflict` | manager or super admin | 200 | Yes | KIT-05 |
| `POST /tables/{tableToken}/requests` | `requestTableHelp` | public | 201 | Yes | RUN-04 |
| `GET /venues/{venueId}/requests` | `readFloorRequests` | authorised venue staff | 200 | — | RUN-04 |
| `PATCH /venues/{venueId}/requests/{requestId}` | `advanceFloorRequest` | authorised venue staff | 200 | — | RUN-04 |
| `POST /venues/{venueId}/service/conflicts/import` | `importOfflineReport` | manager or super admin | 200 | Yes | KIT-04, KIT-05 |

### Whole-order expediter (KIT-03)

Looks up one exact paid order reference inside the signed-in Manager or Super Admin's venue. Returns the current table destination, paid time and quantity balances grouped by station, including served and cancelled components that may no longer appear in the active queue. No guest, order note or payment details are returned. An unmatched or unpaid reference returns 404, ambiguous or incomplete ticket data returns 409. A paid order with no station tickets returns an empty view, not a completion. Read-only; stations and runners retain their existing workflow.

For S29, `GET /venues/{venueId}/service/transfer?reference=...` prepares one exact paid order with outstanding ticket quantities, original and current table, other paid references at the source, and active destinations in the same venue. Confirm with same-origin `PUT /venues/{venueId}/orders/{orderId}/table` and JSON `{ from, to, version, settingsVersion }` using the IDs and revisions from the lookup. Both requests require Manager or Super Admin venue access and the current staff scope. A stale move, table layout change, retired destination or completed order returns 409; reload before confirming. Only the specified order moves. Payment, dish quantities and table assignments are not edited. Staff boards refresh their current destinations from the order.


### Station check-ins (QUE-04)

POST /venues/{venueId}/stations/{stationId}/heartbeat takes a same-origin, bodyless request with the current staff scope. Only an active Cook can check in for a configured station in their venue. The server returns its latest recorded `lastSeenAt` and does not acknowledge or dispatch tickets. The Cook opts in on a selected station; it checks in about every 15 seconds while the board is visible and online. Managers and Super Admins receive `lastSeenAt` (or null) on each station in the service queue. At 45 seconds, a Manager sees No recent check-in, not proof of an offline device. A stale queue labels the displayed value as last known.

### Runner table assignments (RUN-01)

GET /venues/{venueId}/tables/assignments returns active tables and their assignment revisions for the current venue. Managers and Super Admins also receive selectable active runners and their membership revisions. Runner responses contain only the table status (mine, assigned or unassigned), not the other runner’s identity.

PUT /venues/{venueId}/tables/{tableId}/assignment takes a same-origin Manager or Super Admin session and a quoted assignment revision in If-Match. Submit runnerId and runnerVersion from the current roster to assign or hand over, or send both as null to clear. Stale table edits and stale runner membership selections return 409. This updates table ownership only; it does not transfer orders or mark dishes served. S22 previews outstanding work from the latest paid queue; S21 delivery checks the effective owner again when it commits.

### Table help requests (RUN-04)

POST /tables/{tableToken}/requests requires a current table QR, same-origin JSON, and a UUID v4 Idempotency-Key. Send only `{"kind":"water"}`, `{"kind":"clearing"}` or `{"kind":"other_help"}`. Other help is a call for a staff member, not a free-text message. It works without an order or payment, including while ordering is paused. A successful response is `201 {"received":true}`; retry an uncertain submission with the same key. One outstanding request of each kind is allowed per table, so all three can coexist. A different key while that kind is outstanding returns 409; reusing a key for the other kind also returns 409. A 30-second repeat limit after completion only applies to the completed kind. Retired and inactive tables are rejected. No token, order or claimant data is returned.

GET /venues/{venueId}/requests requires an active, claimed staff membership for that venue. It returns open/claimed counts and up to 900 oldest outstanding rows with their kind. PATCH /venues/{venueId}/requests/{requestId} takes same-origin JSON `{"action":"claim"}` or `{"action":"complete"}`. Claim is atomic; another staff member gets 409. The claimant or an active venue Manager or Super Admin can complete a claimed request. No action changes a runner's table assignment. This release does not send push alerts or replay offline writes.

### Feedback

| Method and path | Operation ID | Caller | Success | Key | PRD |
|---|---|---|---:|---|---|
| `POST /feedback/{feedbackToken}/cases` | `submitFeedback` | public | 201 | Yes | FB-01, FB-02 |
| `GET /venues/{venueId}/feedback` | `listFeedback` | manager or super admin | 200 | — | FB-02, FB-03, FB-04 |
| `PATCH /venues/{venueId}/feedback/{reference}` | `updateFeedbackCase` | manager or super admin | 200 | — | FB-03, FB-04 |
| `POST /venues/{venueId}/feedback/{reference}/notification-retries` | `retryNotification` | manager or super admin | 202 | Yes | FB-02 |

### Manual Preview notification QA

The test-only staff action sends a same-origin POST to /venues/{venueId}/feedback/{reference}/preview-send. It is disabled unless explicitly enabled in a Vercel Preview, requires an active Super Admin membership for that venue, and claims only that queued case using the normal worker lease and provider idempotency. The configured venue recipient must match the single Preview test recipient. A successful response means the attempt completed, not that the message was delivered. This action is not a public API or a Production queue trigger.

### Feedback QR and intake implementation (FB-01)

Enable only in a test deployment with FEEDBACK_QR_ENABLED=true. An active venue Super Admin sends a same-origin POST to /api/v1/venues/{venueId}/feedback-qr with the quoted QR version in If-Match (0 initially). The 201 response contains the printable PNG data URL, the guest URL and the new version. A stale version is rejected. The public /feedback/{feedbackToken} page shows only the venue name and the form. Replaced and inactive codes stop working.

The anonymous POST to /api/v1/feedback/{feedbackToken}/cases takes a same-origin JSON request and a UUID v4 Idempotency-Key. Send category (food_complaint, service_complaint, suggestion or compliment) and message. The form is anonymous by default; tableLabel and orderReference are optional. Contact QA is limited to a protected Preview deployment, one explicitly selected test venue and the verified closure-ledger configuration. When enabled, send a synthetic contactEmail at example.test or example.invalid together with contactConsent=true. Either field outside that gate, a missing acknowledgement or a non-test address is rejected. Pre-existing records without explicit consent never expose an email. Keep real intake off until the contact lifecycle ships in FB-04. With FB-02, a successful save returns 201 with received=true and a case reference. Repeating the same payload and key returns the same reference. Retry the same payload with the same key. The endpoint limits body size and returns 429 if the venue’s intake cap is reached. It never echoes the submitted text, contact details or notification recipient. FB-04 covers guest contact access and anonymisation.

### Feedback inbox and notifications (FB-02)

An active Manager or Super Admin can GET /venues/{venueId}/feedback for pages of up to 50 cases at that venue, or filter by the exact reference query parameter. Use `view=attention` to list unresolved failed or needs-review notifications before applying the page limit; follow `nextCursor` via `cursor` for older matches. This view cannot be combined with a reference search. Inbox and attention lists return case metadata and notification state only. Exact-reference lookup can include original text and optional table and order details for open cases, or the reviewed summary for resolved cases. Guest email and the configured notification recipient are excluded in both views. A gated exact case may include a contactAvailable flag and an allowlisted latestFollowUp outcome; lists, emails and exports exclude the contact and original message.

POST /venues/{venueId}/feedback/{reference}/notification-retries takes a same-origin staff session and UUID v4 Idempotency-Key. It returns 202 when recorded. Repeating a key for the same case does not queue another retry; using it for another case returns 409. A failed notification stays on the same case. If the provider’s deduplication window expired after an uncertain delivery, or the recipient changed, the case needs manual review. The email contains the reference and protected inbox link only. Successful sign-in resumes the linked case for staff with management access to its venue; other accounts must switch accounts or choose an authorised workspace. Sent means accepted by the provider, not delivered to the mailbox. See the [internal queue monitoring runbook](../README.md#automatic-stalled-queue-alert) for the authenticated, read-only health check.

### Feedback case ownership and reviewed closure (S33/S34)

The inbox supports `state=new|assigned|closing|resolved` before pagination. Use the returned `nextCursor` as `cursor` with the same filter for older cases. An exact reference cannot be combined with a cursor. Exact-reference and notification-attention views are separate. Exact lookups include a case revision and an eligible Manager/Super Admin roster for the same venue. Cases with interrupted privacy closure expose metadata only until completion. No guest contact or provider attempt payload is exposed.

PATCH /venues/{venueId}/feedback/{reference} requires the current staff scope, same-origin JSON and a quoted revision in If-Match. Send `{kind:"assign",assigneeId,assigneeVersion}` using the current roster, or two nulls to clear assignment. For an assigned case, `{kind:"close",summary,confirmed:true}` requires explicit review of anonymised text. A pending closure can be recovered with `{kind:"resume"}` and its current revision. Closure is unavailable until the independent ledger is provisioned and verified. No notification is initiated by these operations. A successful closure retains only the reviewed summary and safe metadata; it does not prove backup restoration is privacy-safe.

**Restricted contact QA (FB-03/04).** On protected Preview only, set `FEEDBACK_CONTACT_QA_ENABLED=true` and `FEEDBACK_CONTACT_QA_VENUE` to the public test venue ID after verifying the independent closure ledger. No Production access or intake is enabled by these settings. A current Manager or Super Admin of that active venue can explicitly reveal a consented test email on an open case via same-origin `POST /venues/{venueId}/feedback/{reference}/contact` with `X-Staff-Scope` and a quoted case revision in `If-Match`. It returns only `{email}` with private no-store and no-referrer headers. Old revision, expired/stale session, unconsented or closed case and other roles/venues do not return contact. The browser does not persist it or put it into shared query state. The ordinary versioned case PATCH also accepts `{kind:"follow_up",outcome:"attempted" | "contacted" | "not_needed"}` under this gate. This is manual outcome recording only: no contact is sent, and no free-text, address or message is copied into audit or notifications. Contact reveals and follow-up outcomes are logged as internal metadata-only audit records; S32 does not display or export these case-workflow events.

### Published menu (MEN-01)

- **GET /venues/{venueId}/menu** loads the editor for an active Manager or Super Admin of that venue. It returns {revision, timeZone, categories, items, stations}; revision 0 indicates no published menu.
- **PUT /venues/{venueId}/menu** publishes a full catalogue in one write. Use the same-origin staff session, JSON and a quoted revision in If-Match (for example, "0" for the first publication). The request contains categories and items. A stale revision returns 409 without changing the published menu. A successful response is the normalized editor representation at the new revision.
- **Categories** contain id, name and optional windows. Each window contains days (Mon–Sun, abbreviated), start and end (HH:MM, venue local time). Without windows the category is always visible. A window includes its start but not its end. A window that ends before it starts continues into the next day.
- **Items** include id, categoryId, name and priceCents, plus optional description, photoUrl, dietary and allergens. Prices are integer AUD cents; dietary and allergen values are arrays of labels. Only use public HTTPS image URLs; the diner’s browser loads them directly without a referrer. MEN-02 adds optional `choices`: at most one `kind: "required"` group (pick exactly one) and one `kind: "extras"` group (pick zero or more). Each group has a stable ID, a name and 1–6 options with stable item-unique IDs, names and nonnegative AUD-cent surcharges. Existing items need no migration. Optional `stationId` selects a station configured on the same venue. Guests and the staff browse view never receive the routing ID. Clear or reassign published items before removing a station. A fixed deal is a catalogue item with `dealComponents`: 2–8 different standalone item IDs, each with a stable component ID, a configured `stationId`, `quantity` (1–20), and a nonnegative whole-cent `shareCents` per unit. The sum of quantity × share must equal the deal price. A fixed deal cannot also set a top-level station or choices. Its component dishes must have no required choices or optional extras; publication rejects incompatible menu changes. Both browse paths expose eligible fixed deals in their configured category. They return the included dish names and quantities, combined allergens, and an opaque deal fingerprint, never component routing IDs or paid shares. A component must be in an available category and must not be sold out or have any choices or extras; the deal is omitted otherwise. Existing incompatible deals are left intact for staff to repair.
- An item or option may carry `soldOut: true`; omit the flag or send false to restore availability. Changes take effect with the next successful menu publication. Sold-out dishes and otherwise valid deals with a sold-out component appear only in the separate display-only `unavailableItems` list. Dishes with no available required choice also appear there. They are never accepted by cart review. Items outside their category hours and invalid bundles remain hidden. Individual sold-out options appear disabled, and rejected selections cannot be priced. Existing carts use the current menu on revalidation; no order or paid record changes. The independent immediate availability endpoint remains planned.
- **Live availability:** An active Manager or Super Admin can send `PATCH /venues/{venueId}/menu/items/{itemId}/availability` from the application origin with `X-Staff-Scope`, the quoted current published revision in `If-Match`, and JSON `{"soldOut":true}` or `{"soldOut":true,"optionId":"dip"}`. Send false to restore. A changed command updates only that flag, advances the published revision, and records a menu audit event. A no-op leaves the revision unchanged. A stale menu or staff scope returns 409. Guest and assisted reads and the existing checkout revalidation use the updated publication; paid orders are unchanged.

- **GET /tables/{tableToken}/menu** anonymously returns {revision, currency, categories, items} for a valid current table code. Unpublished menus return revision 0 and empty lists. Outside their time windows, categories and their items are omitted. Replaced, retired and unknown codes return 404. Both reads are no-store; the guest response is also noindex and no-referrer. The guest page and authorised staff browse view both use the same availability rules. `GET /tables/{tableToken}/menu?view=status` returns only `ordering` and, when closed with valid service hours, the next scheduled venue-local window. The visible guest tab checks this on return and every 30 seconds while online; it does not rewrite menu prices, cart lines or order records.

## Handling errors

Error responses include `code`, `message` and `requestId`. Where applicable, `affectedItemIds` and `currentRevision` help the caller recover.

| HTTP | Contract meaning |
|---:|---|
| 400 | Malformed request or invalid signature |
| 401 | Authentication required |
| 403 | Role or assignment disallows action |
| 404 | Resource unavailable within caller scope |
| 409 | Stale version, changed cart, competing action or mismatched retry |
| 422 | Invalid business input |
| 503 | Temporarily unavailable; recover operation outcome before retrying |

### Add venue

POST `/api/v1/venues/{venueId}/provision` requires an active Super Admin at the source venue, a same-origin request, an Idempotency-Key and the complete venue settings JSON. Send the current X-Staff-Scope. Returns 201 with the new public `id`. Reusing the same key and settings returns that ID. Changed settings with that key return 409. The new venue starts with ordering paused.


### Signed-in personal staff profile

`PATCH /api/v1/staff/profile` requires the current verified staff session, active venue access, the page’s staff scope, a same-origin request, and JSON with `name`, `version` and optional `photo`. Omit `photo` to preserve it; use null to remove it. The browser crops, resizes and re-encodes supported source images to a bounded JPEG; the server rejects invalid or oversized uploads. `GET /api/v1/staff/profile/photo` returns only the current viewer’s photo with private no-store headers. There is no public profile ID, credential edit or access/role change.

### Checkout access and abuse safeguards (OWASP hardening)

Preview checkout preparation now establishes a private browser cookie **before** saving the bill: a first `prepare` returns 428 `{kind:"device_required"}` with the HTTP-only, SameSite=Lax, Secure-on-HTTPS cookie; repeat the same request with the cookie. An existing bill cannot be rebound to another browser. The same cookie is required for payment page, opening, status, retry, progress and guest receipt. A copied bill URL alone returns no bill information; old bills without a grant need staff reconciliation, never a new charge.

The S18 guest link is distinct: opening it shows a neutral claim screen with no bill data. Explicit POST `{action:"claim",key}` first establishes the cookie (428), then claims the still-unopened, unexpired staff-assisted bill once. Only the winning browser can reopen. Unowned assisted claim attempts (including unknown or already-owned valid-format keys) share a separate fixed five-minute quota of 120 per source and 600 per configured venue; a blocked attempt returns 429 with Retry-After. The existing owner's idempotent claim and paid receipt/progress are not throttled by this quota. Staff cancellation before opening and signed Stripe webhook settlement are unchanged. A scanner or GET never claims a link. The staff-assisted path does not add a receipt feature in this change. Staff-side Check Payment Status uses the authenticated venue-specific assisted-order endpoint with `{action: "status", key}`. Only the active submitting staff member in that venue (Runner, Manager or Super Admin) may reconcile the saved bill; missing or unrelated bills return 403. The response is limited to the verified status, dispatch state and total in cents when applicable, never Stripe Checkout URLs, provider identifiers, guest details or browser grants. Unpaid status checks share the durable bill/table/venue quotas (staff ID for the source bucket); 429 keeps the existing bill and provides Retry-After. Guest status, open and retry continue requiring the owning device.

All new bill preparations are capped per five-minute window (24/table, 120/source per venue, 240/venue); matching authorized retries do not consume fresh-bill quota. Unpaid provider-bearing actions have separate caps (30/bill, 120/table, 600/source per venue, 1200/venue). A limit returns 429 with Retry-After: 300; no provider call or new bill is made. Failed limiter access returns 503. Already paid status/receipt and read-only food progress are not blocked by provider quota; signed webhooks are independent. Vercel Preview uses the platform `x-vercel-forwarded-for` IP, not arbitrary forwarding headers; local or missing/invalid source shares one bucket. Shared venue NAT may share a source quota. Verify capacity during protected Preview rehearsal; these are conservative starting limits, not an availability SLA.
