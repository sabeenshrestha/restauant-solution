# Restaurant Solution — Phase 1 database design

**Design for implementation · MongoDB Atlas, Mongoose and Node.js · 8 December 2026**

This document defines how a single-venue pilot persists orders, payments, dish quantities and feedback. It describes proposed collections and indexes. The repository’s [PRD](PRD.md), [system design](SYSTEM_DESIGN.md), [API reference](API_REFERENCE.md) and [OpenAPI contract](openapi.yaml) provide the product and API context. The companion contract is version 0.2.0.

## Operating rules

| Decision | Consequence for storage |
|---|---|
| The venue sets the refund value of each deal component. | Validate the allocation when publishing the menu. Freeze the exact paid allocations on the order. |
| A manager confirms the refund after cancelling a dish. | Cancellation changes service quantities and records a suggested amount. Confirmation creates a refund and a Stripe job in a separate transaction. |
| A cancellation specifies the source stage and quantity. | Match the ticket version and selected stage balance on write. A stale selection returns a conflict for the manager to review. |
| Runner assignment belongs to the physical table. | The assignment persists across parties until changed or cleared. Each order and help request has its own lifecycle. Staff close outstanding requests at turnover. |
| Each staff member has one active role per venue. | A unique membership stores the current role. Historical actions retain the role used at the time. Only pending invitations reserve an email address per venue and issuer. Pending invitations reserve an unbound staff ID and remain inactive until a verified email and issuer match at venue entry. |
| Offline actions belong to the original staff member. | Store the reporting identity separately from the manager who later reconciles a disputed or stranded action. |
| Close feedback with a manager-reviewed anonymised summary. | Remove the original free text, contact information and identifying links on closure. Keep the case reference, category, timestamps and resolution. |

## Mongoose conventions

Use ObjectId for internal document references, opaque public identifiers for API resources, Date for UTC instants, and the venue time zone for service windows. Store AUD amounts as validated nonnegative safe integers in cents. Quantities are positive integers when submitted and nonnegative integers in balances. Use explicit collection names and strict schemas. Keep provider secrets in deployment secret storage. Store digests of guest access tokens.

Scope every venue-owned query to the authorised venue. A reference alone never grants access. A venue with `active: false` is excluded from staff venue selection and cannot be used for staff access, settings, directory administration, or invitation acceptance. Legacy records without the flag remain available. Deactivation does not delete memberships or consume pending invitations. Validate incoming commands before database writes. Use conditional updates for versions, quantities and financial limits. Cross-document invariants belong in a transaction on a transaction-capable Atlas deployment. Use the same Mongoose session on all writes in that transaction. Keep external network calls outside transaction callbacks, which may be retried.

## Collections and relationships

Field lists below are schema outlines. All mutable records include creation and update timestamps. IDs named in one row refer to the corresponding document or stable embedded identifier.

