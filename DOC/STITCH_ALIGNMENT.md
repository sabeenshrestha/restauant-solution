# Phase 1 Stitch alignment

Reference: [Restaurant Solution — Phase 1 screen review](https://stitch.withgoogle.com/projects/8063786424285650992).
The venue navigation and management section titles share local SVG icons, with visible text labels retained. This UI pass keeps the existing feature boundaries and permissions. It does not turn a mockup into a claim that its workflow is implemented.

| Stitch | Aligned in this pass | Still separate |
| --- | --- | --- |
| S01 Staff sign-in | Compact shared-tablet panel, full-width provider sign-in and distinct provider error / expired-session messages | Hosted identity-provider screens are managed by Auth0; no local password form |
| S02 Venue entry | Touch-size venue/workspace cards and no-access state; single-venue direct entry and protected return rules unchanged | No role picker or self-assignment |
| S03 Staff directory and invitations | Desktop searchable person list and detail pane, modal invite/review and deactivation confirmation drawers, compact tablet layout with navigation above the panes. Filtering out the selected person closes their controls; a changed or removed membership closes stale edits and confirmations. | Existing role, stale edit, invitation and deactivation policies are unchanged; no email is sent by the drawer |
| S04 Venue settings | Editable Super Admin and read-only Manager detail panes with section navigation, visible save/error states, and compact tablet layout | Existing venue validation and role rules are unchanged |
| S05 QR cards | Combined QR card library for current table ordering cards and the venue feedback print tool. Uses existing issue, replacement and access rules, and prints only the selected card. | Super Admin only. Feedback keeps its test gate; older feedback PNGs cannot be reconstructed from the stored digest. |
| S06 Pause/resume | Styled service states and confirmation before pausing | Checkout enforcement and active paid-order queue |
| S07 Menu publication | Category filtering, timed availability, venue routing stations, read-only diner-style draft preview, and side-by-side comparison when another staff member publishes first. Tablet and phone use the existing responsive workspace. | No automatic draft merge or per-item resolution; reload never replaces a draft without confirmation. Routing does not dispatch live orders. |
| S08 Item and modifiers editor | Venue navigation rail, searchable item catalogue with category filter, and one selected-item editor pane on desktop. Narrow tablets stack the catalogue and detail alongside the navigation. Phones stack the panes below a scrollable menu. Required choices and optional extras remain editable. Filters preserve drafts and identify any selected item hidden from the list, with a one-click reveal. | Deals, component allocations, and sell-out toggles |
| S10 Guest dish customisation | Mobile dish details, required radio choices, optional extras, inline guidance, quantity, note and running AUD total | Deal variant and live sold-out toggles |
| S09 Guest menu | Phone-oriented venue/floor/table header, category jump links, dish cards and existing price, photo and dietary details | Sold-out states, table help, and live paused/closed checkout states |
| S11 Guest cart | Table confirmation, menu/order navigation, item cards, quantity controls, local notes, AUD summary, and empty/offline/paused or closed treatments. The QR menu stays browsable when service is paused. | Deal data, verified checkout and payment, tax breakdown and order status remain separate. The payment button is deliberately disabled. |
| S12 Review changed cart | Read-only server check, old/new prices and totals, unusable items or configurations, and explicit acceptance of the proposed cart. | No order submission, payment or expired-payment recovery. |
| S17 Guest feedback | Category tiles, optional table/order disclosure, visible confirmation; existing anonymous reference and contact policy preserved | Immediate table help and contact lifecycle, including privacy sign-off |
| S19/S21/S22/S26 Kitchen, deliveries and assignments | Shared staff presentation on existing station and assignment surfaces | Actual live orders, ticket actions, outstanding/ready quantities, alerts and handover of pending work |
| S32 Audit history | Consistent event cards, filters and read-only styling | Separate detail/tablet layout and transfer, cancellation and refund events |
| S33/S34 Feedback inbox and case detail | Metadata-only latest and attention lists; opening an authorised exact case reveals existing details. Search and retries retained | Assignment, follow-up and anonymised closure; this is not FB-04 sign-off |

The design uses the Stitch palette and local system typography rather than depending on externally downloaded fonts. Protected Preview and Production are unchanged until this branch is integrated. For QA, use the disposable preview procedure in [QA_PREVIEW.md](QA_PREVIEW.md).

## 15 December screen review

Reviewed 183 Phase 1 variants across S01–S34 and three standalone sign-in variants. The prior S08 editor had a venue menu. Other management pages used back links or overview cards. The shared menu covers management, staff, settings, QR tools, ordering, menu publishing, assignments, audit and feedback. It uses role-specific destinations, a desktop/tablet sidebar and a horizontally scrollable phone menu. Guest ordering, guest feedback, sign-in and venue selection have separate navigation. S04 supplies the controls for Add venue, a new workflow without a dedicated Stitch screen.

S13–S16 payment and help, S18 assisted ordering, S20 expediting, S23–S25 requests and recovery, and S27–S31 order actions still require their end-to-end workflows. The existing kitchen and runner pages are limited to stations and table assignment status. The management overview has no live queue yet. The editor, QR, directory and feedback differences above remain relevant.
