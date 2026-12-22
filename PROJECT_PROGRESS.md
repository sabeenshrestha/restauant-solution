# Phase 1 project progress

**Sandbox Stripe-to-kitchen (PAY-01/KIT-01):** [Hosted webhook-only dispatch, duplicate replay and paid held-order recovery passed](#hosted-webhook-and-held-payment-qa--21-december-2026). Wider routing, the integrated pilot rehearsal and live payments are still open.

**S14 Payment return and recovery:** [Preview confirmed the original Sandbox bill on return and reopen](#sandbox-payment-qa) without a second payment. An unconfirmed outcome stays at Checking payment; an open checkout can resume. Hosted same-session decline recovery and a successful replacement after confirmed unpaid expiry passed; the original bill kept its reference.

**S13 Guest payment handoff:** [Protected Preview successfully handed off to Stripe Sandbox](#sandbox-payment-qa). Test checkout uses `GUEST_CHECKOUT_TEST_ENABLED=true`, a Sandbox server key in `STRIPE_CHECKOUT_TEST_KEY`, matching `STAFF_APP_URL`, and isolated Preview MongoDB. Production is separate.

Updated 16 December 2026. The planning baseline is main at eb66486. That revision contains the five planning documents under DOC. Feature statuses mirror [the Phase 1 PRD](DOC/PRD.md). This tracker records the QA evidence and remaining acceptance work for each active feature. For the full history of bugs fixed by each PR, see the [pull request fix history](DOC/PR_FIX_HISTORY.md). Update that ledger after each merge with the symptom, fix and verification.

S03 directory refresh (16 December) — Compared the desktop profile and staff list with the Stitch primary design. Verified the synthetic Super Admin view at desktop, tablet and phone widths. Frontend and MongoDB tests cover direct deactivation, permissions and venue-scoped activity. Venue staff names now support invitations and versioned corrections. Ticket history shows recorded references. Verified clock-in, clock-out and name persistence in the isolated browser preview. Duplicate clock-ins, stale edits, cross-venue denial and preserving runner assignments are covered by regression tests.

| PRD task | Status | Built and verified | Remaining |
| --- | --- | --- | --- |
| VEN-01 · Configure venue | Done | Live Auth0 QA verified save and reload, automatic Manager refresh, four roles, isolation, conflicts and audit history. | Signed off; pilot release tracked separately. |
| VEN-02 · Individual staff access | Done | Hosted staff sign-in, server session, venue selection, role-based workspace entry, denied access and account switching. The merged directory adds the staff directory, verified-email invitations, role changes, deactivation and audit records. | Staff access and membership management signed off. Verify runner restrictions when refund and feedback endpoints ship. |
| VEN-03 · Table ordering QR | Done | Issuance and rotation passed. The Android phone opened QA Bistro, Upstairs, Table 12 without sign-in through the temporary guest-only HTTPS tunnel. | Technical QA signed off. MEN-01 publishing and pilot release are separate. |
| MEN-01 · Publish the menu | Done | Hosted Preview verified Manager publishing, guest and staff schedule visibility, photos and the published price on a physical phone. | Technical sign-off only; no pilot release. |
| MEN-02 · Configure choices and deals | In progress | Guest dish choices and fixed deals in the table cart; station and component shares stay private. Cart review detects changed contents. | Deal variants, component modifier shares and checkout snapshots remain. |
| MEN-03 · Change availability and price | In progress | Managers can change published dish and option availability without publishing drafts. The new revision is audited and revalidated by guest and staff ordering. | Verify cross-device behaviour and cart recovery on protected Preview; pilot sign-off remains. |
| ORD-01 · Guest cart and submission | In progress | Stitch S11 cart with table confirmation, editable quantities and local notes, AUD summary, and empty/offline/paused states. S12 checks prices, availability and service state server-side, shows changed and unchanged lines with old/new totals, and applies a proposal only after explicit guest confirmation. | Transactional submission and payment handoff are not implemented. |
| ORD-02 · Independent diners and rounds | Ready for QA | [Protected Preview Sandbox](#independent-diners-and-station-routing) verified separate payments and private receipts at one table and a second round with a separate reference. | Record acceptance separately from pilot release. |
| ORD-03 · S18 staff-assisted submission | In progress | Preview Sandbox handoff creates an order-specific payment link. Staff and guest agree when an unopened link expires; a started payment remains recoverable. | Protected Preview phone checkout, kitchen dispatch and Stitch comparison remain open. |
| ORD-04 · Checkout during a service change | In progress | Guest and assisted Sandbox attempts revalidate before Stripe; verified payments keep their original totals and route unavailable quantities to S30/S31 review. | Run the protected Preview service-change scenario. Refund execution remains PAY-05. |
| FB-01 · Separate feedback QR | Done | The physical phone-camera scan opened the HTTPS test venue; the guest saw confirmation and the submission was verified in the disposable database. S17 adds inline validation, optional identifiers, and a copyable case reference; table help remains in-person. | Feedback disabled by default. No pilot release. FB-02, FB-04 and RUN-04 remain separate. |
| FB-02 · Save case and notify | Done | Hosted Preview QR scan, saved case, real Resend inbox delivery and exact protected case link passed on 14 December 2026. | Technical sign-off only. Public feedback remains off pending FB-04; no pilot release. |
| FB-03 · Assign and resolve feedback | In progress | S33 status and recovery views; S34 versioned case assignment to an active venue Manager or Super Admin and a manager-reviewed closure flow. | Guest contact access, outreach logging and pilot sign-off remain separate. |
| FB-04 · Close and anonymise feedback | In progress | Closure writes a durable erasure marker outside the application database before removing the original sensitive subdocument; failed closures can resume. | Provision and verify the independent backup boundary, run a restore drill, and obtain privacy sign-off. Live intake stays off. |
| RUN-03 · Simultaneous cancellation and delivery | In progress | S30 and Runner delivery share ticket-version guards; one action wins and stale controls refresh. | Verify on protected Preview and in the paid-order pilot. |
| KIT-04 · S24 record offline staff work | Done | [Protected Preview technical QA](#kit-04--s24-offline-work-verification): Cook replay and a Runner action surviving tab close and reopening online, applied once. | Physical-device pilot QA remains separate. No pilot release. |
| KIT-05 · S24 replay and exceptions | In progress | [S25 Manager review](#kit-05--s25-conflict-review-verification) passed on Preview for a Cook action that conflicted with an order transfer. Replay deduplicates actions and records conflicts and blocked dependencies. | The hosted cancellation-conflict scenario passed. Other offline acceptance and pilot QA remain separate. |
| PAY-05 · S31 refund decisions and history | In progress | Manager approvals for verified Preview payments now reserve, submit and reconcile in Stripe Sandbox; S31 and S15 show outcomes. | Protected Preview partial refund and receipt update passed. Manual payouts and Production remain open. |
| PAY-04 · S30 cancel unserved quantities | In progress | Manager cancellation, conflict review, queue updates, audit history and awaiting-refund-decision record. | Hosted QA and live paid-order pilot remain; S31 handles financial resolution. |
| PAY-01 · Confirm payment before dispatch | In progress | [Sandbox handoff and return-triggered dispatch](#sandbox-payment-qa) produced one ticket without duplication on reload. | [Hosted webhook-only dispatch and duplicate replay passed](#hosted-webhook-and-held-payment-qa--21-december-2026). Wider payment/dispatch acceptance and live payments remain open. |
| PAY-02 · Recover an interrupted payment | In progress | [S14 confirmed and reopened the original Sandbox bill](#sandbox-payment-qa) without another payment. | Protected Preview verified same-session decline recovery and one paid replacement on the original reference after confirmed unpaid expiry. Multi-device rehearsal and live acceptance remain open. |
| PAY-03 · S28 staff order lookup and S15 guest receipt | In progress | Staff lookup plus an isolated S15 Sandbox paid receipt for the checkout browser and a separate new-round cart. | Protected Preview showed the confirmed partial refund and updated net paid. Production and confirmed GST remain open. |
| VEN-04 · Transfer one order | In progress | S29 moves one active paid order, retains its original table, refreshes role queues and logs before/after destinations. | Verify on protected Preview and in genuine paid-order pilot QA. |
| VEN-05 · Audit sensitive actions | In progress | Scoped settings, staff, QR, menu, ordering and assignment history. [S32 Preview QA](#venue-audit-verification) passed search, one-day venue-local filtering and filtered CSV export. | S32 evidence is narrower than VEN-05 acceptance. Verify remaining sensitive events, including cancellation reasons and refund authorisation. |
| VEN-06 · Pause and resume orders | In progress | Both Sandbox checkout paths enforce Manager pause and venue-local service hours before Stripe. In-flight confirmed payments keep the paid order. | Verify a paused Stripe checkout and continued paid service on protected Preview. |
| RUN-01 · Assign or hand over a table | In progress | S22 shows outstanding work before confirmation. S21 checks the effective assignment, its revision and the current order destination before accepting delivery. | Pilot QA after paid dispatch is wired. |
| QUE-01 · Active orders and stage filters | Ready for QA | S26 groups paid components once per order across pages, with distinct orders and quantities by stage. Added regression coverage for switching filters on a split-stage deal. | Confirm the examples on protected Preview before marking Done. |
| QUE-02 · Outstanding quantities | Ready for QA | Each S26 card shows its outstanding dish total across all stages. Added board regression coverage for serving and cancellation, plus a disposable MongoDB case where one served and one cancelled leaves one cooking while the refund decision is open. | Confirm the same counts during protected Preview service; pilot release is separate. |
| QUE-03 · Live ready updates | In progress | S21 Runner can filter to assigned or unassigned tables with ready work, while S26 shows ready counts. Automated testing exercises the 10-second polling cadence on independent Runner and Manager stores. | Measure Cook-to-Runner and Cook-to-Manager timing on protected Preview and in pilot. |
| QUE-04 · Stalled ticket detail | In progress | S27 opens individual flagged tickets and follows kitchen acknowledgement. Venue Settings → Stations offers a two- or five-minute warning (default two). | Cook station check-ins show their last update in the Manager queue and detail. Manual contact and live paid-order pilot QA remain separate. |
| KIT-03 · Whole-order expediter | In progress | Manager and Super Admin can open a paid order by reference and compare station progress without modifying it. | Hosted paid-order QA remains. |
| KIT-01 · Route paid items | In progress | [Protected Preview Sandbox](#independent-diners-and-station-routing) routed one deal to Kitchen and Bar with the correct quantities. A verified payment without a valid route stayed visible to management without station tickets. | Cook confirmed table, reference and waiting time. [Paid Cook modifier and note passed](#k08-paid-cook-ticket-qa--22-december-2026). Hosted webhook-only dispatch passed under PAY-01; full rehearsal remains open. |
| KIT-02 · Progress by dish quantity | In progress | S19 online paid station board supports acknowledgement, partial starting and partial ready quantities. S26 shows stage counts and overdue acknowledgement. | Payment-triggered dispatch, heartbeat and offline action replay remain separate. |
| RUN-04 · Request and claim table help | In progress | S16 guest water, clearing and other help requests and S23 staff claim/completion with Manager visibility. All three can be outstanding at the same table and are completed separately. Water passed hosted Chrome QA; all three floor request indexes are installed in Preview. | Hosted clearing and general help QA and physical-phone scanning remain before pilot use. Apply the same indexes to Production before pilot use there. |
| RUN-02 · Deliver partial quantities | In progress | S21 serves a partial ready quantity while preparing work stays visible. | Pilot QA after paid dispatch is wired; cancellation writes are separate. |

**S03 invitation delivery.** New invites can automatically email the staff sign-in link after the pending membership is saved. Delivery is disabled until configured separately in each deployment; Preview is restricted to a nominated test inbox. No password or access token is emailed. Existing invitations are not mailed retroactively, and failed delivery does not grant or remove access.

## Hosted webhook and held-payment QA · 21 December 2026

**Prior protected Preview QA candidate (21 December):** [develop at `746140e`](https://github.com/sabeenshrestha/restauant-solution/commit/746140ee3c0e778d26a7ac29ea7bb88264d20d80). [PR #124](https://github.com/sabeenshrestha/restauant-solution/pull/124) was tested at `5c257a7d8f3b1451094ba014f69b3dfcdbbc79f7`, then merged into develop. This is technical evidence, not approval to take live payments or start the pilot.

- **PAY-01 / P09 passed:** Lhotse order `ORD-EB84AFF3` (A$14, one Vegetable Momo) used an inert return page that cannot verify or dispatch payment. The signed Stripe Sandbox delivery returned HTTP 200 (`acknowledged`); the Runner board showed one paid order sent to Hosted QA Kitchen. One genuine replay also returned 200 and did not duplicate the order.
- **PAY-01 / KIT-01 / P11 passed:** Lhotse order `ORD-7566406E` (A$4, one Plain Naan) opened Checkout with a temporary station route. Before payment, the dish was restored to Unassigned (menu revision 47) and the temporary station was removed. The signed delivery returned 200 and the inert page performed no confirmation. The Manager saw one paid order held for dispatch and one open A$4 refund decision, with no kitchen ticket or automatic refund.
- **Restored after testing:** The shared Preview returned to its prior develop deployment and the branch's QA order switch was disabled. No Production changes or real money.

**Targeted Preview checks still to run:** P03 already passed on protected #110 Preview; rerun as part of candidate regression. K08 paid Cook modifier and note passed on 22 December (below). For new evidence, run RUN-04 physical phone clearing and general help and P10 S18 phone and tablet layout. Record the exact deployed build and outcome. Keep the full-device rehearsal, financial reconciliation, live payment and Production approvals, and FB-03/04 privacy sign-off open.

## K08 paid Cook ticket QA · 22 December 2026

- Protected develop Preview application candidate [`5c37b79`](https://github.com/sabeenshrestha/restauant-solution/commit/5c37b79b47fa0a0f2cc9596aad97ce3a828a11ec) contains [PR #126](https://github.com/sabeenshrestha/restauant-solution/pull/126). Guest QR Lhotse order `ORD-AA8F8A15`: one Plain Naan, size Large (+A$1), Extra butter (+A$0.50), note `No garnish (K08 QA)`, A$5.50 total. One Sandbox payment; paid confirmation and private receipt verified. Receipt shows the choices and not the note.
- Signed-in Cook screenshot supplied by Sabeen confirms Paid, one Plain Naan, Hosted QA Kitchen, Lhotse, order reference, waiting time, both choices and exact preparation note. The earlier split-dish and expediter check is separate evidence (`ORD-739072BE`, below), not a fresh combined run on this candidate. Hosted Runner note redaction was not rerun; #126 regression covers it. KIT-01 remains In progress for integrated pilot rehearsal.
- Temporary Plain Naan options and routing published at revision 48 and restored to original Unassigned/no choices at revision 49. No real money or Production changes.

## Sandbox payment QA

**Protected Preview, 17 December 2026 (Sydney).**

- **S13 handoff:** One A$16.00 payment completed in Stripe Sandbox and showed Succeeded in Stripe. The guest returned to the app. This exercised [PR #94](https://github.com/sabeenshrestha/restauant-solution/pull/94) and the Stripe compatibility update [PR #95](https://github.com/sabeenshrestha/restauant-solution/pull/95) at `35188b2`.
- **S14 confirmation:** After [PR #97](https://github.com/sabeenshrestha/restauant-solution/pull/97) at `47144c4`, the original A$16.00 bill showed Payment Confirmed and stayed confirmed on reopen. No second payment was submitted for that bill.
- **Sandbox dispatch:** On [PR #98](https://github.com/sabeenshrestha/restauant-solution/pull/98) at `638a80f`, one separate A$8.00 Sandbox payment for one Vegetable Samosa created one paid order (`ORD-4EDCB03A`) and one kitchen ticket at Lhotse after the app verified payment on return. Reload did not create a duplicate order or ticket. This was one test venue and one station, not multi-station or Production acceptance.

**Later evidence:** [Hosted webhook-only confirmation and dispatch passed](#hosted-webhook-and-held-payment-qa--21-december-2026). Private S15 Sandbox receipts passed for independent diners and a second round. Same-bill replacement after confirmed unpaid expiry passed on [PR #110](https://github.com/sabeenshrestha/restauant-solution/pull/110) at `c529922`: `ORD-DAA1E90F` retained its reference, Stripe Sandbox showed one A$8 payment, and the kitchen showed one Vegetable Samosa ticket without duplication on reload. This is prior hosted evidence, not a new run on `746140e`. Live payment acceptance remains open.

### Independent diners and station routing

- **ORD-02 / S11–S15:** Two browsers at Lhotse paid for separate rounds (`ORD-5560EAA8`, `ORD-D62E1467`). Each browser could open its own receipt but not the other browser’s receipt. The separate [S15 second-round flow](https://github.com/sabeenshrestha/restauant-solution/pull/104) also produced a distinct successful order and receipt without replacing the first. [PR #114](https://github.com/sabeenshrestha/restauant-solution/pull/114) clarified the unavailable-receipt message without changing access rules.
- **KIT-01 / S19–S20:** A paid A$38 deal at Ama Dablam (`ORD-739072BE`) sent one Chicken Sekuwa to Hosted QA Kitchen and two Mango Lassis to Hosted QA Bar. In a separate test, the paid `ORD-DD65DBAB` with a retired route appeared in management with a refund decision, no station tickets and no refund issued ([PR #116](https://github.com/sabeenshrestha/restauant-solution/pull/116)).
- **Post-merge Preview recheck:** Chrome opened its own paid Lhotse receipt and showed the generic unavailable page for the other diner’s receipt. The management expediter reconfirmed the paid Ama Dablam reference, table and exact split of one kitchen portion and two bar portions. A signed-in Cook board then confirmed the same reference, table, waiting time and station quantities. The existing paid deal had no modifiers or notes, so populated fields were not verified.
- **Later evidence:** [K08 paid Cook modifier and note passed](#k08-paid-cook-ticket-qa--22-december-2026) on a separate hosted order. The separate PAY-01 hosted webhook-only check has passed. No Production or pilot release acceptance.

### Protected Preview recovery and refund evidence (21 December 2026)

- **PAY-02 / S14:** The Stripe Sandbox decline reopened the same checkout for `ORD-DAA1E90F`. After Stripe confirmed the session expired unpaid, Preview showed **Try payment again** with the original reference. No replacement was paid during that check.
- **PAY-05 / PAY-03 (PR #111):** Stripe and the Manager history confirmed one A$8 refund on the A$12 order `ORD-170A2244`. The private guest receipt retained both items and showed A$4 net paid. The Naan stayed in the kitchen, and reload did not offer another refund. Original menu routing was restored.

**S14 guest Food Progress:** On protected Preview the Cook's Naan ticket moved to Preparing while the paid guest screen stayed on Sent to Kitchen. The fix makes the guest screen read only the saved order's kitchen stage, without requesting Stripe status or changing payment state. Hosted comparison remains a separate QA step.

## ORD-03 / S18 Assisted ordering

In progress. The protected Preview slice uses existing Sandbox dispatch configuration for the test venue. Runner, Manager and Super Admin can select a table, prepare a cart, review changed terms and generate an order-specific QR/link. The guest checks the table and AUD total, then opens the existing retry-safe Stripe Sandbox checkout. Confirmation writes at most one paid order and corresponding kitchen tickets. The test venue’s published dishes must have station routing.

Targeted Jest screen tests and disposable MongoDB tests cover retries, access, paused service, price changes, unpaid-link cancellation before Checkout, and a browser-return/webhook race with one kitchen ticket. The hosted guest phone checkout and rendered Stitch comparison are still pending. Assisted receipts, post-Checkout cancellation and production payments are out of scope.

## KIT-04 / S24 offline work verification

**Technical QA signed off on 18 December 2026 (Sydney).** On protected Preview, the assigned Runner opened the ready portion on the Lhotse sandbox order `ORD-4EDCB03A`, went offline and marked one Vegetable Samosa served. The board showed one action waiting to sync. After the tab was closed and reopened online under the same Runner account, the queue showed **Applied (1)**. Retry Sync left the count at one. This records the Runner restart scenario in [manual case O03](DOC/PHASE_ONE_MANUAL_TESTING.md#7-offline-work-and-manager-reconciliation). The Cook’s offline acknowledgement and start also replayed once on Preview on 17 December.

Revision references: [S24 implementation, PR #88](https://github.com/sabeenshrestha/restauant-solution/pull/88) and [sandbox fixture build `638a80f`, PR #98](https://github.com/sabeenshrestha/restauant-solution/pull/98). At the Runner check, the protected Preview alias pointed to `159d031`, the manual-guide-only follow-up to `638a80f`.

This does not sign off physical-device or pilot testing. Starting the board from scratch while offline is not supported; reopen online to replay saved work. The offline Runner delivery versus Manager cancellation scenario remains open under KIT-05. No Production changes or new payments were made.

## KIT-05 / S25 conflict review verification

**Protected Preview QA, 17 December 2026.** On the sandbox fixture `ORD-4EDCB03A` (app revision `638a80f`, [PR #98](https://github.com/sabeenshrestha/restauant-solution/pull/98)), the Cook queued a Ready action offline. The Manager transferred the order from Lhotse to Ama Dablam before the Cook reconnected. The stale action produced one conflict and did not change the ready quantity. In [S25](https://github.com/sabeenshrestha/restauant-solution/pull/92), the Manager retained the server quantities with a reason. Audit History showed one resolution for that order, after which the order was returned to Lhotse.

**Protected Preview O06 desktop QA, 18 December 2026.** For Sandbox order `ORD-8E948755`, the Runner recorded one ready portion as served offline. The Manager cancelled it online before reconnect. Reconnect produced one conflict; correction was disabled. The Manager retained 1 cancelled and 0 served. Audit History showed one cancellation and one resolution. No refund was issued and no Production changes were made. Other offline acceptance and physical-device pilot QA remain separate; KIT-05 stays In progress.

## Runner assignment verification

**Management → Table assignments** supports venue-scoped assignments with stale-edit checks and audit records. The Deliveries workspace shows the runner their tables, tables assigned to another runner, and unassigned tables. A retired table or an invalidated runner membership does not silently recover an obsolete assignment.

Local lint, TypeScript, the production build and all 32 tests passed, including the disposable MongoDB authorization, handover, retirement and staff-reactivation cases. Production-mode Chrome at phone width verified Manager assignment, both Runner views, a rejected stale edit, Super Admin handover, clear, audit and role restrictions. No push or deployment. The integration review found that stored assignment changes were missing from Manager Audit history. The fix adds the Runner assignments filter with the table, action and version without showing runner identifiers. Saving an unchanged active Runner membership now preserves its revision and table assignments; actual deactivation still invalidates ownership. Sign-off still requires a live ticket queue and server-side delivery enforcement.

[PR #26](https://github.com/sabeenshrestha/restauant-solution/pull/26) merged into `develop` at `9c7942e`. The reviewed head `8e3088f` passed all 128 tests and the coverage gate. The exact merged production preview passed assignment, handover, clearing, runner status, and scoped audit checks. [Post-merge Project checks](https://github.com/sabeenshrestha/restauant-solution/actions/runs/48979714222) passed. No deployment.

[PR #27](https://github.com/sabeenshrestha/restauant-solution/pull/27) fixed unchanged membership saves. The regression reproduced the loss of effective assignment before the fix and passed after. The merged build verified unchanged saves, deactivation and reactivation with test users; [post-merge Project checks](https://github.com/sabeenshrestha/restauant-solution/actions/runs/48981160514) passed. The [PR #29](https://github.com/sabeenshrestha/restauant-solution/pull/29) repair script can restore assignments when every missing membership revision is documented as an unchanged active Runner save. Deactivations, role changes and incomplete histories still require a manager decision. See README for preview and apply commands. No deployment.

[PR #33](https://github.com/sabeenshrestha/restauant-solution/pull/33) merged at `44280e1`. Runner assignment saves and applied recovery now share a transaction with the active venue check. Synthetic MongoDB confirmed that an inactive venue rejects changes without altering assignments or audit history. [Post-merge Project checks](https://github.com/sabeenshrestha/restauant-solution/actions/runs/48985833019) passed. No deployment.

## Ordering control verification

**Management → Ordering controls** enables Managers and Super Admins to pause or resume new orders. It shows the difference between a manual pause, closed service hours and unavailable hours. Saves use a separate revision and record who changed the state; stale commands refresh the current state without overwriting it.

Local lint, type check, production build and all 29 automated tests passed with a disposable MongoDB replica set. Local Chrome verified Manager pause and reload at mobile width, stale Super Admin write rejection, resuming outside service hours, and role and venue boundaries. Persisted paid orders, tickets and guest grants were unchanged in integration tests. No GitHub checks or deployed checkout were run for this local branch.

Review found that stored pause/resume events were missing from Manager Audit history. The fix makes both visible under **Audit history → Ordering controls**, including the actor, transition and version.

[PR #25](https://github.com/sabeenshrestha/restauant-solution/pull/25) merged into `develop` at `2e5fae2`. The reviewed head `ce50f57` passed 116 tests and the coverage gate. The exact merged revision passed production-mode pause, resume and audit QA against disposable MongoDB and [post-merge Project checks](https://github.com/sabeenshrestha/restauant-solution/actions/runs/48979066497). No deployment.

Before sign-off: connect the availability check to the guest and staff-assisted checkout entry points, test a pause with existing carts and a paid order, and confirm only new checkout is blocked and service can continue. Keep this feature In progress until that full flow is verified.

## Venue audit verification

**S32 protected Preview QA, 17 December 2026.** Management → Audit history found a known QR event by search, narrowed the results with the same venue-local date in From and To, and downloaded the resulting filtered CSV. This confirms those hosted actions for [S32 / PR #90](https://github.com/sabeenshrestha/restauant-solution/pull/90), not every boundary case in D09–D10 or the wider VEN-05 criteria. Cancellation reasons and refund authorisation still need end-to-end acceptance; no pilot sign-off.


**Management → Audit history** lists the current venue’s settings, staff access and feedback QR events. Managers and Super Admins can filter by type and page through events. The view uses the recorded event role and a venue-scoped staff reference; it hides addresses, raw audit fields and QR codes. Apply the audit index migration to a test database before deployment.

Local lint, TypeScript, the production build and all 32 tests passed, including the disposable MongoDB replica-set test for chronology with tied timestamps, role denial, venue isolation, read-only behavior and field allowlisting. Production-mode Chrome at phone width verified the settings and staff summaries, recorded actor and role, QR filter, paging and clearing the view after membership revocation. The test used synthetic identities. [PR #18](https://github.com/sabeenshrestha/restauant-solution/pull/18) merged to develop at bc5fb15 after GitHub Project checks passed. No deployment. Full acceptance remains open for price, cancellation and refund records.

[PR #30](https://github.com/sabeenshrestha/restauant-solution/pull/30) merged at `2b59374`. Manager Audit History now counts configuration changes across all 300 supported tables, including in saved history. The targeted MongoDB regression and [post-merge Project checks](https://github.com/sabeenshrestha/restauant-solution/actions/runs/48982920666) passed. No migration or deployment.

[PR #31](https://github.com/sabeenshrestha/restauant-solution/pull/31) merged at `2bf6824`. **Audit History → QR codes** now shows table ordering QR issuance and replacement alongside feedback QR events. Older table events are visible without a label snapshot. Synthetic QA verified that QR credentials stay hidden, and [post-merge Project checks](https://github.com/sabeenshrestha/restauant-solution/actions/runs/48983949081) passed. No deployment.

[PR #35](https://github.com/sabeenshrestha/restauant-solution/pull/35) merged at `5848f53`. Audit History counts edits to table labels with punctuation and emoji without exposing the labels. Both targeted regressions and [post-merge Project checks](https://github.com/sabeenshrestha/restauant-solution/actions/runs/48987151879) passed. No deployment.

[PR #36](https://github.com/sabeenshrestha/restauant-solution/pull/36) merged at `dd228ac`. New table QR and Runner assignment audit events record the floor at the time so tables with the same name can be distinguished. No floor is inferred for older events. Both targeted regressions and [post-merge Project checks](https://github.com/sabeenshrestha/restauant-solution/actions/runs/48987714918) passed. No deployment.

[PR #39](https://github.com/sabeenshrestha/restauant-solution/pull/39) merged CR-12 at `d879583`. Venue-name changes now appear in Audit History even if both names are hidden under the display rules. The formatter, MongoDB regression and [post-merge Project checks](https://github.com/sabeenshrestha/restauant-solution/actions/runs/49031833702) passed. No deployment.

[PR #40](https://github.com/sabeenshrestha/restauant-solution/pull/40) merged CR-13 at `713eeac`. QR and Runner assignment audit events distinguish same-floor tables with safe punctuation or emoji; hidden labels use a stable, venue-scoped display reference. The targeted regressions and [post-merge Project checks](https://github.com/sabeenshrestha/restauant-solution/actions/runs/49032262311) passed. No deployment.

## Feedback inbox verification

**Hosted Preview sign-off, 14 December 2026.** The owner confirmed a physical phone scan and receipt of the test notification. The same notification was independently verified in the test mailbox. Its real link showed the staff sign-in page and retained the exact case reference without an app session; in a signed-in test browser it opened the matching case with the provider-accepted notification status. This QA used the protected Preview at commit 30f76ce from [PR #44](https://github.com/sabeenshrestha/restauant-solution/pull/44), whose button sends only a selected case to the approved test recipient. FB-02 is done for technical QA. This does not merge PR #44 or approve a public launch. Keep real feedback off until FB-04 and production delivery operations are ready.


The guest receives a stable case reference. Under **Management → Feedback inbox**, venue Managers and Super Admins can find cases, check notification status, and retry an eligible failure. Email sends only a reference and restricted link. FB-03 owns assignment and resolution; FB-04 owns guest contact access and erasure. Public feedback and the email worker remain off by default.

Local review and QA covered atomic case and job creation, role and venue boundaries, failure without losing a case, duplicate prevention, and a safe stop when prior delivery cannot be established. Production-mode Chrome at phone width verified guest references, the Manager inbox and retry, and the Super Admin link. The original browser pass used a fake sender. On 12 December 2026, one synthetic case on the original FB-02 branch was retried after a simulated failure and delivered to the approved test mailbox through Resend. The email contained only the reference and a placeholder HTTPS sign-in link. Both temporary keys were revoked. That run did not cover the hosted sign-in and link; see the hosted sign-off below.

[PR #24](https://github.com/sabeenshrestha/restauant-solution/pull/24) merged into `develop` at `5cf5a5b`. [Post-merge Project checks](https://github.com/sabeenshrestha/restauant-solution/actions/runs/48977502186) passed. The integrated branch passed all 113 tests and the coverage gate. Chrome confirmed guest case reference display, and an isolated post-merge production preview confirmed role/venue restrictions, stable replay, and a single eligible retry with a fake sender. Public intake and email remain off by default.

[PR #32](https://github.com/sabeenshrestha/restauant-solution/pull/32) merged at `078d9ff`. It preserves the case through sign-in, including expired sessions, for Managers and Super Admins at the correct venue. The local production redirect, simulated identity-provider callback and [post-merge Project checks](https://github.com/sabeenshrestha/restauant-solution/actions/runs/48984855874) passed. That PR was not deployed during its original QA.

[PR #38](https://github.com/sabeenshrestha/restauant-solution/pull/38) merged CR-11 at `216bd26`. A notification retry cannot change the job, case or retry key if venue deactivation commits first. Synthetic MongoDB and [post-merge Project checks](https://github.com/sabeenshrestha/restauant-solution/actions/runs/49031162429) passed. No live email or deployment.

[PR #41](https://github.com/sabeenshrestha/restauant-solution/pull/41) preserved feedback links for dotted venue IDs and added an opt-in Vercel queue drain. [PR #42](https://github.com/sabeenshrestha/restauant-solution/pull/42) merged at `a781c98` and raised batch capacity while adding a separate, read-only backlog signal. Synthetic QA verified backlog detection and recovery, and [post-merge Project checks](https://github.com/sabeenshrestha/restauant-solution/actions/runs/49068044049) passed. The schedule and live email are off; an independent uptime monitor and one real Resend-to-Auth0 test are still required before live feedback. No deployment.

[PR #43](https://github.com/sabeenshrestha/restauant-solution/pull/43) merged CR-14 and CR-15 at `cd8cb33`. Managers can find older failures in Notifications needing attention, and queue health reports missing or invalid scheduler secrets. Targeted local QA and [post-merge Project checks](https://github.com/sabeenshrestha/restauant-solution/actions/runs/49069202432) passed. Reapply feedback indexes before rollout; live email, uptime monitoring and hosted verification remain off or pending.

## Feedback QR verification

The FB-01 branch starts from develop independently of the local VEN-03 and MEN-01 branches. Lint, TypeScript, the production build and all 29 tests passed, including the disposable MongoDB tests. Isolated production-mode Chrome decoded the generated PNG and opened the mobile guest form. Checks passed for anonymous and optional contact submissions, manager/runner/cross-venue denial of QR issuance, replay after a lost success response without a duplicate case, and old-code rejection after replacement. No emails were sent.

Follow-up review on 92d2689 found that a successful QR replacement with a lost response left the revoked PNG downloadable. The fix removes the old PNG as soon as replacement starts and requires a full reload before another attempt when the result is uncertain. A component regression test and local Chrome verified the lost-response case and recovery: after reloading, confirming again produces a valid new QR. All 30 automated tests, lint, types and the production build passed locally.

Connected Chrome QA on 11 December 2026 at 468f51e verified QR issuance and actual PNG decoding, anonymous submission saved once, revoked-code rejection, and successful reload and replacement after a simulated lost response. The test used a disposable local venue; it sent no email and did not use a phone camera.

[PR #17](https://github.com/sabeenshrestha/restauant-solution/pull/17) merged into develop at b37bb57 with feedback disabled by default. Post-merge checks passed. There was no pilot release. [Pre-merge Project checks passed](https://github.com/sabeenshrestha/restauant-solution/actions/runs/48724608650).

**Signed off on 11 December 2026.** The venue owner confirmed scanning the generated QR with a physical phone camera, opening the temporary HTTPS guest form, and seeing the success message. A separate database check verified the test submission was saved. Test data only; no email was sent. Keep real guest intake disabled until FB-02 and FB-04 are ready. Immediate help stays with staff until RUN-04.

[PR #37](https://github.com/sabeenshrestha/restauant-solution/pull/37) merged CR-10 at `f6a82ac`. Fresh feedback requires the venue and current QR to remain valid in the submission transaction. Synthetic MongoDB and [post-merge Project checks](https://github.com/sabeenshrestha/restauant-solution/actions/runs/49030685806) passed. Hosted verification is separate. No deployment.

## Venue configuration verification

VEN-01 implements the [S04 settings workflow](https://stitch.withgoogle.com/projects/8063786424285650992): super admins can save venue identity, weekly service windows, floors, tables, kitchen/bar stations and one feedback recipient. Managers can review without editing. Cook, Runner and Management show role-appropriate destinations from the selected venue. Saving a stale version shows a conflict instead of overwriting newer settings.

**Reviewed and tested:** `64be5f31a67b9eef39312e3299b6142b61b7cb58`. Lint, types, production build and signed-out smoke checks passed in the implementation pass. Follow-up QA passed all 26 automated tests, including both integration tests on a disposable MongoDB replica set. Local Chrome with synthetic staff sessions verified super-admin save/reload at mobile width, Manager read-only access, Cook and Runner destinations, two-venue isolation, staff-directory navigation, stale-write rejection and recovery, and audit records without the feedback address.

**Manager refresh regression fixed:** The read-only view now renders current query data and no longer shows a duplicate, older venue name. The Super Admin form retains unsaved edits and still rejects stale writes. The added React regression test failed on the prior implementation and passed with the fix. All 27 tests passed, including both MongoDB replica-set tests. A second Chrome walkthrough verified the Manager view updates on refetch and manual refresh still works, alongside the original save, role, venue-isolation, conflict and audit checks.

**Live Auth0 follow-up:** The hosted Auth0-backed session passed saving, persistence, Manager read-only access, Cook/Runner destinations, venue isolation, stale-write recovery and audit logging. Returning to the open Manager tab initially still left the old data. The follow-up adds Manager-only visibility/focus refetching and a ten-second fallback while the tab is visible; it also types the settings route parameters explicitly. The refetch test verifies a real GET on tab return, fallback behaviour, no hidden-tab requests, listener cleanup and preservation of unsaved Super Admin edits. The latest settings appeared without manual refresh during the live Chrome tab-switch retest; temporary QA access was revoked afterward. The production build, TypeScript and all 27 tests passed, and VS Code reported no route errors. No pilot data was used.

**Signed off on 11 December 2026.** The reviewed follow-up `1b0f1bf` merged in [PR #16](https://github.com/sabeenshrestha/restauant-solution/pull/16) at `7729866`. [Project checks on develop](https://github.com/sabeenshrestha/restauant-solution/actions/runs/48709228038) passed after merge, including both replica-set integration tests and production smoke checks. No pilot release was made.

## Table ordering QR verification

Open **Management → Table ordering QR codes** as a Super Admin, select a table and issue its code. Download the PNG while it is visible; the system does not store the raw link or offer reprinting after you leave. For replacement, acknowledge that earlier copies will stop working. Staff access remains venue-scoped.

Local QA on Node 24 passed lint, types, production build and all 29 tests, including the MongoDB-backed issuance/rotation and access test. An isolated Chrome walkthrough decoded the downloaded QR image, opened the correct table anonymously at mobile width, and verified that replaced and retired codes show the unavailable page. The test used synthetic staff sessions and a disposable MongoDB replica set, not pilot data.

Follow-up review found an old code could still be downloaded while replacement was saving. The panel now removes the old PNG and guest link as soon as replacement starts. If the result is uncertain, reload before retrying. The regression covers a lost response and verifies that only a newly confirmed code is offered after reload.

[PR #19](https://github.com/sabeenshrestha/restauant-solution/pull/19) merged into `develop` at `80ce4bc`. Post-merge regression passed on that exact revision. In the disposable production-mode preview a Super Admin replaced the QR, the previous link stopped working, and the new link opened Upstairs, Table 12 without sign-in. Manager issuance was denied and stale replacements were rejected. [Post-merge Project checks](https://github.com/sabeenshrestha/restauant-solution/actions/runs/48962933199).

**VEN-03 reprinting.** Super Admins can view and reprint the selected table’s current code without replacement. For older digest-only codes, restoring from the original guest link preserves the printed code.

**VEN-03 QA signed off, 14 December 2026.** The Android screenshot submitted for the Table 12 QR check on `3daf1f3` showed QA Bistro (synthetic), Upstairs, Table 12 and the guest menu without sign-in. The guest-only HTTPS tunnel returned 200 for the table page and 404 for the staff page. This used a disposable local build and database, not Vercel or pilot data.

[PR #34](https://github.com/sabeenshrestha/restauant-solution/pull/34) merged at `bd70aee`. Table QR issuance and replacement now share the active venue transaction. Synthetic tests verified denied changes leave the previous QR and audit history intact. [Post-merge Project checks](https://github.com/sabeenshrestha/restauant-solution/actions/runs/48986699752) passed. No deployment.

## Publish menu verification

Under **Management → Publish menu**, add category names and dishes with AUD prices, descriptions, optional public HTTPS photo URLs, dietary labels and allergens. Categories can have weekly availability windows at the venue’s local time. Unpublished edits are not visible to diners. Manager and Super Admin can publish; Runner browses from Deliveries. Cook cannot open the staff browse view. Guests see the menu at the table’s QR link with no sign-in. Cart, modifiers, deals, sold-out controls and payment remain separate.

Local lint, TypeScript, the production build and all 32 tests passed (including the disposable MongoDB replica-set tests). The publication tests cover invalid input, weekly windows including overnight and daylight saving, concurrent and stale revisions, venue boundaries, price audit history, and rotated and retired QR rejection. Isolated Chrome QA against the production build confirmed Manager publishing, anonymous browsing at 390 px with a loaded photo and no referrer, Runner browsing, a hidden out-of-window category, role restrictions, stale drafts preserved until reload and rotated QR rejection. Chrome used synthetic staff identities and a disposable database.

Menu publications now show the publisher, historical role and before/after AUD prices under **Management → Audit history → Menu and prices**. Regression coverage exercises actual publish-to-audit reads, older labels, unchanged prices, and role/venue restrictions.

**Merged and rechecked.** [PR #20](https://github.com/sabeenshrestha/restauant-solution/pull/20) merged into `develop` at `7802850`. The reviewed head `a3dc32430b0f72cdb29a8cef1b1b4809671cfee3` passed all 39 tests and [PR checks](https://github.com/sabeenshrestha/restauant-solution/actions/runs/48972847187). The merged tree matched the reviewed tree. Targeted regression and production-mode HTTP QA verified publish, stale-write rejection, anonymous table QR and Runner browsing, price history for both authorized roles, and denied cross-venue and other staff access. [Post-merge Project checks](https://github.com/sabeenshrestha/restauant-solution/actions/runs/48972976516) passed.

**Hosted Preview sign-off (14–15 December 2026).** On `47965e24a62068293397969342acf6749a945b25`, a temporary category appeared inside its configured Australia/Sydney window and was hidden outside it in both guest and staff views. The test category was removed; the original five categories, 50 dishes and 10 photo links were verified. The Ama Dablam table link opened the guest menu and the tester confirmed the published Vegetable Momo price of A$14.50 on a physical phone. The menu photo loaded in browser QA. Audit history separately verified the Manager publication (revision 9 → 10, A$14.00 → A$14.50) and restoration (revision 10 → 11, A$14.50 → A$14.00). [PR #46](https://github.com/sabeenshrestha/restauant-solution/pull/46) added saved and draft photo thumbnails to the editor; [post-merge checks](https://github.com/sabeenshrestha/restauant-solution/actions/runs/49203290650) passed. No production release.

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

[PR #28](https://github.com/sabeenshrestha/restauant-solution/pull/28) merged at `b64d31d`. Inactive venues are no longer selectable or available to staff, and pending invitations are preserved. Synthetic MongoDB tests verified that access resumes after reactivation. [Post-merge Project checks](https://github.com/sabeenshrestha/restauant-solution/actions/runs/48982166277) passed. No deployment.

## Staff access sign-off · 11 December 2026

[PR #14](https://github.com/sabeenshrestha/restauant-solution/pull/14) merged into `develop` at `5de1e55`. Functional QA signed off on the implemented staff-access and membership workflows at `b8ea925`. CI passed, including MongoDB replica-set tests. The invitation fixes commit stale-row repairs before asking the manager to choose and lock the invitation fields while a request is pending.

Live Chrome checks covered Cook, Runner and Manager routing, multi-venue access and two-tab account switching. At Shrestha Family QA 2, a temporary super admin changed a synthetic Cook to Manager and then deactivated the membership. Both audit events recorded the expected actor and before-and-after values. After revocation the directory returned 404, the QA venue had zero active memberships, and the original venue's Manager membership was still active.

Production release review remains open. [PR #22](https://github.com/sabeenshrestha/restauant-solution/pull/22) updated Next.js and the MongoDB Node driver; `npm audit --omit=dev` reported zero findings on merged commit `3820188`. The production build, disposable replica-set regressions and [post-merge Project checks](https://github.com/sabeenshrestha/restauant-solution/actions/runs/48975268219) passed. Re-run the audit at the release revision and verify the Atlas connection in a private preview before public release. No deployment was made.

## Engineering baseline

The [reusable QA preview](DOC/QA_PREVIEW.md) runs a committed revision against a fresh localhost MongoDB replica set and creates separate synthetic staff links and guest QR PNGs. Phone QA can use an explicitly selected HTTPS tunnel to the guest-only listener; it is never enabled automatically. This is shared test tooling, not a Phase 1 feature sign-off. Local QA built develop and feature/men-01-publish-menu, decoded both guest QR types, verified phone-width HTTPS feedback and menu browsing, confirmed scoped staff roles and guest-only access, and checked that shutdown removed the test database and artifacts. No external tunnel was opened.

The Next.js and TypeScript scaffold runs without service credentials. The pinned Node.js and npm versions, install steps and check commands are in README.md. The clean lockfile install, lint, type check, five staff-access tests and production build passed locally. GitHub Actions also starts the production server and checks the home page. See the Project checks run for the committed revision.

The QA preview merged in [PR #23](https://github.com/sabeenshrestha/restauant-solution/pull/23) at `0acaf7c`. The reviewed build passed loopback guest menu and feedback, denied staff routes on the guest listener, and removed the temporary database and artifacts at shutdown. [Post-merge Project checks](https://github.com/sabeenshrestha/restauant-solution/actions/runs/48976148119) passed. No hosted Atlas, physical phone or external tunnel was used in this check.

The scaffold is infrastructure. Completed Phase 1 PRD features: **3 of 35**. Start the next feature branch from the latest `develop`.

## Resume here

1. MEN-01 is Done for technical QA; pilot release remains separate.
2. Carry the VEN-02 runner restrictions into refund and feedback endpoint acceptance tests.

## Super Admin venue creation and navigation

Super Admins can open Add venue from management and configure an independent venue using the S04 form. Ordering starts paused. The shared menu extends the S08 navigation to management pages. See [Stitch alignment](DOC/STITCH_ALIGNMENT.md) for remaining design gaps. The existing VEN-01 sign-off covers editing. On 15 December, [PR #53](https://github.com/sabeenshrestha/restauant-solution/pull/53) at `dbb223e435417e42744bde1953c2118b45937884` passed [Project checks](https://github.com/sabeenshrestha/restauant-solution/actions/runs/49429284449). Chrome QA on the disposable production build verified one navigation menu across 11 management pages, the Add venue form at 390px, Super Admin creation, initial station and table, paused ordering, audit history, two-venue selection and Manager link and direct-route restrictions. Hosted Auth0 and Vercel QA remain separate.

## Venue setup checklist

A read-only Management screen summarises saved service windows and time zone, active tables on configured floors, and kitchen/bar stations. It links to the existing settings sections. Managers can inspect setup; only a Super Admin can edit settings. The checks do not determine whether ordering is open or whether menus, payments, or routing are ready. No new API, database fields, or deploy configuration. Hosted acceptance is pending.