| Collection | Principal fields | Access pattern and boundary |
|---|---|---|
| venues | publicId, name, active?, timeZone, serviceHours, acknowledgementWarningMinutes?, orderingPaused, stations[], floors[], feedbackRecipient, feedbackTokenDigest | Embed small settings read together. Only authorised staff can read the recipient or update settings. |
| diningTables | venueId, floorId, label, orderingTokenDigest, assignedRunnerId?, version | One document per physical table. Clearing an assignment removes assignedRunnerId. Audit transfers and handovers separately. |
| staffIdentities | identityIssuer, identitySubject, displayName, profile? | The self-editable profile holds a display name, private capped photo and version; it does not replace the directory identity. External identity provider owns credentials. The issuer and subject identify the same person across sign-ins. Manual provisioning requires a recognisable display name or venue badge label. |
| memberships | venueId, staffId, role, active, version, publicId?, inviteIssuer?, inviteEmail?, pending?, unclaimed? | Update the single membership when duties change. Keep deactivated memberships so past actions remain attributable. |
| menus | venueId, revision, categories[], items[] | One bounded pilot catalogue per venue. Embed choices, modifier prices, availability windows, stations and deal allocations. Publish against expected revision. Monitor catalogue size as photos and items grow; store photo URLs. |
| orders | venueId, publicId, reference, tableId, originalTableId, origin, submittedBy?, lines[], currency, totalCents, paymentState | One order per paid round or pending checkout. Embed purchased line IDs, quantities, names, modifiers, notes, prices and preparable components. A transfer changes the destination and writes audit history. |
| guestGrants | tokenDigest, orderId, purpose, expiresAt?, revokedAt? | Session grants use sessionId and orderId. Handoff grants use tokenDigest and orderId. Apply token uniqueness only to populated digests. Support separate grants for independent diners. Enforce expiry on reads even before cleanup. |
| paymentAttempts | orderId, venueId, attemptKey, amountCents, currency, stripeSessionId?, paymentIntentId?, status, refundableReservedCents, refundedCents | One row per logical attempt. Track an uncertain attempt until reconciled. Refund totals belong to the successful payment. |
| stripeEvents | stripeEventId, eventType, receivedAt, processedAt, paymentAttemptId? | Deduplicate verified notifications. Retain the identifiers and outcome needed for reconciliation. |
| tickets | venueId, orderId, lineId, componentId, stationId, purchasedQty, stages, acknowledgedAt?, version | One record per purchased line/component, independent of how many identical portions it contains. Embed stage balances. Join the order destination to avoid stale table copies. |
| cancellations | venueId, orderId, ticketId, sourceStage, quantity, reason, actorId, roleAtAction, suggestedCents, versionAfter | An immutable service correction provides the basis for a proposed refund. |
| refunds | venueId, orderId, paymentAttemptId, cancellationId?, requestedCents, confirmedBy, reason, operationKey, stripeRefundId?, status | A manager-confirmed full or partial refund. May also cover a served dish for service recovery. |
| serviceActions | venueId, actionId, actorId, roleAtAction, deviceId, ticketId, quantity, expectedVersion, kind, occurredAt, receivedAt, outcome | Store accepted actions and terminal conflicts. For offline reports also keep reported role context and the server’s authorisation result. |
| syncConflicts | venueId, actionId, originalActorId, ticketId, reportedFacts, observedFacts, state, resolvedBy?, resolvedAt?, resolution? | Manager can retain the current state or apply a valid correction with attribution. |
| serviceRequests | _id, venueId, tableId, tableLabel, floorName, kind, createdAt, state, claimedAt?, claimedBy?, completedAt?, completedBy? | Water, clearing and other help share this collection and its existing indexes. Store no QR token or guest details. The hashed request key remains scoped to the table, including existing water records. Each kind can have one open or claimed request per table; sessions serialize writes with venue and QR changes. The claimant or a manager can complete a claimed request. `node scripts/floor-request-indexes.mjs` provisions queue indexes and expires completed QA/pilot records after seven days; outstanding requests do not expire. |
| feedbackCases | venueId, reference, category, state, receivedAt, assigneeId?, sensitive?, summary?, resolvedAt?, resolvedBy?, emailState | While open, the restricted sensitive subdocument contains the original message and optional contact, table and order details. Omit it from ordinary projections. |
| auditEvents | venueId, actorId, roleAtAction, resourceType, resourceId, action, safeChange, at | Append price, settings, transfer, assignment, cancellation, refund and role changes. Explicitly allowlist change fields. |
| jobs | venueId, kind, businessKey, resourceId, state, dueAt, leaseUntil?, attempts, lastErrorCode? | Durable dispatch, notification and confirmed-refund jobs. Store resource references and safe error codes. |
| operationKeys | scope, operation, key, requestDigest, resourceId, outcome | Scope idempotency to venue and caller or guest checkout context. Replay the prior outcome for the same request. Reject the same key with a changed payload. |
| stationPresence | _id, venueId, stationId, lastSeenAt | The hashed venue and station key uses MongoDB’s built-in primary index. Each Cook check-in updates the latest server time without moving it backwards. Removing the station clears its presence. A check-in never changes a ticket. |

### Venue settings persistence (VEN-01)

