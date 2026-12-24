# Restaurant Solution — Phase 1 product requirements

**Dine-in service and feedback · Version 1.0 · 8 December 2026**  
**Delivery stage** In progress · **Pilot** One venue · **Operational sign-off** Venue manager

## Purpose and scope

A guest at a table can order, pay, receive dishes as they become ready, ask for help and leave feedback without creating an account. During the same service, cooks know what to prepare, runners know which dishes to deliver where, and the shift manager can identify a paid order that has stalled.

The baseline is the Phase 1 scope frozen on 4 December 2026, with subsequent decisions on staff-assisted payment, offline service, table ownership and feedback closure incorporated below. The pilot covers dine-in service in AUD with online card payment. Delivery, takeaway apps, screen advertising, video scheduling, a full POS, stock control and accounting integrations belong to later planning.

## How to track delivery

Each feature row has a stable ID and an observable acceptance check. Update its build status as work progresses. Use **Planned → In progress → In code review → Ready for QA → In QA → Done**. Ready for QA means review passed and a testable build is available. Done means the acceptance checks passed. Return a feature to In progress if it needs changes. Record blockers beside the current stage. Track deployment independently in **Pilot release** (— until released, then the release date). For a section summary, count Done rows against total rows.

For each feature push, include the affected ID and update its row and the matching entry in [the progress tracker](../PROJECT_PROGRESS.md). After QA, record the tested revision, result, evidence link and outstanding acceptance checks. If QA finishes after merge, push a follow-up tracking change to `develop`. Before reporting sign-off, verify on `develop` that the PRD row and project tracker both show Done for the signed-off scope, the completion count is current, and the QA evidence is linked. If a check depends on a future feature, record it in that feature’s acceptance row and cross-reference it from the sign-off.

