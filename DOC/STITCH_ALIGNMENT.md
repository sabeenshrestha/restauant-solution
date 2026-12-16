# Phase 1 Stitch alignment

Reference: [Restaurant Solution — Phase 1 screen review](https://stitch.withgoogle.com/projects/8063786424285650992).
The venue navigation and management section titles share local SVG icons, with visible text labels retained. This UI pass keeps the existing feature boundaries and permissions. It does not turn a mockup into a claim that its workflow is implemented.

## QA status · 15 December 2026

Baseline tested on [develop at 788c384](https://github.com/sabeenshrestha/restauant-solution/commit/788c3843830b0862a7fcc60732757f4d06cb6496). All 103 frontend tests across 12 suites and 59 targeted Node tests passed, with no skips. Database tests used an isolated MongoDB replica set. [Project checks also passed](https://github.com/sabeenshrestha/restauant-solution/actions/runs/49459062609).

**Service queue follow-up (CR-16–CR-19).** Local QA on the fixes based on `1a12644` passed 113 frontend, 73 backend and 86 Node tests. In a browser with 241 synthetic paid components, the Manager saw both orders and all 723 dishes. The Cook switched between active and completed work and reset the station. The Runner served the final three ready dishes on the second page, then saw all 240 remaining components after the selected floor disappeared. Automated tests covered device clocks 45 seconds ahead and behind, stale actions, and interrupted pagination.

**Passed** covers the automated checks named in that row. **Pending** means the full workflow is still open. This run did not verify every Stitch variant in a browser, hosted Auth0, physical printing, live email delivery or production readiness. Keep release gates in the last column open until verified.

| Stitch | QA status and checks | Implemented | Still separate |
| --- | --- | --- | --- |
| S01 Staff sign-in | **Passed** — Expired and failed sign-in recovery | Compact shared-tablet panel, full-width provider sign-in and distinct provider error / expired-session messages | Hosted identity-provider screens are managed by Auth0; no local password form |
| S02 Venue entry | **Passed** — No access, direct entry and venue chooser | Touch-size venue/workspace cards and no-access state; single-venue direct entry and protected return rules unchanged | No role picker or self-assignment |
| S03 Staff directory and invitations | **Passed** — Filtered edits, stale confirmations, drawer focus and synthetic invitation-email QA | Desktop searchable person list and detail pane, modal invite/review and deactivation confirmation drawers, compact tablet layout with navigation above the panes. Filtering out the selected person closes their controls; a changed or removed membership closes stale edits and confirmations. | Existing role and stale-edit rules are unchanged. Automatic invitation email is off by default; protected Preview can only use its approved test inbox. No live mailbox delivery verified |
| S04 Venue settings | **Passed** — Manager read-only view and Super Admin edits | Editable Super Admin and read-only Manager detail cards with a single shared sidebar, no outer workspace card, visible save/error states, and a compact tablet layout | Existing venue validation and role rules are unchanged |
| S05 QR cards | **Passed** — Role restrictions, card selection and QR replacement | Combined QR card library for current table ordering cards and the venue feedback print tool. Uses existing issue, replacement and access rules, and prints only the selected card. | Super Admin only. Feedback keeps its test gate; older feedback PNGs cannot be reconstructed from the stored digest. |
| S06 Pause/resume | **Passed** — Pause confirmation, cancellation and existing paid work | Styled service states and confirmation before pausing | Checkout enforcement remains open. Pausing leaves existing paid tickets available for service. |
| S07 Menu publication | **Passed** — Preview, routing and conflicting revisions | Category filtering, timed availability, venue routing stations, read-only diner-style draft preview, and side-by-side comparison when another staff member publishes first. Tablet and phone use the existing responsive workspace. | No automatic draft merge or per-item resolution; reload never replaces a draft without confirmation. Routing does not dispatch live orders. |
| S08 Item and modifiers editor | **Passed** — Filtered drafts, modifier pricing, deals and sell-outs | Venue navigation rail, searchable item catalogue with category filter, and one selected-item editor pane on desktop. Narrow tablets stack the catalogue and detail alongside the navigation. Phones stack the panes below a scrollable menu. Required choices and optional extras remain editable. Filters preserve drafts and identify any selected item hidden from the list, with a one-click reveal. Staff can configure fixed deals, reconcile per-unit component shares by station, and publish item or modifier sell-outs. | Fixed deals appear when their components are available. The editor disables dishes with choices or extras and explains how to repair existing incompatible deals. There is no immediate live toggle outside menu publication, deal variant or modifier-to-component allocation. |
| S09 Guest menu | **Passed** — Sold-out cards, service refresh and retired QR | Phone-oriented table header, All/Deals filters, read-only sold-out cards, paused/closed/invalid QR guidance, next scheduled service, and service status refresh on a visible tab. Table help tells guests how to identify their table to staff in person. | No staff notification, live paid order status or order submission. |
| S10 Guest dish customisation | **Passed** — Required choices, extras and deal quantities | Mobile dish details, required and optional choices, disabled sold-out modifiers, and fixed deal components, quantity, notes and AUD total. Changed deal contents require a fresh selection. | Configurable component choices, immediate sell-out controls and paid purchase snapshots remain. |
| S11 Guest cart | **Passed** — Saved estimates, quantity changes and offline retry | Table confirmation, menu/order/draft-status navigation, item photos, bundle contents, modifiers, quantity/removal controls, and same-device notes. Saved prices are estimates and are not silently replaced on reload. Offline retry is read-only; empty and paused carts retain the existing clear treatments. | No payment, live order status or tax breakdown. Venue tax settings are not defined; no tax is assumed. |
| S12 Review changed cart | **Passed** — Price comparison, removal, cancellation and confirmation | Stitch mobile review panel separates price changes, unavailable choices/deals and unchanged lines. It compares previously saved and proposed totals, allows explicit item removal or return to the unchanged draft, and requires confirmation before applying a proposal. | No order submission, payment or expired-payment recovery. |
| S13 Guest payment handoff | **Pending** | — | End-to-end workflow |
| S14 Payment return and recovery | **Pending** | — | End-to-end workflow |
| S15 Receipt and another round | **Pending** | — | End-to-end workflow |
| S16 Immediate table help | **Implemented** | Table destination, Request water, Clear plates and Request help, with separate confirmations and safe retry. | Hosted and physical-phone QA pending for all three together; no push notifications. |
| S17 Guest feedback | **Passed** — Validation, retry and case reference | Phone-oriented category cards, field and summary validation, optional table/order disclosure, and a separate confirmation with category and copyable case reference. Table help gives in-person directions. | No immediate staff alert, guest contact collection or FB-04 privacy sign-off; live feedback stays gated. |
| S18 Assisted ordering and guest link | **Pending** | — | End-to-end workflow |
| S19 Station board | **Passed** — Partial preparation, station navigation, clock skew and stale action rejection | Paid station work, acknowledgement, partial or full preparation/ready actions, and read-only stale views. | No offline action queue or production payment dispatch. |
| S20 Whole-order expediter | **Implemented, read-only** | Look up or open one paid order from the Manager queue. Show table, time, station grouping and quantity breakdown including ready and served. | No dispatch or send-ready override; verify on a hosted paid-order test before pilot. |
| S21 Runner deliveries | **Passed** — Ready quantities, assignment checks and floor reset after delivery | Floor filtering, ready and outstanding quantities, and partial serving guarded by live assignment, destination and ticket revisions. | No offline replay or cancellation writer. |
| S22 Runner handover | **Passed** — Handover confirmation and stale revisions | Floor filter and explicit handover confirmation with the latest outstanding work. | Does not move an order or mark a dish served. |
| S23 Floor requests and claims | **Implemented** | Active queue for all three request types, filters, one claimant per request, independent completion and Manager visibility. | Reassignment, turnover handoff and offline work remain separate. |
| S24 Offline work and reconnect | **Pending** | Guest drafts survive disconnection and service boards restrict stale writes. | Queued offline actions and replay on reconnect |
| S25 Manager conflict review | **Pending** | — | End-to-end workflow |
| S26 Live kitchen queue | **Passed** — Multi-page order counts and overdue warnings | Distinct order counts, stage dish counts, elapsed waits, stale views, station check-ins and a configurable two- or five-minute warning. | No push paging or manager acknowledgement override. |
| S27 Stalled ticket detail | **Implemented, read-only** | Open an overdue ticket to see the table, station, timestamps, acknowledgement and outstanding dishes. Super Admins can choose a two- or five-minute warning in Stations; a Cook acknowledgement resolves the warning. Station check-in status and last update are read-only. | No contact log or manager acknowledgement override. |
| S28 Order and payment lookup | **Implemented** | Stitch search strip, matching rounds, selected receipt panel, status badges, uncertain payment warning, no-results and connection failure states. | Uses the shared workspace header/rail; Manager/Super Admin only. No live Stripe check, guest tax invoice, refunds or voids. |
| S29 Transfer one order | **Implemented** | Order and remaining dishes, other orders stay put, active destinations grouped by floor, review, confirmation and success with original/current table history. | Hosted Preview and genuine paid-order pilot QA pending. No floor occupancy or push-notification claim. |
| S30 Cancel unserved quantity | **Pending** | — | End-to-end workflow |
| S31 Refund decision and history | **Pending** | — | End-to-end workflow |
| S32 Audit history | **Passed** — Page numbers, filtering and detail selection | Desktop chronological list and read-only detail pane; tablet and phone stack the panes. The current page is visible beside Newer/Older, with event-type filters, a clearable empty state and venue-local times. | Stitch search, date range, export, and cancellation/refund events are not wired. Order transfers have a separate event filter. |
| S33 Feedback inbox and notification recovery | **Passed** — Status filters, case lookup and retry | Metadata-only All/New/Assigned/Resolved and delivery-attention views, exact-reference lookup, notification status and retry. | No guest contact access, outreach logging or raw provider trace. |
| S34 Case detail, assignment and closure | **Passed** — Assignment, closure guard and redaction | Staff ownership, reviewed closure confirmation and redacted resolved detail. Desktop case controls stack on tablets. | Closure requires an independently verified erasure ledger. The restore drill and FB-04 sign-off remain open. |

The design uses the Stitch palette and local system typography rather than depending on externally downloaded fonts. For QA, use the disposable preview procedure in [QA_PREVIEW.md](QA_PREVIEW.md).

## Shared signed-in staff header

The shared header follows the Stitch reference: brand, notifications, help, contextual Save and account avatar. Notifications link authorised managers to actual feedback-attention results; there is no fabricated badge or personal alert feed. Help links back to venue access and points staff to their venue manager. Save uses the active profile, venue settings or menu form (shown as Publish menu where appropriate); read-only screens have no generic Save. Each staff member can update their own display name and private photo without changing Auth0 credentials, directory identity, roles or venue access.

## Design and navigation notes

The shared signed-in venue workspace uses the desktop navigation frame from Stitch S03–S08, S22, S26, and S32–S34: a flush 16rem rail with a straight divider and page content on the canvas. Settings, staff, menus, QR tools, ordering, assignments, audit and feedback reuse that frame. The rail starts with Stitch’s five configuration destinations; additional functional links remain available without changing permissions. Settings no longer repeats the rail inside the page. Rounded forms and detail cards are preserved. Narrow management screens use a scrollable row instead of copying every prototype drawer variant.

S19 adds a Cook station rail with controls to switch between active and completed work and clear the station filter. S21 uses a bottom bar for Runner queues, floor filtering and tables, matching the mobile reference. Unavailable prototype settings and actions are not exposed. S01/S02 sign-in and venue entry, public guest flows, and assisted menu browsing keep their separate layouts. This aligns the navigation shells, not the internal detail layouts or unimplemented actions of every mockup.

The kitchen, runner and management workspaces now show the station board, deliveries and live queue respectively. Service tests used seeded paid tickets. Payment dispatch and offline action replay remain open.

## Workspace and guest layout follow-up

- UI-03–UI-06: Stitch S03/S04/S07/S08 compact variants guide the 80px tablet icon rail, with readable navigation labels on desktop and phones. The signed-in sidebar workspace header stays visible. Tablet and desktop navigation scroll independently of long content. Venue identity is part of the rail rather than an extra card.
- UI-07 and UI-09: settings, menu and profile have one primary submit action in the shared header. Standalone forms and sign-out retain their fallbacks if the shared header is unavailable.
- UI-08 already shipped in [#75](https://github.com/sabeenshrestha/restauant-solution/pull/75) at `e588a5e`; no replacement implementation.
- UI-10: S09’s public menu uses venue and table in the guest header and a compact Menu / Order / Status navigation. No receipt, staff alert, or payment action was added.
- UI-11: Browse published menu retains management or Runner navigation based on the existing server-verified venue role. Cook access stays unchanged, and browsing remains read-only.

## Test evidence

- [Frontend suites](../qa/jest/frontend/) cover screen behaviour, role-specific controls, loading and error states. The [directory regression tests](../qa/jest/frontend/staff-directory.spec.jsx) verify that filtering an edited Cook down to a Runner or zero matches closes the form and clearing the filter does not restore it.
- [Node tests](../test/) cover the underlying workflows. To repeat this run, use Node 24 and set `STAFF_TEST_MONGO_URI` to a disposable test replica set before running the following commands from the repository root in Bash.

```bash
npm run test:frontend
node --test test/{cart-review,feedback-case-workflow,feedback-qr-panel,feedback,menu,ordering-control,runner-assignments,service-queue,staff-access,staff-directory,staff-entry,staff-invitation-form,table-qr-panel,table-qr,venue-audit,venue-settings-editor,venue-settings}.test.mjs
```