The kitchen acknowledgement warning is either 2 (default) or 5 minutes per venue. It uses the existing settings version and audit log; no migration is needed. Settings use a per-venue `settingsVersion` starting at 0 for existing venues. A save checks the version and the active super-admin membership, then updates the venue, syncs the separate `diningTables` collection and appends an audit event in one transaction. Removed tables are retired (`active: false`), not deleted. This preserves internal IDs, existing table tokens, and history for future order workflows. Venue settings do not issue QR codes; Super Admins do that separately in VEN-03. Operational destination queries exclude retired tables. The audit stores before/after configuration but records only whether the feedback recipient changed, not the address. Historical venue renames are detected from the saved names even when a name cannot be displayed; the audit view marks those names as hidden.

### Table ordering QR persistence (VEN-03)

`diningTables.orderingTokenDigest` stores only the SHA-256 digest of a random 32-byte code. `orderingQrVersion` is independent of the table’s settings version. Issuance and replacement check and write the active venue in the same transaction as the table and token-free audit event, so a deactivation that commits first blocks the QR change. New or explicitly restored codes also have an authenticated encrypted token copy in `orderingQrPrint`, bound to the table and revision, encrypted using a purpose-separated key derived from the deployment’s staff session key. Only the active venue’s Super Admin can read a printable copy; raw tokens and print copies remain excluded from lists and audit. Digest-only rows cannot be reconstructed without the original guest link. A session key rotation can make saved print copies unreadable but does not change the guest QR; the original link can restore the copy. Only the current digest resolves, and only while the venue and table are active and the table has a valid floor. Table or floor renaming does not rotate the code. Deployment must apply a partial unique digest index; do not log raw table-code paths in production access logs.

### Audit history (VEN-05)

Audit reads are scoped by internal venue ID and membership. The viewer selects typed fields only and resolves actor and target identities through the same venue, including historic memberships. The role at the time of the event comes from roleAtAction, not the staff member’s current role. The compound (venueId, at descending, _id descending) index supports stable pagination for events sharing a timestamp. Apply node scripts/venue-audit-indexes.mjs in the target database before rollout. The view has no write, export or cross-venue operation. Table audit events show safe punctuation and emoji in recorded table labels. A missing or hidden label uses a stable venue-scoped display reference derived from the event, not a raw table identifier or credential. The reader never guesses an old label or floor from the current layout.

### Published menu persistence (MEN-01)

The venue ObjectId is both the catalogue _id and its venueId, so the existing primary index enforces one catalogue per venue without a new migration. Publication validates a bounded catalogue (24 categories, 150 items), then checks the active membership, venue and expected revision in a transaction. It stores category time windows and allowlisted item fields, advances the revision and writes a menu-published audit event with price changes in cents and an item-name snapshot (the old name for removals). An absent price is null, not zero. The audit reader projects only revision, safe name and price fields; it does not look up the current catalogue to label historical changes. Photo URLs are stored, not files. Editor drafts remain in the browser and are never returned to the guest. The guest lookup resolves the active QR and menu in the same snapshot and filters categories using the venue’s configured local time zone. The first MEN-02 slice embeds validated choice groups and integer-cent surcharges per dish. Existing items without groups are unchanged. Optional item station IDs are validated against the active venue inside the publication transaction and omitted on public and staff browse responses. Venue settings cannot remove a station still referenced by the published catalogue. Cart drafts store option identifiers and may retain the last displayed price and menu revision locally. These are estimates to compare with the current menu, never authorised or charged amounts. Fixed deals embed 2–8 distinct dish references with quantity, component station and integer-cent unit share. Publication enforces total reconciliation, no component choices or extras, and valid station references. Existing incompatible deals remain editable but must be repaired or removed before republishing. A station used by a deal cannot be removed until the deal is changed. Eligible fixed deals can be selected in a guest cart. Public menu projections omit internal routing and allocation fields. The cart pins an opaque fingerprint of the displayed deal and its components; it does not snapshot a paid order. Item and modifier sold-out flags take effect on menu publication and filter both ordering menus. Discontinued QR codes cannot report service state. Guest status reads and display-only sold-out cards do not alter menu or cart state. Independent live controls, variant allocation and purchase snapshots remain separate. The first cart review uses the existing snapshot and can propose current item and option prices or removal of a line with an unavailable item or invalid choices. It writes no records or payment attempts.