**VEN-02 signed off on 11 December 2026.** Staff access and membership management passed functional QA at `b8ea925`, merged into `develop` in [PR #14](https://github.com/sabeenshrestha/restauant-solution/pull/14). Live checks covered role routing, venue isolation, two-tab account switching, role changes, deactivation and audit history. Verify runner restrictions again when the refund (PAY-05) and feedback (FB-04) endpoints ship. See the [QA evidence](../PROJECT_PROGRESS.md#staff-access-sign-off--11-december-2026).

## 1. Venue, tables and staff access

| ID | Feature | Acceptance check | Build status | Pilot release |
|---|---|---|---|---|
| VEN-01 | Configure venue | A super admin configures service hours, floors, tables, kitchen/bar stations and one feedback email recipient. Staff at the pilot venue see the configured destinations. | Done | — |
| VEN-02 | Individual staff access | Cooks and runners use individual credentials and see their permitted workspace on a device. Managers see only authorised venues. Super admins manage venue access. | Done | — |
| VEN-03 | Table ordering QR | Scanning the code for Upstairs Table 12 shows the correct venue, floor and table before checkout. The guest can browse without registering. | Done | — |
| VEN-04 | Transfer an order | A manager selects one order and corrects its destination. Kitchen, runner and manager views show the new table, the original table remains in history, and other orders at the old table stay there. | In progress | S29 moved one paid order, preserving the other Lhotse orders and original destination in audit. [22 December physical-device rehearsal](../PROJECT_PROGRESS.md#physical-device-service-rehearsal--22-december-2026); actual Manager role and two-Runner handover remain open. |
| VEN-05 | Audit sensitive actions | A manager can identify who changed a price or setting, cancelled a dish or authorised a refund, when they did it and what changed. Cancellation history includes the reason. | In progress | [S32 search, date filter and CSV passed earlier](../PROJECT_PROGRESS.md#venue-audit-verification). [22 December physical-device rehearsal](../PROJECT_PROGRESS.md#physical-device-service-rehearsal--22-december-2026) confirmed cancellation and offline resolution audit plus refund decisions with Super Admin; broader venue-manager acceptance remains open. |
| VEN-06 | Pause and resume orders | A manager pauses new ordering. An existing cart shows the pause before payment, while a paid guest can access confirmation and staff can finish service. Resuming admits new orders during service hours. | In progress | — |

**Venue creation extension.** An active Super Admin can add a separate venue from management, configure the initial settings and switch venues. The creator is its first Super Admin and ordering starts paused. This extension is tracked separately from the original configuration sign-off.

**VEN-01 signed off on 11 December 2026.** Live Auth0-backed QA passed in a disposable venue at `1b0f1bf`: save and reload, Manager read-only access and tab-return refresh, Cook and Runner destinations, venue isolation, stale-save protection and audit logging. The follow-up merged into `develop` at `7729866` in [PR #16](https://github.com/sabeenshrestha/restauant-solution/pull/16), and [GitHub checks passed](https://github.com/sabeenshrestha/restauant-solution/actions/runs/48709228038). This is feature sign-off, not pilot release. See the [QA evidence](../PROJECT_PROGRESS.md#venue-configuration-verification).

**VEN-03 implementation boundary.** The first milestone covers issuing, downloading and scanning a table QR, showing the right venue, floor and table without a sign-in, and rejecting replaced or retired codes. On 14 December 2026, the Android phone result confirmed the correct venue, floor and table without sign-in through a temporary HTTPS tunnel to the disposable QA build (`3daf1f3`). Issuance and replaced/retired code checks passed separately. MEN-01 publishing acceptance, guest checkout and payments remain separate. See the [QR QA record](../PROJECT_PROGRESS.md#table-ordering-qr-verification).

**Permissions.** The pilot roles are super admin, venue manager, cook and runner. Manager permissions include table transfers, assignments, cancellations, refunds, pausing orders and managing feedback. A super admin has managerial access for authorised venues. Expediter is a kitchen responsibility with a whole-order view. Guests access only their own orders. Staff-assisted submission uses an authorised staff login.

**VEN-05 implementation boundary.** Venue Managers and Super Admins have a read-only history for venue settings, staff access, feedback QR actions, menu publications with price changes and manual ordering pauses and resumes. It shows the actor, role at the time, event time and selected changes without exposing raw audit records. The read-only slice merged into develop in [PR #18](https://github.com/sabeenshrestha/restauant-solution/pull/18). Cancellation and refund events will be added once those workflows ship; full sign-off remains open.

**VEN-06 implementation boundary.** The Manager and Super Admin control and venue-local service-hour check are enforced by both Sandbox checkout paths. Finish sign-off by verifying on Preview that new checkouts stop while a confirmed payment can still reach the kitchen.

## 2. Menu and availability

| ID | Feature | Acceptance check | Build status | Pilot release |
|---|---|---|---|---|
| MEN-01 | Publish the menu | Guests and assisting staff can browse categories, photos, descriptions, prices, dietary and allergen information. A timed menu is offered during its configured availability window. | Done | [Hosted Preview sign-off](../PROJECT_PROGRESS.md#publish-menu-verification). |
| MEN-02 | Configure choices and deals | A guest selects size, required choices, extras and quantities. Missing required choices prevent checkout. A deal displays its contents and price and retains each component’s preparation station. | In progress | Guest cart supports fixed deals, dish choices and extras. Deal variants and purchase snapshots remain. |
| MEN-03 | Change availability and price | Marking an item or modifier sold out updates both ordering paths. A changed price or sold-out choice in a cart is identified before payment. The rest of the cart is preserved and the guest confirms the revised total. | In progress | Published dish and option sell-outs can be changed separately from drafts. Guest/assisted reads and cart revalidation use the new revision; hosted QA remains. |

## 3. Guest ordering and checkout

| ID | Feature | Acceptance check | Build status | Pilot release |
|---|---|---|---|---|
| ORD-01 | Guest cart and submission | A guest can edit quantities and modifiers, see the final AUD amount and destination, then submit on their own phone. An offline cart can be retained until connectivity returns for checkout. | In progress | Cart first; server validation and submission are separate. |
| ORD-02 | Independent diners and rounds | Two guests at Table 12 pay independently. Another round creates a separate reference and receipt at the same table. Paid-order corrections go through staff. | Ready for QA | [22 December physical-device rehearsal](../PROJECT_PROGRESS.md#physical-device-service-rehearsal--22-december-2026): two independent phone/Mac purchases at Lhotse, mutual receipt denial, separate phone second-round receipt. Full T01 assisted link, lost-return/replay and pilot release remain separate. |
| ORD-03 | Staff-assisted submission | Staff enter and submit the order on their own device. The guest uses an order-specific payment link on their phone, sees the table and total, and pays without resubmitting the order. Both paths refer to the same order. | In progress | S18 staff handoff, physical-phone Sandbox checkout and one kitchen ticket passed on protected Preview. [S18 targeted technical QA passed](../PROJECT_PROGRESS.md#s18-responsive-preview-qa--22-december-2026): Runner/Manager desktop, 390px/768px visual checks, unpaid link cancellation, changed-cart and service-unavailable recovery. [Checkout privacy and staff issuer status passed](../PROJECT_PROGRESS.md#security-hardening-hosted-qa--22-december-2026): phone claimed a one-time assisted link; staff verified the paid bill and one kitchen ticket; competing browser denied. Physical integrated pilot service and live acceptance remain open. |
| ORD-04 | Checkout during a service change | Recheck hours, ordering pause, price and availability before payment. If a pause or sell-out occurs after payment starts and payment succeeds, keep the paid order. Route an unfulfillable dish through cancellation and refund handling. | In progress | Both Sandbox paths recheck before Stripe. A paid order retains its original total; unavailable quantities go to cancellation and refund review. Protected Preview service-change QA and pilot acceptance are open. |

## 4. Payments, receipts and refunds

| ID | Feature | Acceptance check | Build status | Pilot release |
|---|---|---|---|---|
| PAY-01 | Confirm payment before dispatch | Online card payment has a pending, successful or failed outcome independent of food status. Only confirmed success releases the order. Duplicate success notifications produce one paid order and one dispatch per preparable quantity. | In progress | [Hosted Sandbox webhook-only dispatch, replay and held payment passed](../PROJECT_PROGRESS.md#hosted-webhook-and-held-payment-qa--21-december-2026). Full service reconciliation, release-candidate regression and live payments are not signed off. |
| PAY-02 | Recover an interrupted payment | After Wi-Fi drops or checkout closes, reopening on the same device recovers the original reference. Show “Checking payment” while uncertain. Allow another attempt after confirmed failure. A staff member can look up an unresolved transaction. | In progress | [Protected Preview passed decline/resume and one successful replacement payment on the original reference after confirmed unpaid expiry](../PROJECT_PROGRESS.md#sandbox-payment-qa). [Checkout quota/recovery passed](../PROJECT_PROGRESS.md#security-hardening-hosted-qa--22-december-2026): excessive status checks blocked, original reference resumed after reset. Multi-device rehearsal and live acceptance remain open. |
| PAY-03 | Receipt and lookup | The guest opens their receipt from confirmation without providing an email. Staff can search by reference or by table and approximate time. Another diner scanning the table QR cannot see that receipt. | In progress | [22 December physical-device rehearsal](../PROJECT_PROGRESS.md#physical-device-service-rehearsal--22-december-2026): private receipt isolation and second-round refund update verified on physical phone; broader staff lookup, full-refund receipt and live acceptance remain open. |
| PAY-04 | Cancel unserved quantities | A manager selects the quantity and records a reason. Station and runner views receive the change. The cancelled quantity leaves the outstanding count immediately, including while a refund is pending. | In progress | [22 December physical-device rehearsal](../PROJECT_PROGRESS.md#physical-device-service-rehearsal--22-december-2026): one served and one cancelled Lassi, and one cancelled Momo retained after Runner reconnect. No automatic refund; zero outstanding on both orders. Manager-role and online race checks remain. |
| PAY-05 | Full or partial refund | An authorised manager sees the proposed amount before confirming online. A cancelled quantity defaults to its paid amount. A refund for a served dish preserves its served history. The receipt and staff record show pending, completed or follow-up-needed outcomes. Retrying must not refund twice. Verify the refund endpoint denies a runner. | In progress | [22 December physical-device rehearsal](../PROJECT_PROGRESS.md#physical-device-service-rehearsal--22-december-2026): Stripe Sandbox verified one A$14 full and one A$7.50 partial refund; original phone receipt shows A$15 paid, A$7.50 refunded/net. Full-refund phone receipt, failure/ambiguity and live acceptance remain open. |

## 5. Kitchen preparation

Technical build status: **1 of 5 Done**. Pilot release is tracked separately.

| ID | Feature | Acceptance check | Build status | Pilot release |
|---|---|---|---|---|
| KIT-01 | Route paid items | Each preparable item has a station before sale. A paid burger-and-drink deal produces the correct grill and bar work, with quantities, modifiers, notes, table, reference and waiting time. | In progress | [Protected Preview Sandbox evidence](../PROJECT_PROGRESS.md#independent-diners-and-station-routing): one paid deal split correctly across Kitchen and Bar. The Cook board confirmed the reference, table, waiting time and quantities. [Paid Cook modifier and note passed on protected Preview](../PROJECT_PROGRESS.md#k08-paid-cook-ticket-qa--22-december-2026). The hosted webhook-only PAY-01 check passed separately. Full service rehearsal remains open. |
| KIT-02 | Progress by dish quantity | The cook acknowledges receipt, starts preparation and marks quantities ready independently. One of three identical mains can become ready while two continue cooking. Station acknowledgement is visible before preparation starts. | In progress | S19 online board; paid-dispatch acceptance remains. |
| KIT-03 | Expedite a whole order | The expediter can locate one order and see progress across all its stations. The bar can release a drink while the kitchen prepares the main. | In progress | S20 read-only management view; existing Cook and Runner boards retain their actions. |
| KIT-04 | Record offline work | A disconnected cook or runner sees Offline, the last sync time and cached open tickets. A progress action on an existing ticket shows Waiting to sync and survives closing and reopening the app. Payments and refunds require connectivity. | Done | — ([S24 technical QA](../PROJECT_PROGRESS.md#kit-04--s24-offline-work-verification); no pilot release.) |
| KIT-05 | Reconnect and reconcile | Reconnection restores outstanding tickets and submits pending actions automatically. Repeated sync counts an action once. If an offline delivery conflicts with a cancellation, preserve both reported actions for manager reconciliation and prevent double-counting. Staff can coordinate manually during a prolonged outage. | In progress | [S25 Cook transfer-conflict and earlier Manager cancellation-conflict passed on Preview](../PROJECT_PROGRESS.md#kit-05--s25-conflict-review-verification). [22 December physical-device rehearsal](../PROJECT_PROGRESS.md#physical-device-service-rehearsal--22-december-2026): physical Runner reported delivery offline, Super Admin retained 1 cancelled / 0 served, retry did not duplicate. Remaining offline acceptance and pilot QA are separate. |

## 6. Runner delivery and table help

| ID | Feature | Acceptance check | Build status | Pilot release |
|---|---|---|---|---|
| RUN-01 | Assign or hand over a table | Any signed-in runner can serve an unassigned table. For an assigned table the designated runner records food delivery. A manager can reassign it during a break. The incoming runner sees outstanding dishes. | In progress | — |
| RUN-02 | Deliver partial quantities | The runner sees the ready quantity, outstanding items and destination. Serving two ready mains reduces the outstanding count by two. A third main still cooking remains visible. | In progress | [22 December physical-device rehearsal](../PROJECT_PROGRESS.md#physical-device-service-rehearsal--22-december-2026): one split-station order delivered as 2 Momo + 1 Lassi after transfer; one Lassi served and one cancelled on another bill. Exact mixed-stage K03 and handover still open. |
| RUN-03 | Simultaneous actions | If a runner serves the last ready dish while a manager cancels it online, accept the first valid action and show the resulting state to the other person. Each quantity has one current stage. | In progress | [22 December physical-device rehearsal](../PROJECT_PROGRESS.md#physical-device-service-rehearsal--22-december-2026): physical Runner replay lost to the saved cancellation; no duplicate server delivery. Simultaneous online race remains open. |
| RUN-04 | Request and claim help | A guest can request water, clearing or help before ordering or after payment. The floor team sees table and request time. One staff member claims and completes the request, and open requests stay visible to the manager. Any staff member can fulfil water requests, including at an assigned table. | In progress | S16/S23 support all three request types. [Physical-phone clearing and general-help requests and independent Runner completion passed](../PROJECT_PROGRESS.md#run-04-physical-phone-floor-help-qa--22-december-2026); prior water QA passed. Full H01/H02 candidate rehearsal, post-payment and retry/concurrent-claim checks remain. |

**RUN-01 implementation boundary.** Managers and Super Admins can assign, hand over or clear active tables. Runner workspace shows whether a table is theirs, unassigned or assigned to someone else. The actual outstanding dishes and delivery authority still need to be verified when the live queue and delivery actions ship. Do not sign off RUN-01 on assignment UI alone.

## 7. Manager’s live kitchen queue dashboard

| ID | Feature | Acceptance check | Build status | Pilot release |
|---|---|---|---|---|
| QUE-01 | Active orders and stage filters | Show one row per active paid order with table, reference, waiting time and quantities by stage. For each filter show distinct order count and dish quantity. An order can appear across filters and counts once in All active orders. | Ready for QA | S26 automated split-stage distinct-order tests and hosted filter QA passed previously. [22 December physical-device rehearsal](../PROJECT_PROGRESS.md#physical-device-service-rehearsal--22-december-2026) confirmed each paid order remained independent and left the queue at zero outstanding. Full stage-filter/fixture counts remain open. |
| QUE-02 | Outstanding quantities | Three mains with two ready and one cooking yield one active order and three outstanding dishes. Serving the two ready leaves one. For three identical mains with one served, one cooking and one cancelled, outstanding equals one even if the refund is pending. | Ready for QA | S26 hosted and automated count checks plus [22 December physical-device rehearsal](../PROJECT_PROGRESS.md#physical-device-service-rehearsal--22-december-2026): served and cancelled units reached zero outstanding per four new orders; exact three-to-one mixed-stage fixture and pilot release remain separate. |
| QUE-03 | Timely ready updates | On connected devices, runner and manager views show a newly ready quantity within 30 seconds of the kitchen recording readiness. Measure both views during pilot testing. | In progress | [22 December physical-device rehearsal](../PROJECT_PROGRESS.md#physical-device-service-rehearsal--22-december-2026): tester reported 25 seconds for both Runner and Manager visibility after Cook ready, within target. Independently timed foreground normal/peak repetitions remain open. |
| QUE-04 | Detect stalled tickets | Display station connection state and last update. Flag a paid ticket still awaiting acknowledgement after the venue’s configured two or five minutes (two by default) for shift-manager follow-up. After reconnection the cook sees one ticket and the guest keeps the original reference. | In progress | S27 detail, configurable warning and explicit Cook station check-ins; hosted paid-work reconnect QA and follow-up tools remain. |

| Filter | Quantity included |
|---|---|
| Yet to be sent | Paid and awaiting dispatch |
| Sent to kitchen | Dispatched and awaiting preparation, with acknowledgement shown separately |
| In preparation | Started and awaiting readiness |
| Out of kitchen | Ready and awaiting service |
| All active orders | Union of orders with quantities in any of the four stages |

Outstanding dish quantity is the sum of the four stages. Count each preparable unit once. For a deal routed to two stations, count its preparable components once each and exclude the priced deal header. Served and cancelled units leave the active queue.

## 8. Feedback and follow-up

| ID | Feature | Acceptance check | Build status | Pilot release |
|---|---|---|---|---|
| FB-01 | Separate feedback QR | Guests can scan the venue feedback QR and report food or service complaints, suggestions or compliments anonymously. Contact, table and order details are optional. Guests needing immediate help are directed to staff until RUN-04 adds digital service requests. | Done | — |
| FB-02 | Save case and notify | A saved submission gets a reference, including anonymous submissions. Email the configured recipient. If email fails, retain the case in the manager inbox, expose the failure and allow notification retry against the same case. | Done | — |
| FB-03 | Assign and resolve | Cases move from New to Assigned to Resolved. Assigned identifies a responsible person. The manager can locate a case by its reference and follow up personally when contact details were supplied. | In progress | S33/S34 assignment and guarded closure built; contact follow-up remains. |
| FB-04 | Close and anonymise | Only the venue manager and authorised higher roles can view guest contact details while open. Verify the feedback endpoint withholds contact details from a runner. On resolution remove guest contact details and retain anonymised case history. Verify closure using a case with identifying details in free text as well as contact fields. Notification emails can direct staff to the restricted inbox without copying guest contact details. | In progress | Guarded purge built; [synthetic restore using an independent hosted ledger passed](../PROJECT_PROGRESS.md#fb-04-hosted-ledger-restore-rehearsal--22-december-2026). Managed backup recovery, hosted restricted follow-up verification and privacy approval remain open; live intake stays off. |

**FB-01 implementation boundary.** The separate QR and guest form can be tested with synthetic data. Guests without a sign-in can submit four feedback types, with optional email, table and order details. The original FB-01 rollout saved feedback without sending email or displaying a case reference. FB-02 adds the manager inbox, visible reference and notifications; RUN-04 adds the digital help handoff. Until then, the form directs guests needing immediate help to speak to staff. Connected Chrome verified the anonymous flow and QR replacement. [PR #17](https://github.com/sabeenshrestha/restauant-solution/pull/17) merged into develop with the flag disabled by default. The phone-camera scan and anonymous submission passed in the temporary HTTPS test venue on 11 December 2026. FB-01 is signed off, not released. Keep the QR disabled outside the test environment.


**FB-02 implementation boundary.** Guests see a case reference after intake. Venue Managers and Super Admins can find it in Management → Feedback inbox and retry failed notifications. Email contains only the reference and protected inbox link. Guest email fields are not shown until the privacy lifecycle ships in FB-04. Failure and retry passed in isolated QA. On 14 December 2026, a physical QR scan, real synthetic Resend delivery and the exact protected case link passed in the hosted Preview. See the [QA evidence](../PROJECT_PROGRESS.md#feedback-inbox-verification). This is technical sign-off only: public intake stays off until FB-04 and production delivery checks are complete.

## Handoffs for system design

These are logical responsibilities. System design can choose how to implement or combine them.

| Trigger and actor | Record affected | Receiving actor or workspace | Trace |
|---|---|---|---|
| Guest submits a cart or staff submit an assisted order | Order reference, table, line quantities, agreed total and payment attempt | Guest checkout or guest payment link | ORD-01–04, PAY-01 |
| Payment provider confirms the outcome | Payment and original order | Guest confirmation, staff lookup, paid-item dispatch | PAY-01–03, KIT-01 |
| Station acknowledges, starts or releases quantities | Station ticket and dish stage | Expediter, runner, dashboard | KIT-02–03, QUE-01–04 |
| Runner serves, manager transfers or manager cancels | Served quantity, order destination or cancellation history | Relevant runner, station and dashboard, plus refund workflow when applicable | VEN-04, RUN-01–03, PAY-04–05 |
| Disconnected staff device reconnects | Pending action, staff identity, affected ticket and sync outcome | Staff device and manager conflict view | KIT-04–05 |
| Guest requests immediate help | Table service request and assigned responder | Floor team and manager | RUN-04 |
| Guest submits feedback | Case reference, optional contact and notification outcome | Guest, restricted inbox and designated email recipient | FB-01–04 |

## Pilot acceptance and sign-off

**Candidate tested in the 22 December protected Preview rehearsal:** [develop at `efcc0a6`](https://github.com/sabeenshrestha/restauant-solution/commit/efcc0a6cd28ebb35393fb5b0a46587a133d62982). This is the engineering QA candidate, not a Production release or venue-manager approval. The [hosted webhook and held-payment evidence](../PROJECT_PROGRESS.md#hosted-webhook-and-held-payment-qa--21-december-2026) applies to the reviewed PR #124 head and is carried forward to the merge candidate. The targeted cases below and the full pilot rehearsal and release gates remain separate.

The venue manager runs a simulated service using guest phones, a display per active station, a runner phone or tablet and a manager tablet or laptop. Record the observed result and feature IDs for each run.

1. **Table 12 service.** Two diners pay independently. Staff submit another round and a guest pays by link. Interrupt one confirmation, refresh and replay a success notification. Reconcile receipts, original references and station tickets.
2. **Split delivery.** Route drinks and mains to separate stations. Serve drinks first, transfer one order, hand over its table and deliver the remaining items. Verify quantities, destination and staff identity.
3. **Busy service.** Change a cart price, sell out a modifier and pause checkout with another payment already in flight. Verify revised totals, continued service for paid orders, cancellation and refund outcomes.
4. **Outage and race.** Disconnect a station before acknowledgement. Verify the two-minute alert, record runner work offline, reopen the device and reconnect twice. Resolve a conflicting cancellation. Reconcile final quantities and refunds.
5. **Guest help and feedback.** Request water at an assigned table and have another staff member deliver it. Submit anonymous feedback during an email failure, retry notification and resolve the case. Repeat closure with contact details and verify anonymisation.
6. **Manager sign-off.** Check the 30-second connected update target and reconcile paid orders, outstanding dishes, cancellations and refunds at the end of service. Record outstanding defects and the venue manager’s release decision separately from feature build status.

## Cross-cutting security acceptance

The [OWASP security requirements and evidence register](SYSTEM_DESIGN.md#application-security-and-commercial-release-checks-owasp) apply across Phase One. As of 22 December 2026, required CI security checks, browser security headers, staff session revocation/inactivity enforcement, guest checkout ownership and durable checkout quotas have merged into develop. The [targeted protected Preview verification](../PROJECT_PROGRESS.md#security-hardening-hosted-qa--22-december-2026) passed for the reviewed changes; these are technical controls, not a pilot release or commercial security sign-off. VEN-02, ORD-03 and PAY-02 retain their existing feature acceptance and pilot boundaries. A [scoped Auth0 authenticator trial](../PROJECT_PROGRESS.md#scoped-auth0-mfa-trial--22-december-2026) passed positive and negative MFA enforcement on protected Preview and was rolled back. Before commercial release, approve the ongoing MFA plan and staff rollout/recovery, global session revocation, the remaining ASVS Level 2 requirements and independent assessment, monitoring/incident response, operational recovery and separately approved live payment and feedback privacy. Live feedback remains off until the privacy owner approves operational restore and erasure.

As of 23 December 2026, [#149](https://github.com/sabeenshrestha/restauant-solution/pull/149) is merged at `198263e`: protected Preview demonstrated assisted-link claim throttling and redacted successful staff sign-in; all post-merge checks passed. The private ASVS 5.0.0 Level 2 register maps all 253 L1/L2 requirements against that develop baseline. The [23 December verification round](../PROJECT_PROGRESS.md#security-verification-round--23-december-2026) records targeted local tests and the scoped assisted workspace change proposed in #151; full Mongo-backed role/object and protected hosted authorization matrices, physical shared-tablet retention and independent DAST remain pending. Keep pilot and commercial sign-off open.

## Provisional and deferred decisions

- **Pilot capacity is provisional.** Record table count, active kitchen/bar stations and simultaneous active orders with the pilot venue before load testing. No numerical capacity commitment has been made.
- **Saved-photo QR reuse is deferred.** Revisit whether a table QR needs proof that the diner is physically present. The approved checkout flow confirms the displayed venue, floor and table.
- **Payment scope assumptions.** Online card payment in AUD and the guest payment link are the pilot paths. Wallets, tips and surcharges have no separate launch requirement. Provider choice, link delivery mechanism and implementation stack belong to system design.