### Venue ordering availability (VEN-06)

orderingPaused defaults to false and orderingPauseVersion defaults to 0. Ordering controls update those fields independently of settingsVersion. A state change checks the active membership and venue, updates the flag and writes an actor-attributed audit event atomically. The venue-scoped audit view shows pauses and resumes with their versions without projecting the raw status snapshots. No migration is required. The derived availability combines the manual flag with weekly service windows in the venue time zone, with absent or invalid hours treated as closed. Paid orders, ticket state and receipt grants are not mutated. Checkout should evaluate the same rule against current venue state inside order admission and protect against concurrent pause and settings changes; do not use the management screen’s cached state to admit orders.

### Runner table assignments (RUN-01)

A table stores one assignedRunnerId, the runner’s venue membership ID and its version, and an independent assignmentVersion. Mutations lock the actor and target membership, and write the active venue, table, and assignment audit event atomically. The venue write serializes assignment changes and applied recoveries with venue deactivation; previews and no-op saves do not write the venue. Renaming a table preserves ownership; retiring it clears ownership and advances the revision so a later reactivation cannot restore an old assignment. If the stored membership is no longer an active Runner at its recorded version, the table is effectively unassigned; Managers can clear or reassign it, and reactivating a runner does not automatically revive the assignment. Re-saving an unchanged active Runner membership does not advance its version or invalidate ownership. The audit view shows a safe table label, change kind and version but not the target runner IDs. Delivery writes must later recheck this rule in the same transaction as their ticket changes.

## Index plan

Create indexes using a reviewed deployment migration. Check existing records for duplicates before adding a unique index. Verify query plans against pilot-sized data before adding further indexes.

| Collection | Unique indexes | Other query indexes |
|---|---|---|
| venues, diningTables | Unique string publicId and unique feedback token digest on venues; ordering token digest and (venueId, floorId, label) on diningTables | diningTables (venueId, assignedRunnerId) |
| staffIdentities, memberships, menus | (identityIssuer, identitySubject); (venueId, staffId); venueId on menus | memberships (venueId, active, role) |
| orders, guestGrants | publicId; (venueId, reference); partial unique tokenDigest on handoff grants | orders (venueId, tableId, createdAt descending); grants (orderId) |
| paymentAttempts, stripeEvents | (orderId, attemptKey); separate partial unique indexes for populated Stripe session and intent IDs; stripeEventId | paymentAttempts (venueId, status, updatedAt) |
| tickets, stationPresence | tickets (orderId, lineId, componentId); presence _id derived from (venueId, stationId) | tickets (venueId, stationId, orderId); consider an indexed active flag maintained in the same stage update for larger queues |
| cancellations, refunds | refunds (paymentAttemptId, operationKey); partial unique stripeRefundId | (venueId, orderId, createdAt) on both |
| serviceActions, syncConflicts | (venueId, actionId) on each | conflicts (venueId, state, createdAt) |
| feedbackCases, serviceRequests, auditEvents | (venueId, reference) on feedbackCases | cases and requests (venueId, state, createdAt); audit (venueId, resourceId, at) |
| jobs, operationKeys | jobs (kind, businessKey); operationKeys (scope, operation, key) | jobs (state, dueAt) and (state, leaseUntil) |

Use a partial unique index on an optional provider ID only when it contains an actual string. Multiple pending attempts can then coexist before Stripe supplies IDs. Set cleanup periods for grants, events and retry keys during go-live planning; preserve deduplication throughout the supported replay window.

## Write paths and failure handling

### Menu, checkout and dispatch

1. Resolve the QR and table. Recheck venue hours, pause, availability, required selections, menu revision and the confirmed total on the server. Reject a changed cart for review.
2. Snapshot terms per checkout revision at submission. For a deal, require the sum of component quantity times allocated unit cents to equal the unit deal price. Resolve charged modifiers to specific components and snapshot their value. If a deal cannot be divided evenly in cents, store explicit per-unit paid amounts or split the component into equal-value groups; the total must reconcile exactly.
3. Register the operation key, order, grant and pending payment attempt together. A Stripe session is created using a stable idempotency key. Recover an interrupted call by reconciling the same attempt. Keep uncertain attempts from generating another charge.
4. On verified payment, check the order, paid state, currency and amount. Commit the Stripe event, payment success, order state, initial awaiting-dispatch ticket balances and dispatch job together. A worker promotes eligible quantities to sent once. On retry, unique ticket keys and conditional transitions protect already-progressed tickets.
5. Return authorised, consistent queue snapshots. Each screen calculates its own distinct order count and quantity totals from the active rows. No persistent dashboard counter is required.

### Ticket quantities and cancellation

The six stage balances are awaitingDispatch, sent, preparing, ready, served and cancelled. Their sum equals purchasedQty. Acknowledgement is a timestamp. Each accepted transition decreases exactly one source balance, increases exactly one destination balance and increments the ticket version. Match venue, ticket ID, expected version and sufficient source quantity in the same update. On a mismatch return a conflict and current state. For delivery, check the physical table’s current assignment and the order’s current destination. Serialise competing reassignment/transfer and delivery commands using a shared version guard on the relevant records.

The whole-order expediter reads all existing ticket balances for one exact paid venue order, including served or cancelled quantities, and resolves its current table destination. The online service slice reads already-dispatched paid ticket components; it does not create orders or dispatch from payment. Tickets reference the purchased line and component IDs; the order embeds immutable names, modifiers and notes and stores `paidAt`. The bounded service snapshot joins the order's current physical table and excludes orders without confirmed paid state and timestamp. An accepted action, quantity transition, and acknowledgement are committed atomically. The action log uses a deterministic venue-and-UUID key, scoped to the originating actor and exact payload. Live write guards serialize with membership, venue, order destination and table reassignment; the QA preview seeds synthetic paid orders only in its disposable database.

S29 keeps the first `originalTableId` and a display snapshot on the order and advances its `transferVersion`. One transaction changes the selected order destination, bumps its station ticket versions to reject stale controls (even on a round trip), and records the actor, order reference, and before/after table snapshots in `auditEvents`. The same venue/order write guards serialize service actions with transfer. Payments, purchased lines, stage quantities, other orders and table assignments are not rewritten. Existing orders default to transfer version zero; no migration or new index is required for this slice.

S28 reads the venue order ledger without creating or reconciling payment attempts. Only dates, table labels, exact references, saved status and allowlisted item/amount fields are projected. A paid state requires a recorded paid timestamp; unresolved states stay uncertain. GST and subtotal are shown only if explicitly recorded and they reconcile to the stored AUD total, never calculated from a guessed tax rate. The lookup does not create receipts or display card, guest or provider identifiers.



**Worked example.** A ticket for three mains is at version 7 with two ready and one preparing. A manager cancels one from preparing. The committed result is version 8 with two ready and one cancelled. A simultaneous request based on version 7 must refresh. The manager dashboard now shows two outstanding dishes, irrespective of refund status.

### Manager approval and Stripe refunds

Cancelling writes the stage change, cancellation and audit record together. The cancellation response supplies a suggested amount. No Stripe refund job exists at this point. A manager can confirm later through the refund operation.

The S30 cancellation transaction uses the same venue, membership, order and ticket guards as live service. One transaction commits the stage decrement, cancelled increment, new ticket version, immutable cancellation and audit, and awaiting-decision record. An actor-scoped request fingerprint deduplicates identical retries; the record key is venue-scoped. Standalone suggestions use the reconciled frozen order line unit price. Deals use frozen per-component `shareCents` and per-deal component `quantity` only if they reconcile to the paid line and purchased ticket quantity. Unknown or inconsistent amounts require later review and never fall back to menu prices. No refund job, provider call, credit or change to the payment state is made.


For a $25 burger-and-drink deal, save 2000 cents against the burger and 500 against the drink at purchase. Cancelling the drink suggests 500 cents even if its current menu share is higher. On confirmation, conditionally reserve the amount against the successful payment’s available refundable balance. For a cancellation-linked refund, also guard its remaining allocation. Write the refund, reservation, operation result, audit event and refund job in one transaction. A separate authorised service-recovery adjustment may use remaining payment balance without changing served history.

Use a stable Stripe idempotency key per refund. Confirmed success moves reserved cents to refunded cents once. Keep the reservation while the provider outcome is uncertain. Release it on a confirmed terminal failure and record the outcome. A cancellation followed by two simultaneous confirmation clicks must produce one intended refund.

### Offline replay and shared tablets

Persist an offline report in IndexedDB before acknowledging it locally. Partition by staff identity and venue. On return, recheck authenticated identity, current authorisation, table assignment, ticket version and quantity. Deduplicate by action ID and payload. Commit each independent result and stage transition together. A conflict stores both the reported action and observed state. Block dependent actions while allowing independent siblings to succeed.

If the original runner signs out, hide their pending work from the next user. A manager who takes over recovery on the same device explicitly imports the stranded report as a reconciliation case under their own authenticated session. Retain the original reporter and the resolving manager separately. The server cannot list a report that exists only on a disconnected device. Data lost before upload is a manual reconciliation case.

### Standalone feedback QR and intake (FB-01)

A random venue feedback code is stored only as a SHA-256 digest with an independent feedbackQrVersion, separate from the ordering QR and settings version. Issue or replace it in a venue-scoped transaction with an audit event containing no raw code. Store original guest text and optional contact, table and order fields only under the restricted sensitive subdocument. FB-01 did not ship a case read endpoint. FB-02 adds the restricted staff inbox. The transaction replays duplicate submission keys without storing a second case. For a new case, the transaction writes the active venue with the current feedback code digest before saving the case and notification job. A venue deactivation or code replacement that commits first prevents intake without consuming quota. It also enforces a per-venue cap of 60 new cases per minute using a short-lived counter document; no guest IP is stored by the intake handler. The feedback index migration creates the digest and reference constraints and removes expired counters via a TTL index. Legacy FB-01 cases remain not_queued until an authorised staff member queues an individual case.

### Staff invitation email (S03)

When enabled for the target environment and recipient at creation, the membership transaction saves a queued `invitationEmail` object with the invitation revision, configured sender, and HTTPS origin. It does not duplicate the recipient address or store a body. A second transaction rechecks administrator authority, the active venue and the same pending invitation revision before reserving the single provider attempt. No provider call occurs inside a transaction. Replays and uncertain outcomes never submit a second send for a claimed revision. The final state records provider acceptance, rejection or uncertainty; it does not grant access or imply mailbox delivery. No migration or feedback scheduler change is required.

### Feedback notifications (FB-02)

New submissions insert the case and one keyed feedback-email job atomically. The worker claims the job under a lease and stores the exact provider request and idempotency key before sending. It replays an uncertain result within a conservative 23-hour window using the same payload and key. A changed recipient or expired deduplication window requires manual review. Definitive provider rejection can be retried with current settings. The case remains visible if email fails or the worker is unavailable. The inbox has a venue-scoped attention view over unresolved failed or needs-review cases, with paging by received time and reference. Reapply the feedback indexes to add the attention-query index before rollout. A retry key is scoped to the venue and original case. Inbox lists and the attention view omit original text, table and order fields at query time. Only an authorised exact-reference lookup can project them for open cases; closed details use the reviewed summary. Guest email is never projected into the inbox, and the provider receives only a case reference and protected link.

### Feedback closure and restore

The separate feedback QR accepts anonymous or contactable submissions. Insert the case and notification job atomically. Resend uses the monitored address from venue settings. Email the case reference and restricted inbox link. On failure the manager can retry the same case.

When resolving, require a manager-reviewed anonymised summary. In one write set the resolution, time, resolving actor and summary, and unset the entire sensitive subdocument. Keep the category and case reference. Exclude free text and contact details from audit changes, retry payloads and logs. Record a minimal erasure marker keyed by case ID, available independently of the backup being restored. Reapply markers before restored data goes live. Set backup retention and recovery targets during go-live planning.

The S34 implementation defaults closure off. Release owners must provision a majority-written erasure ledger on a **different replica set outside the application backup/restore boundary**, set `FEEDBACK_ERASURE_LEDGER_URI` and set `FEEDBACK_ERASURE_LEDGER_VERIFIED=true` only after validating independence. The application rejects a ledger reporting the same replica-set name (or no replica-set name); operational verification of backup independence is still required. No local-database fallback exists. Reservation transitions a versioned case into `closing` and hides its report from the staff API. The ledger receives only venue ID, case ID and the erasure timestamp. After a successful ledger write the application transaction preserves the reviewed summary and strips the sensitive and pending subdocuments. After an interruption an authorised manager may resume it. Before ever restoring data to a reachable app, reapply this independent ledger and verify redaction in a restore drill. None of this removes the need for the privacy release sign-off.

## Contract and persistence rules

- **Reconfirmation.** Each order has a stable reference, current checkout revision and optional paid revision. Store immutable revision snapshots keyed by (orderId, revision). A new round creates a new order. A guest accepting a different price on an expired unpaid checkout creates a revision of the existing order. Compare expected revision and close/reconcile the prior attempt before replacing it.
- **Concurrent checkout.** Store attempt.revision and holdsCheckoutSlot. Create a partial unique index on orderId where holdsCheckoutSlot is true. Creating a pending attempt acquires the slot; an uncertain attempt retains it. A verified successful payment records the winning revision and paidAt once on the order. Close the slot atomically with the paid transition. Use the same timestamp on receipts, ticket snapshots and dashboard warnings. Condition every new attempt on the order still being unpaid.
- **Browser recovery.** guestSessions holds one unique cookie digest, expiry and revocation state. A session-to-order grant is unique on (sessionId, orderId). Issue independent single-order handoff grants with their own unique token digests. Resolving a link adds that order to the current browser session without replacing earlier round grants.
- **Pending refund decisions.** Maintain one mutable decision per cancellation with a unique cancellationId, suggested cents, version, state, decision actor/time and optional refundId or no-refund reason. Create awaiting_decision with the immutable cancellation. List it in manager payment details until a manager confirms a refund or closes with a reason. A losing concurrent decision gets a conflict. A failed provider refund remains linked for follow-up.
- **Restore erasures.** The feedback module owns an erasure ledger stored independently of the application backup restoration boundary. Store venueId, caseId and resolvedAt with a unique (venueId, caseId) key; omit personal fields and original text. Persist the marker durably before acknowledging closure; use an idempotent write and recover interrupted closure. During restore, purge sensitive fields on marked cases before enabling reads. If the latest anonymised summary cannot be recovered, retain a redacted closed record. The operations owner verifies marker coverage during restore drills.
- **Attribution.** Manager import preserves device ID, original action ID, reported actor and importing manager; resolving manager and resolution time are separate fields. A role or runner reassignment never rewrites historical attribution.

## Verification before pilot

- Pay twice at one table as independent diners. Recover each receipt on its authorised device and verify that a table QR exposes neither receipt.
- Open one payment link on two phones and verify one active attempt. Let an unpaid session expire, accept a changed price and verify the same order reference with a new revision.
- Deliver a duplicate successful Stripe event, interrupt dispatch, then retry. Reconcile purchased component quantities to one set of tickets.
- Cancel one preparing quantity while another device marks it ready. Verify one winning write and the losing client’s refresh prompt.
- Cancel the $5 drink, confirm the stage change before refund approval, retry the approval, and reconcile exactly 500 refunded cents.
- Change a runner to cook after their shift. Check that historical service actions retain their original role and new actions use current authorisation.
- Seat a new party, settle old help requests and verify the physical table retains its runner until reassigned.
- Replay independent offline actions, one dependent action and a conflicting cancellation. Check each result and verify manager recovery preserves both identities.
- Close a feedback case containing a phone number in free text. Inspect the case, email job and audit record; restore an isolated backup and verify erasure is reapplied.

Capacity, hosting budget, technical alert recipient, data location, retention periods and recovery targets remain decisions for go-live planning. This design creates no Atlas resources.

### Venue creation

Provisioning checks and locks the active source venue and Super Admin membership. One transaction creates the venue, tables, creator membership, creation audit event and retry record. Staff, QR tokens, menu and invitations are scoped to their original venue. Ordering starts paused.
