# Restaurant Solution • Phase One manual test and sign-off guide

**QA candidate** [develop at 972cb31](https://github.com/sabeenshrestha/restauant-solution/commit/972cb313e4108ec905e47c42c06f75f2c3e89240) · 23 December 2026 · Australia/Sydney · AUD

**[Execution log](#execution-log) reconciled for all 104 cases.** The original local sign-out failure is preserved below. [QA-01 passed its local retest](#defects-and-retests) on `39cff67`. Of 77 cases without a complete run, 67 have partial evidence and 10 have no current execution recorded. Another 26 are blocked. No whole-case passes or approvals are claimed.

**Subsequent automated evidence (24 December):** [#112 and #148 merged QA](../PROJECT_PROGRESS.md#24-december-merged-qa-evidence) passed on combined develop `d988cee` (disposable MongoDB, simulated Stripe, synthetic feedback). This is separate from the historical 104-case run below: it does not change its counts, manual case statuses, QA-01 retest or hosted/physical release gates.

### Earlier baseline • b185b90

The following preflight results belong to [b185b90](https://github.com/sabeenshrestha/restauant-solution/commit/b185b90d96052cabe806c38ee3784ddf2c47b954). They are excluded from the current totals.

**QA before the venue walkthrough** — On 23 December a temporary source copy assembled from local 6d44255 and the GitHub changes through b185b90 ran on Node 25.2.1 using local dependencies. The 41 changed source, script, config and test files matched GitHub change counts. No protected Preview or Production settings changed.

| Evidence | Result | Next check |
| --- | --- | --- |
| Jest UI and backend | 213 frontend and 86 backend passed, including staff scope, payment, contact, offline and HTTP contracts | Repeat through a browser with real test sessions. |
| Selected Node tests | 96 passed, 42 skipped without isolated test MongoDB. One phone-proxy isolation test failed to start its listener with EPERM on loopback. | Supply the disposable replica set and rerun on a host permitting loopback. Confirm proxy isolation before phone tunnelling. |
| Protected Preview • partial A01, A14 and X03 | [Deployment](https://vercel.com/sabeen-shresthas-projects/restaurant-solution-preview/J71unBV3crG8DR4E35egoZ5koWWU) matched the baseline. Anonymous GET /staff returned 200 with Staff sign-in. GET /staff/session returned 401 expired and no-store. GET /qa-missing-page returned 404. Both HTML responses supplied all six headers in §2D, including DENY, nosniff and no-referrer. | Repeat with authenticated users, guest QR and payment return in a browser. Header presence alone does not verify full policy behaviour. |
| Manual and operational | No new manual passes. No workflow result returned for the exact merge revision in this check. | Confirm candidate CI and deployed revision, run §2D, then the §1 smoke route and full log. |

**Handoff** — QA records actual results, blockers and failed evidence first. Give the venue tester the same deployment, test profiles and a clean copy of the log. Rerun failed cases and adjacent flows on the fix. Stop for money, privacy, access or quantity mismatches.

**Coverage** — 95 functional and release checks, six service rehearsals and three device/design checks. Use Find with a screen number such as S25 or a case ID such as O06.

## 1. Start here

### Phase One finish list

The [PRD](PRD.md) is the source of truth for build status. The [project tracker](../PROJECT_PROGRESS.md) records prior evidence. This guide is an execution checklist, not release approval. Keep partial checks under **Not run** unless a failure or blocking prerequisite is documented. Reserve **Pass** for a complete case on the named candidate. Prior Preview passes can inform the run; they do not close the pilot gates.

- **Payment gate (PAY-01/02/05, ORD-02/03/04):** The existing Sandbox evidence covers return-triggered dispatch, independent payments/private receipts at one table, another round, staff-assisted phone checkout, an in-flight pause/sell-out and a verified partial refund. Earlier protected Preview passed unattended Sandbox dispatch and replay (P09), paid-but-held Manager recovery (P11), and a same-bill replacement after confirmed unpaid expiry (P03). See the project tracker for exact evidence. Repeat in candidate regression; final refund and reconciliation acceptance (D08/T06) remains open.
- **Service and device QA (KIT, RUN, QUE, VEN, MEN):** K08 paid Cook modifier and note passed on protected Preview at `5c37b79`; the two-station deal and expediter evidence was captured earlier. See the project tracker. Repeat combined coverage in the full rehearsal. Run a simulated service to prove quantity counts, cancellation races, timely ready updates across devices, transfer and handover, held work and audit, and physical offline recovery. Targeted S18 390px/768px layout, table/draft and unpaid-link checks passed at `d8813d9` (P10). Runner and Manager independently passed unpaid link creation/cancellation and 390px/768px layout checks; changed-cart and service-unavailable recovery passed in hosted desktop. Repeat combined cases on physical devices in full rehearsal, plus printed QR and floor-help cases. The targeted physical-phone Clearing/Other help claim and completion passed on 22 December. Record covered substeps, including existing Preview offline conflict and audit passes, rather than reopening them as development.
- **Feedback and privacy gate (FB-03/04)** — Run synthetic consent, restricted contact, manual follow-up and erasure in protected Preview. The isolated Atlas ledger drill passed on an earlier revision. Operational restore and privacy approval remain open. Keep live intake disabled.
- **Release decision:** Confirm live payment scope, capacity, separately configured Production, backup/restore and rollback ownership, then run the physical-device rehearsal and obtain the sign-offs in section 11. Do not treat Sandbox evidence as Production approval.

1. Record the exact deployed commit, branch, URL, venue, timezone, devices and tester names. In Vercel open the deployment and match its source commit to the candidate. Reopen the chosen URL after redeployment. If it differs from this baseline, review the intervening changes and add tests before sign-off.
2. Ask the setup owner to complete section 2. Assign a guest, Cook, Runner, Manager and observer. One person can use several isolated browser profiles for regression. Use simultaneous devices for pilot timing and race tests.
3. For a short smoke test run A01, A02, V01, V07, V03, M01, G01, G03, P01–P02, P08, P10, P12–P14, K01–K04 and H01. Run F01 only with isolated synthetic feedback enabled. Stop the affected flow if identity, destination, charge or quantity is wrong. Preserve references before refreshing.
4. For full regression, run **every case** in sections 3–9, including X01–X06 and the alternatives within each row. Use a fresh bill or reset the disposable fixture between incompatible outcomes. For example, a served dish cannot then be used for a cancellation test.
5. Rehearse section 10 end to end on the release candidate. Complete section 11 with evidence, defects and signatures. A missing capability required for release is **Blocked**, even when the current interface correctly disables it.

### How to read each case

The first column identifies the test and its screen. Perform the actions in order. Record the visible result and evidence against the last column. Capture a separate result per role, device or variant when outcomes differ. Record defects against the requirement IDs in section 11.

| Test environment | Useful evidence | Limits |
| --- | --- | --- |
| Local disposable QA | Repeatable seeded roles, menu, QR and ticket checks | Synthetic login, no external mail or payment. Restart creates fresh data. |
| Protected Preview | Actual Auth0, approved test mailbox, Stripe sandbox, real devices and cross-role checks | Record deployment protection and flags. A test payment proves only the sandbox path. |
| Isolated drill | Failure injection, synthetic volume, recovery, privacy and refund simulation | Use a dedicated clone or disposable database with an owner and rollback plan. |
| Release acceptance | Approved candidate and venue devices under operational conditions | Keep unresolved live-provider and privacy requirements open until independently evidenced. |

## 2. Configuration and test data

### A. Disposable local session

From the repository root on Mac or Linux, install Node 24, npm, Git, tar and the MongoDB 8 server binary. Confirm the chosen revision exists locally. Replace CANDIDATE_SHA with the candidate commit in each command. If `mongod` is on PATH, omit its option.

```sh
git rev-parse --verify 'CANDIDATE_SHA^{commit}'
npm run qa:preview -- --ref CANDIDATE_SHA --mongod /path/to/mongod --minutes 90
```

Use the URLs printed by the launcher in **separate profiles**. Two ordinary tabs share a login. The launcher builds a committed revision and creates QA Bistro, a second venue, Super Admin, Manager, Cook, Runner and Other Venue Manager. Look for Upstairs Table 12, Ground floor Table 13, Vegetable momo at A$18 and `QA-ORDER-12` with three sent units. The seeded ticket is already about 150 seconds old. Check the overdue warning before acknowledging it. The fixture is insufficient for payment allocation tests. Save evidence before Ctrl+C or expiry. The default session lasts 30 minutes, maximum 90.

**Physical QR scan** — Start `ngrok http 127.0.0.1:34911 --inspect=false` for the guest-only listener. Run `npm run qa:preview -- --ref CANDIDATE_SHA --public-origin https://YOUR-TEST-HOST`. Display the newly generated PNG on another device. Use the phone camera and record the landing page. Regenerate after a host change. Only seeded guest links, static assets and feedback submission are supported through this tunnel. Use protected Preview for full checkout, help and staff tests. Stop both processes when finished.

### B. Hosted setup checklist for the deployment owner

Use an isolated Preview database and synthetic guests throughout. Record configuration names and verification results only. Keep credentials, cookies, raw QR images, private payment links and guest text out of tickets and screenshots.

| Area | Configure before testing | Ready when |
| --- | --- | --- |
| App and database | Choose a stable HTTPS origin for `STAFF_APP_URL`. Set `MONGODB_URI` and `MONGODB_DATABASE` to test Atlas or a replica set supporting transactions. Scope variables to the candidate environment and redeploy after changes. | Preview protection admits each tester. Staff, QR and payment return all use the chosen origin. A settings change is visible to a second profile. |
| Auth0 | Register a confidential web client with authorization code, S256 PKCE, RS256 and client-secret Basic. Allow the exact callback `<origin>/staff/auth/callback`. Set `STAFF_ISSUER`, `STAFF_CLIENT_ID`, `STAFF_CLIENT_SECRET` and `STAFF_SESSION_KEY` (32 random bytes encoded as base64). | A verified test user returns to the app. Record the chosen login method. Google and password identities may have separate subjects for the same address. |
| First admin | Use an existing test venue or provision a venue with an ObjectId, name and unique URL-safe `publicId`. Run the identity command below for the verified provider subject. Link its returned ObjectId as `staffId` to the venue ObjectId as `venueId` in `memberships`, with `role=super_admin`, `active=true` and `version=1`. Use the directory for subsequent invitations. | The admin can open venue settings. A separate user without membership sees no active access. |
| Invitation delivery | For protected Preview set `STAFF_INVITATION_EMAIL_ENABLED=true`, `STAFF_INVITATION_EMAIL_FROM` to a verified bare sender address, `STAFF_INVITATION_PREVIEW_RECIPIENT` to the approved test address, and a sending-only `RESEND_API_KEY`. | Only the approved address receives the new invitation. Initial invitation delivery needs no worker. |
| Guest payment | Set `GUEST_CHECKOUT_TEST_ENABLED=true`, `STRIPE_CHECKOUT_TEST_KEY` to a server-side Stripe test key and the correct `STAFF_APP_URL`. Select Stripe sandbox in the dashboard. | A fresh eligible bill opens test checkout. Stop if any screen indicates live mode. |
| Kitchen dispatch | On protected develop Preview set `SANDBOX_KITCHEN_DISPATCH_VENUE=shrestha-family-test`. Use exactly that venue ID, with active table, floor, published menu and valid routing. Redeploy **before** creating a bill. | A new verified payment releases one order on return or reopening. Historical bills are excluded. Automatic fulfillment without a guest return needs separate acceptance. |
| Guest feedback | Enable `FEEDBACK_QR_ENABLED=true` only in test. On protected Preview set `FEEDBACK_QA_VENUE` to the exact test venue public ID. Keep contact off except during §2D. Configure a monitored synthetic mailbox in Venue settings. | The Super Admin can issue a feedback QR and a synthetic case appears in the inbox. |
| One-case email test | Set `FEEDBACK_PREVIEW_SEND_ENABLED=true`, `FEEDBACK_PREVIEW_RECIPIENT` equal to the venue mailbox, verified `FEEDBACK_EMAIL_FROM` and sending-only `RESEND_API_KEY`. Keep the automatic worker off during this test. | Super Admin sees **Send test email** for an eligible queued case. Check actual mailbox arrival. |
| Automatic feedback | On a dedicated test worker use the same database and HTTPS app origin, sender and API key. Set `FEEDBACK_EMAIL_ENABLED=true`. Run `node scripts/feedback-notification-worker.mjs` once or add `--watch`. For scheduler testing use section 9. | New synthetic jobs leave the queue and arrive at the right mailbox. Verify automatic delivery separately from the manual button. |

**Test database preparation** — An authorised setup owner runs the following once against the isolated target using injected test configuration. Check the target first. The staff index upgrade can retire superseded invitations. Skip the identity line if the first admin is already provisioned. Replace placeholders including the angle brackets.

```sh
node scripts/staff-indexes.mjs
node scripts/table-qr-indexes.mjs
node scripts/venue-audit-indexes.mjs
node scripts/floor-request-indexes.mjs
node scripts/feedback-indexes.mjs
node scripts/staff-identity.mjs "<verified test subject>" "QA Super Admin"
```

### C. Prepare the service rehearsal

**Finding the screens** — On supported Preview, Manager → **Setup checklist** is a read-only configuration summary. It is not a payment or readiness verdict. Start at `/staff`. Choose a venue when prompted. The Manager landing page is the live queue. Use the sidebar for management tools. Cook opens Kitchen and Runner opens Deliveries. Use the account menu for personal actions. If a control is missing, check the role, active venue and flags before reporting a defect.

- Create two isolated guest profiles G1 and G2 and distinct accounts for Super Admin, Manager M1, second Manager M2, Cook C1, second station Cook C2, Runners R1 and R2, an unrelated venue Manager and a user with no access. Give one tester two venues for the chooser. Use two tabs of the same profile only where a case calls for it.
- In **Venue settings** set Australia/Sydney, open hours covering the run, Kitchen and Bar, a two-minute acknowledgement threshold, two floors and two active tables. Use Table 12 upstairs and Table 13 downstairs or record equivalents. Reserve a third table for QR rotation. Start with ordering open and Table 12 unassigned.
- Publish a plain A$18 main routed to Kitchen, A$4 drink routed to Bar, and a separate customisable dish with a required size and A$2 optional extra. Add an A$20 fixed deal with one plain main and one drink. Record configured component shares. Add a timed category, a sold-out item and an unavailable extra.
- **Standard order** — three plain mains and one drink cost A$58 and create four units. **Deal order** — two deals cost A$40 and create two Kitchen and two Bar units. Use these as independent control totals. Record the bill, order, table, station, role and timestamps for each. Make fresh orders for cancellations, transfers and outage tests.
- Use the phone camera, a printer, Android Chrome, iPhone Safari, iPad Safari, Android tablet and a desktop browser. Keep a second device online to observe offline tests. Synchronise clocks. Record actual browser/OS versions, network and any missing devices.
- For cases needing historical data, failed jobs or unusual volumes, have the QA owner prepare synthetic fixtures in a disposable environment. Confirm the starting counts before testing. If unavailable, record **Blocked** with the missing fixture and owner.


### D. Special tests and safe reset

Run one configuration at a time. Record the flag names, deployment revision, operator, expected outcome and reset check. Use disposable fixtures for limits, clock changes and failures. Never change a shared device clock, exhaust a shared Preview quota or test live payments.

| Cases | Setup and procedure | Reset |
| --- | --- | --- |
| P09 | With payment owner approval use the dedicated Sandbox relay in [Setup](../README.md). Keep restaurant Preview protected. Allow only the dedicated relay project to reach Preview through Trusted Sources. Subscribe the relay’s /api/stripe endpoint to checkout.session.completed in Stripe Sandbox. Match STRIPE_SANDBOX_WEBHOOK_SIGNING_SECRET between relay and restaurant Preview. Set RESTAURANT_SANDBOX_RELAY_ENABLED=true only on the stable relay deployment. Redeploy both and verify the target before payment. | Disable the temporary destination and relay flag, withdraw temporary access and confirm previous settings. Never alter restaurant Production. |
| A14–A15 | Run staff indexes on isolated test MongoDB. Verify the staffSessions expiry index. Restrict the provider trial to the approved app and test user. After a successful challenge the provider must issue Boolean true for https://restaurant.sabeenshrestha.info/claims/mfa. Only then set STAFF_MFA_REQUIRED=true on that isolated build. Keep an admin recovery path. | Restore scoped provider rule and original flag, redeploy, retire test sessions. Test account recovery and global revocation separately. |
| F09–F11 | Configure the independent, verified ledger per F07–F08 first. In protected Preview set FEEDBACK_QR_ENABLED=true, FEEDBACK_QA_VENUE and FEEDBACK_CONTACT_QA_VENUE to the same synthetic venue public ID, and FEEDBACK_CONTACT_QA_ENABLED=true. Keep both mail flags off and workers stopped. Use only example.test or example.invalid addresses with explicit consent. | Close and verify erasure. Disable contact and intake flags and check the test card again. Run F03–F05 in a separate mail configuration. |
| X01–X02 | Use §2C accounts and a second isolated venue with similar names but distinct objects. Inventory the candidate’s implemented route methods. For each use a row below and its corresponding UI case. Where the UI hides an operation use the approved local contract fixtures. Keep unexercised database and hosted variants open. | Retire temporary memberships after owner checks. Keep method and outcome, never tokens or requests. |
| X03 | Check enforced Content-Security-Policy, frame denial, Strict-Transport-Security on HTTPS, nosniff, no-referrer and Permissions-Policy against [the candidate check](https://github.com/sabeenshrestha/restauant-solution/blob/b185b90d96052cabe806c38ee3784ddf2c47b954/scripts/check-browser-headers.mjs). Inspect the actual app document, excluding the hosting login page. | Remove test captures containing sensitive values. |
| X04 | In a test event stream compare four and five permission rejections in one evaluation window. Expect a warning at five. Use a separate stream for the missing heartbeat. Evaluate with the command below, restore the scheduled test heartbeat, and check the alert channel. | End the exercise, confirm normal health and restore the original monitor settings. |

**Engineering preflight** — Use the candidate checkout with installed project dependencies. Inject STAFF_TEST_MONGO_URI only through the approved test runner for a disposable transaction-capable replica set. Tests may create and remove test databases. Without this dependency, record skips. Use local fixtures for clocks, limits and malformed requests. The last command needs an approved synthetic event export.

~~~sh
npm run test:frontend -- --runTestsByPath qa/jest/frontend/assisted-order.spec.jsx qa/jest/frontend/payment-handoff.spec.jsx qa/jest/frontend/feedback-contact.spec.jsx qa/jest/frontend/service-offline.spec.jsx
npm run test:backend -- --runTestsByPath qa/jest/backend/staff-session.spec.mjs qa/jest/backend/guest-checkout-security.spec.mjs qa/jest/backend/http-contracts.spec.mjs
node --test test/staff-session-db.test.mjs test/guest-checkout-security.test.mjs test/directory-body.test.mjs test/feedback-case-workflow.test.mjs test/offline-replay.test.mjs test/security-monitor.test.mjs test/qa-preview.test.mjs
node scripts/security-evaluate.mjs --require-queue-heartbeat < security-events.jsonl
~~~

| Method and action | Case / fixture | Role and venue | Expected access | Actual result and unchanged data check | Evidence / retest |
| --- | --- | --- | --- | --- | --- |
| | | | | | |

## 3. Staff access, directory and shared navigation

| ID | Screen and scenario | Steps in order | Expected result and evidence |
| --- | --- | --- | --- |
| A01 | S01 · Auth0 | On Preview open /staff signed out. Sign in as C1, then reopen /staff directly and in a new tab. Repeat as R1 and M1. Sign out and use Back, then refresh a protected link. | Only a signed-out visitor sees the sign-in form. Valid sessions reach Kitchen, Deliveries or Management without signing in again. After sign-out protected data and writes are unavailable. |
| A02 | S02 · Membership | Use an account with zero, one and then two active venues. Select the second venue. Disable that membership from a separate authorised account and revisit its saved URL. | No access offers Switch account. One venue opens directly. Multiple venues show only permitted choices. Revocation prevents subsequent protected access. No self-assigned role. |
| A03 | S01 · Error recovery | Cancel hosted sign-in. Retry. In isolated QA use an expired session, then an unavailable provider. Restore service and sign in again. With a valid session revisit a completed callback using browser history. | Failure and expiry give a clear recovery path. No redirect loop. A stale callback cannot sign out the active user. Never capture callback tokens. |
| A04 | S01–S02 · Two tabs | Start sign-in in tab A and then B in the same profile. Complete A first, then B. Switch accounts or sign out in B. Focus A and try its old action. | The older attempt cannot invalidate the newer flow. A refreshes or blocks old work. No action is attributed to a different staff member. |
| A05 | S02 · Protected link | Open a synthetic feedback case link while signed out. Sign in as its Manager. Repeat as Runner and unrelated Manager. Try an external returnTo value and repeat with a dotted venue ID. | Only the authorised Manager reaches the requested case. Other users see safe access guidance. External targets are ignored. Check the same link with an existing session. |
| A06 | Shared header and profile | Open avatar → Profile. Edit name, upload a small JPEG, save and reload. Try blank name and an unsupported file. Open Help and Notifications. Check contextual Save and Publish on editable pages. | Valid change persists for that account. Invalid input gives feedback. Private photo and name changes grant no access. Management notifications open relevant attention results. Read-only pages avoid misleading saves. |
| A07 | S03 · Invite and claim | M1 opens Staff directory → Invite staff. Submit invalid email, then invite a verified test Runner with a venue name. Attempt a duplicate. Try unverified or different login first, then the invited login via /staff. | Only one pending row. Only the correct verified identity claims access. A repeat visit leaves one active membership. M1 can invite Cook/Runner. Super Admin can also invite Manager. |
| A08 | S03 · Invitation email | Using section 2B, create a new invitation to the approved inbox. Inspect sender, venue and link. Repeat on isolated builds with delivery off, a mismatched recipient and a failing sender. Reopen the drawer. | One expected arrival for the enabled case. Link leads to staff sign-in. No credentials in mail. Failure leaves access pending with a shareable sign-in link. Opening, reactivating or accepting does not resend. |
| A09 | S03 · Directory and stale edits | Focus or hover the directory search. Filter by name, status and role. Select an employee, open Edit access, then exclude them. In another tab change their role while a confirmation is open. Try the stale save. | Hidden selection closes. A changed or removed employee cannot receive an old edit. Identical names, blank legacy names, spacing variants and reused emails have distinguishable staff references in list and controls. |
| A10 | S03 · Returning staff | Deactivate a test Cook. Invite the same address. Review the former employee and choose reactivation. Repeat with a second identity using that address and explicitly choose replacement. Try to reactivate the former person while replacement is pending. | Returning identity retains its history. A replacement needs explicit confirmation. Conflicting activation is blocked. Former identity cannot take the new invitation. Verify effective role by signing in. |
| A11 | S03 · Old invitations | Cancel a replacement, reactivate the former employee and revisit the stale review. In a disposable legacy clone include a reopened invitation superseded by a newer claim. Run the staff index upgrade twice and review the directory. | Cancelled review cannot recreate access. Superseded rows no longer reserve email or reopen. A legitimate fresh invite succeeds once. Repeat upgrade has no extra effect. Capture row counts and audit references. |
| A12 | S03 · Shift and staff history | Open My shift. Clock in, repeat from a stale tab, act on a ticket and clock out. M1 corrects the venue display name. Reopen the directory and inspect recent activity at both venues. | One open shift at most. Times, ticket reference and recent venue actions match this person. Venue name correction stays scoped. Global profile and another venue’s activity stay separate. |
| A13 | Shared permission checks | Copy authorised management paths for settings, QR, directory, audit, refunds and feedback. Open as Cook, Runner and unrelated Manager. Try another venue’s ticket or case. Remove access in a second profile during an edit. | Restricted pages deny access or return a safe missing-page response. Inspect failed responses for sensitive content. No cross-venue records or writes. Manager settings remain read-only. |
| A14 | Session lifetime • S01–S03 | Run staff indexes from §2B. Open two tabs as M1. Sign out of one and try a protected save in the other. Sign in again, leave a polling board untouched for 30 minutes and focus it. Separately keep a test session active every 15 minutes through eight hours. Record last interaction, issue and expiry times. | Sign-out invalidates both tabs of that session. Polling cannot keep a session alive. Activity extends idle time only. At absolute expiry protected work requires fresh authentication. No stale write. |
| A15 | Privileged MFA • protected test application | Identity owner scopes an Auth0 challenge to the test app and enrolled test admin with a recovery operator. Configure the Boolean claim in §2D and enable enforcement on the isolated build. Try the existing non-MFA session, cancel a challenge, then complete fresh MFA. Exercise recovery with the owner and restore the original policy. | Old or cancelled access cannot reach protected data. A challenged admin reaches only assigned venues. Record recovery, separate-device revocation and rollout approval independently. |

## 4. Venue, QR codes and menu administration

| ID | Screen and scenario | Steps in order | Expected result and evidence |
| --- | --- | --- | --- |
| V01 | S04 · Venue settings | Super Admin opens Venue settings. Edit name, timezone, hours, floors, tables, station and feedback recipient. Try empty names, invalid hours and invalid email. Save valid data. Return focus to a Manager tab. | Valid values persist after reload and Manager refresh. Invalid fields explain the error. Sidebar highlights each selected section. Manager cannot save settings. |
| V02 | S04 · Add venue | In an isolated setup choose Add venue as Super Admin. Supply a unique test venue, floors, hours and stations. Save and revisit the venue chooser. Try the same entry as Manager. | A distinct venue starts paused. Check creator access, empty independent data and original venue intact. Ordinary Manager cannot provision a venue. |
| V03 | S05 · Table card | Open QR library as Super Admin. Choose Table 12, issue or view the current code, download PNG and print. Scan the physical card on both phone platforms. Repeat with Table 13. | Exactly the selected card prints without staff navigation. Current code opens the right venue, floor and table anonymously. Confirm the visible destination before adding food. |
| V04 | S05 · QR replacement | Keep an old test code and open cart. Replace the code on the spare table. Scan both codes, refresh the old page and attempt review. Try an inactive table and an invalid code. Check Audit history. | Only the active current link admits new work. Old links fail safely. No silent change of table. Issuance and replacement are traceable. Never rotate a live card for this test. |
| V05 | S06 · Pause and resume | Open a cart and a separate paid ticket. Cancel the pause confirmation, then confirm pause as M1. Refresh or refocus the guest page, try checkout and complete the paid ticket. Resume within hours and again outside hours. | Cancel has no effect. Pause blocks new checkout with explanation. Existing paid work remains available. Resume respects hours. Both state changes appear in audit. |
| V06 | S04 · Concurrent settings | Open two Super Admin edits at the same revision. Save one then the other. In an isolated clone retire the venue during a pending assignment, QR replacement or settings save. Reopen saved URLs. | A stale write cannot overwrite a newer change. Once inactive, access and new writes are denied. Verify the final state and audit order. Restore the fixture through its owner. |
| V07 | Setup checklist • S04 | Use a new paused test venue. As Manager open Setup checklist. Follow each incomplete item to its destination. As Super Admin complete a missing setup item and return as Manager. Repeat with all listed items complete but ordering paused. | Status reflects saved data after refresh. Checklist offers navigation without privileged edits. Completion cannot silently open ordering or certify payments. |
| M01 | S07 · Publish | As M1 create the menu from section 2C. Add a description, photo, dietary label, allergen and station. Preview before publishing. Check the guest view before and after Publish. Repeat in Runner Browse menu. | Draft stays private. Published price, routing, labels and imagery agree. Broken photo has a usable fallback. Staff browsing is read-only. A missing station must block an unsafe checkout. |
| M02 | S07 · Timed service | Set a category window to start and end during the run in venue time. Keep one phone in another timezone. Check both guest and assisted views just before, inside and after. Restore the schedule. | The venue clock controls visibility. Closed service gives appropriate guidance and next opening where known. An old cart cannot buy unavailable items. |
| M03 | S08 · Choice rules | Add required size, optional extras, price differences and sold-out options. Try invalid prices or inconsistent limits. Publish valid values. Change availability and republish. | Only valid choices publish. Guest sees required selection, correct price increments and disabled sold-out options. Verify the new revision and audit. |
| M04 | S08 · Fixed deal | Build the A$20 deal. Try to include the dish with choices, then use fixed items. Check shares and station mapping. Publish. Sell out a component and then restore it. | Incompatible components are blocked with guidance. Shares sum to A$20. An unavailable component prevents stale deal checkout. Restoring availability restores the eligible deal. |
| M05 | S07–S08 · Protect drafts | Edit a dish, filter it out, then clear the search. Try header, profile, sidebar and reload while dirty. Cancel navigation. Have a second editor publish first. Attempt to publish the older draft. | Hidden selection is explained and edits remain recoverable. Leaving requires a deliberate decision. Stale publication offers comparison and explicit reload. Neither editor silently overwrites the other. |

## 5. Guest ordering, payments and recovery

| ID | Screen and scenario | Steps in order | Expected result and evidence |
| --- | --- | --- | --- |
| G01 | S09 · Anonymous menu | Scan current Table 12 QR in a fresh browser. Review location, images, categories, All and Deals, dietary details and unavailable dishes. Refresh after a menu update. Open table help. | No registration required. Table remains visible. Sold-out items cannot be added. Refresh shows current service state without changing the diner’s destination. |
| G02 | S10 · Customise | Open the customisable dish. Try Add without size. Choose size and extra, add a note, change quantity to two. Try an unavailable option. Add two fixed deals separately. | Required choices enforced. Total equals two times the selected unit price including extras. Deal total A$40. Inspect notes and selections again in the cart. |
| G03 | S11 · Cart persistence | Build the standard order. Check total and table. Reduce mains to two, remove drink, restore quantities and reload. Disconnect, reopen the loaded cart and try checkout. Reconnect and retry review. Scan another table in a distinct session. | Totals progress A$58 → A$40 → A$36 → A$58. Same-device draft survives ordinary reload. Offline state explains retry. No offline charge or cross-table disclosure. |
| G04 | S12 · Price and availability | Add a main, custom dish and drink. Raise main from A$18 to A$19 and sell out the selected extra. Review on guest device. Cancel, reopen, repair or remove the affected line and explicitly accept. Change deal contents on a separate draft. | Old and proposed totals differ visibly. Unchanged drink survives. Cancel retains the draft. A changed deal requires fresh selection. Checkout uses only the acknowledged current total. Restore prices. |
| P01 | S13 · Bill and duplicate taps | Use protected Preview with checkout and dispatch enabled. On a fresh standard cart confirm location, open Ready to Pay and record reference. Double-tap checkout, return without paying and resume the same bill. | One venue label, location, itemised A$58 and one usable Stripe test session. Check the sandbox dashboard. No paid ticket appears before verified success. |
| P02 | S14 · Successful payment | Complete P01 with Stripe test card 4242 4242 4242 4242, a future expiry and any three-digit test CVC. Return to the app. Reopen and refresh twice. Compare Stripe, guest, Manager and both stations. | One successful A$58 sandbox payment, one associated paid order, three Kitchen mains and one Bar drink. Rechecks create no extra payment or ticket. Record identifiers and times separately. |
| P03 | S13–S14 · Decline, expiry and safe replacement | Use a fresh bill and a Stripe Sandbox decline card. Resume the same session while it is open. Use a separate unpaid attempt and let it expire or have the authorized Sandbox owner expire it. On the original device confirm the provider shows unpaid/expired; use **Try payment again** and complete one Sandbox payment. Check a separate uncertain attempt without starting another checkout. | Decline can resume the same session. Confirmed unpaid expiry keeps the original bill/reference and only the valid replacement can be paid. Stripe and the app show one successful payment and at most one dispatch. If the initial status is uncertain, do not pay again. |
| P04 | S14 · Lost return | Interrupt guest connectivity immediately after submitting a sandbox payment. Check the provider independently, then restore connectivity. Reopen the same private bill on the original device and check again. Repeat with temporarily unavailable status lookup. | Uncertain state stays Checking payment. No second payment is requested while uncertain. Verified success recovers once. Record whether dispatch required reopening. Do not pay a second time to clear a spinner. |
| P05 | S06/S12–S14/S18 · Service changes | Test pause, sell-out and price change before opening checkout. Repeat with Checkout already open: pause service and sell out one of two items before completing the Sandbox payment. Compare the saved snapshot, queue, and Manager refund review. Restore price, availability and ordering. Use P11 for the retired-route variant. | New payment is blocked or requires fresh cart acceptance. The verified in-flight payment retains its original charge; fulfil only eligible units and route the unavailable units to cancellation/refund review without automatic refund. |
| P06 | S13–S14 · Dispatch limits | Run a new two-deal order. Compare station shares and quantities. In separate builds check a disabled gate, a different venue and an older pre-dispatch bill. Reopen each. Try an unrelated guest session. | Eligible deal routes two units to each station once. No retroactive or wrong-venue release. Capture any missing modifiers or preparation notes. A fresh table scan cannot reveal a private bill. |
| P07 | S15 · Receipts and independent rounds • release gate | Use two isolated guest browsers or physical phones on the same table QR. Pay independently in Sandbox. Check each own receipt, then open each copied URL in the other browser and in a fresh session. In G1 choose **Start Another Round (New Receipt)**, pay for the new basket and reopen the original receipt. | Each buyer sees only their own paid receipt. Other sessions see the generic receipt recovery message and no details. Another round creates a new order, payment and receipt; the old record is unchanged. Paid-order corrections go through staff. |
| P08 | S18 · Assisted order • release gate | As Runner or Manager open **Browse menu → Start assisted order (Sandbox)**. Select a valid table and add routed items. Confirm **Pay Link** cannot open before submission. In **Diner Review Summary**, choose **Submit Order & Generate Guest Link**; verify QR, copy and full-screen views. On a guest phone open the link, select **Open bill on this device**, verify total and table, pay once in Sandbox and check the staff status. Repeat on a fresh unpaid link: cancel before opening Stripe, then verify it no longer admits new checkout. | QR/link is specific to one draft and sends no charge on its own. The guest pays without re-entering items. The same reference reaches the kitchen once after confirmed payment. A paid or cancelled link cannot start a new charge; after Checkout opens, use payment status, not a fresh bill. Record missed physical-device or role variants separately. |
| P09 | PAY-01 · No guest return • release gate | Only run when the payment owner authorizes a signed Sandbox webhook path to the isolated protected Preview. The code-only relay is not evidence of delivery; if no path is configured, record **Blocked**. Complete one Sandbox checkout, close the guest browser before it reaches the app, and do not reopen that bill, receipt or staff control that rechecks payment. Observe the Stripe delivery and kitchen queue independently; ask the owner to retry the same Sandbox event. | Verified signed delivery dispatches the original paid order exactly once without guest return or manual reconciliation. Record delivery result, times and station counts. Replay leaves one charge/order/dispatch. Do not disable deployment protection. |
| P10 | S18 · Table card, categories and draft counts | On the exact merged Preview, open as Runner and Manager at 390px and iPad Mini 768px, then desktop. Select a table, use **Change**, cancel, then choose a different table. Add a dish twice and one with selected choices; decrement from Diner Review until zero. Filter by each category. Compare open, changed-cart, unavailable and Pay Link states with Stitch using disposable fixtures where needed. | Selected table shows Ready and Change; changing table keeps draft items and updates destination before submit. Category chips wrap; no clipped Add or horizontal page overflow. Teal tint and ×1/×2 reflect this draft, including modifier variants, and disappear at zero. Unavailable lines must be explicitly removed before accepting a fresh total. No invented GST or headcount. |
| P11 | S18/S28/S31 · Held paid order | In the isolated test venue open Stripe Sandbox for a routed item, then retire only its temporary destination. Complete one payment and return. As Manager find the exact order in **Order & payment lookup**, open the held refund decision and inspect the expediter. Repeat status check without issuing a refund. Restore the test menu/station. | Verified amount, table and reference are preserved. One held order and one actionable decision, no invalid kitchen ticket, no auto-refund and no duplicate on recheck. This does not pass P09. |
| P12 | One-time handoff • S18/S13 | Create one Pay Link. Open it on G1 and G2 before claiming. Compare the unopened pages. On G1 select **Open bill on this device**. Try the same action on G2. Reload G1, pay once, then check status on the issuing staff screen. Repeat with simultaneous claims on a new link. | Merely viewing does not claim or charge. Exactly one browser gets access. The other sees safe recovery guidance without private data. Issuer sees the verified result. Retrying as owner creates no duplicate. |
| P13 | Session change • S18 | R1 prepares a draft. Change the staff account or venue in another tab. Return to the stale tab and try submit. Repeat during status refresh and cancellation of a fresh unpaid link. If the app already navigated away, use the scoped request fixtures in §2D to exercise the stale response. | No work under the new identity. A stale response prompts reload and does not silently submit the draft. Recheck the original bill before retry. No duplicate, foreign details or accidental cancellation. |
| P14 | Guest food progress • S14 | Leave a confirmed dispatched guest order open. C1 starts and finishes a dish. Observe G1 without reloading, then reopen. Compare with K01 and K03. Repeat with an unpaid bill and a paid held order. | Only confirmed progress appears automatically. No misleading kitchen stage on unpaid or held bills. No new payment request or extra ticket. Record actual delay separately from staff timing. |
| P15 | Payment limits and recovery | Use the disposable quota fixtures in §2D. In one five-minute window test the table boundary at 24 new preparations and the next attempt. At the limit reopen an existing eligible bill. Check a different venue and repeat after the window resets. Include competing assisted claims and the established owner. | Excess new work is limited before bill creation or Stripe contact. Existing bill recovery has a separate allowance. Owner access still works. No private links in logs. Other venue unaffected. |

## 6. Kitchen, dashboard, deliveries and table help

| ID | Screen and scenario | Steps in order | Expected result and evidence |
| --- | --- | --- | --- |
| K01 | S19 · Station board | Open the new A$58 order on C1 Kitchen and C2 Bar. Check table, station, reference, elapsed time and quantities. Acknowledge Kitchen only. Start three mains and mark two ready. Try to ready more than remain. | Acknowledgement is distinct from preparation. Kitchen shows one preparing and two ready. Bar stays independent. Excess quantity is rejected. Inspect notes and modifiers on a custom order. |
| K02 | S20 · Expediter | M1 selects the same order from the queue and by reference. C2 acknowledges, starts and releases the drink. Serve the drink first. Check a missing reference and a foreign venue order. | Whole-order detail shows both stations, served drink and each main’s stage. No expedited override, unrelated order or duplicate line. |
| K03 | S21/S26 · Partial service and timing | Keep Runner and Manager foregrounded before K01. Record the instant Cook confirms ready and each receiving screen updates without refresh. After K02 serve the two ready mains. Complete and serve the final main. | Each connected view updates within 30 seconds. After the drink, three units remain. After two mains, one remains. Final active count returns to its starting value. No unit can be served twice. |
| K04 | S26 · Stage arithmetic | Use one order with two ready units and one cooking. Compare All active, In preparation, Ready at pass and Sent to kitchen to known fixture counts. Serve the two ready units. In a fresh three-unit order leave one cooking, one served and one cancelled with refund review open. Exercise paging with K07. | One distinct order across All active; it appears once in each relevant filter. The card shows 3 outstanding across stages, then 1 after serving two. The mixed order shows 1 outstanding during refund review. Do not count cancelled/served units. |
| K05 | S27 · Missed acknowledgement | Set warning to two minutes. Disconnect a Cook before sending a new ticket. Observe before and after threshold. Open detail as M1. Reconnect and acknowledge once. Repeat at five minutes on a fresh ticket. | Correct station, stale check-in, table, wait and quantities. Alert appears at configured threshold allowing a refresh cycle, then clears on Cook acknowledgement. No Manager acknowledgement override. Restore two minutes. |
| K06 | S19/S21 · Filters and stale screens | Switch Kitchen → Completed → active work, pick one station then All stations. Filter Runner by floor and serve its last ready dish. Interrupt a refresh on a fresh, uncached device. | Selected tab changes content. Reset reveals all appropriate tickets. An empty floor filter is recoverable. Failed loads show stale or unavailable state, never a false empty queue. |
| K07 | S19/S21/S26 · Volume drill | Seed two paid orders with 241 components of three units each, including a final ready component on the next page. Compare Manager totals, navigate all pages, serve the last three ready units and interrupt one page fetch. | Initially two distinct orders and 723 units. Then 720 outstanding if no other changes. Later pages remain reachable. A partial refresh must not silently drop work. Repeat at venue-agreed peak load. |
| K08 | S10/S19–S20 · Paid station ticket with customisation | Buy one separately routed dish with a real required modifier, an optional extra and a short synthetic preparation note on protected Preview. Use a fixed two-station deal in the same or a separate order, with known component quantities. Inspect the Cook workspaces and the expediter. | Correct dish and units reach each intended station with the paid reference, table and waiting time; selected modifiers and note survive into the Cook ticket. Do not add a configurable dish to a fixed deal just to manufacture this fixture. Record the paid snapshot and station counts. |
| R01 | S22 · Table ownership | At an unassigned table have R2 serve one ready unit. M1 assigns the table to R1. Save unchanged Runner access. Try a new delivery as R2, then R1. Review audit. | Any eligible Runner can serve unassigned work. After assignment only R1 can deliver food. Unchanged access preserves assignment. Server rejects stale R2 actions. |
| R02 | S22 · Handover | Leave outstanding food. M1 selects R2 and cancels confirmation, then confirms. Attempt a stale edit by M2. R1 tries the old delivery. R2 refreshes and serves. | Cancelled handover changes nothing. Exactly one effective assignee. New owner sees remaining food. Stale edit and former owner cannot modify it. Order table and served history stay intact. |
| R03 | S22 · Deactivation | Assign R1 to a table and save R1’s active membership without edits. Verify the assignment still holds. Clock in as R1, deactivate R1 and check access, shift and effective assignment. Reactivate R1 with the same role and inspect the table. For a second pass, reassign the table to R1, deactivate R1, assign the table to R2 while R1 is inactive, then reactivate R1. | An unchanged active-membership save preserves ownership. Deactivation removes R1’s effective assignment and prevents R1 from serving; check staff clock-out separately. Reactivation does not restore the old assignment. In the second pass, R2 remains assigned after R1 is reactivated. |
| H01 | S16/S23 · Water, clearing and help | Before ordering, use Table help → Request water, Clear plates and Request help separately. Repeat one request after a network interruption. Repeat after payment. Check Manager and Runner views. | Each type has its own confirmation, table and time. No duplicate open request of the same type. One request’s completion does not close another. Respect any short retry delay. |
| H02 | S23 · Concurrent claims | Assign food delivery to R1. Have R2 and another eligible staff member claim the water request at the same time. Filter by type and owner. Have the winner complete it twice. Check M1’s list. | One claimant. A different staff member may bring water without receiving food rights. Completion counts once. Remaining requests stay visible. No reassignment of the dining table. |

## 7. Offline work and Manager reconciliation

| ID | Screen and scenario | Steps in order | Expected result and evidence |
| --- | --- | --- | --- |
| O01 | S24 · Prepare and disconnect | Use fresh paid work. While online open Kitchen and Deliveries on separate physical devices. Confirm last sync and cache the test ticket. Disable Wi-Fi and mobile data on one device only. Keep M1 online. | Offline indicator, last sync and cached ticket visible. Record device, local time and authoritative starting counts. A desktop network emulator is a separate result. |
| O02 | S24 · Cook replay | While offline acknowledge, start and ready an eligible cached quantity in sequence. Inspect Sync Queue. Reconnect, observe server state on M1, then disconnect and reconnect again. | Waiting to sync is visible before reconnect. Dependent actions apply in order once. No extra quantity or duplicate ticket after the second reconnect. Verify final queue and audit. |
| O03 | S24 · Runner replay and restart | Assign R1 and cache a ready unit. Disconnect R1 and record one delivery. Close and reopen the app while offline. If launch fails, record that separately, reconnect, reopen the same profile and verify twice. | Pending work must survive restart. Only one unit is served after recovery. Cold offline launch is a known gap. A warm-tab pass cannot close the restart criterion. |
| O04 | S24 · Shared device | Queue R1 delivery offline. In a controlled test interrupt replay and change role, session or venue before sync. Open the same browser as R2. Restore R1’s eligible access and reconnect. | R2 cannot see or submit R1’s pending work. No silent loss or cross-account replay. Original actor recovers or receives a reviewable conflict. Do not clear browser storage while actions remain. |
| O05 | S24 · Large queue | Use 13 independent eligible actions on cached work. Interrupt the first replay request, then reconnect normally. Repeat with device clock 45 seconds ahead and behind on a test device. Restore automatic time. | All 13 results accounted for across batches of at most 12. No duplicated effects. Show remaining or blocked actions distinctly. Check stale and prolonged outage guidance, including manual coordination. |
| O06 | S25 · Cancellation conflict | Cache one ready unit with assigned R1. Disconnect R1 and record it served locally. M1 cancels the same unit online before reconnect. Reconnect R1. Open Manager → Conflict review → Open. Compare reported delivery with current state. Retain the server result with a reason. | One open conflict after replay. Cancelled unit cannot be served by correction. Resolved view and audit preserve the report and decision. No automatic financial change. |
| O07 | S25 · Confirm actual delivery | Cache three ready units. Offline R1 reports one delivered. In a second online R1 session serve a different unit on the same ticket to advance its version. Keep the assignment unchanged. Reconnect. M1 reviews available ready balance, verifies delivery, selects correction and a reason. | If eligible, ready decreases by one and served increases by one exactly once. M2’s stale confirmation cannot reapply it. If no conflict is generated record fixture failure and repeat with a prepared stale delivery report. |
| O08 | S25 · Protected resolution | Use another conflict. Change the table assignment after opening review. Try to confirm the old resolution. Inspect blocked dependent actions and both Open and Resolved filters. Try as Runner. | A changed review requires refresh. No forced delivery at a different assignment, no financial edits, no double resolution and no Runner access. Keep unresolved reports visible until reviewed. |
| O09 | Shared tablet retention • S24 | On an isolated tablet cache visible ticket details and queue a delivery. Switch account, sign out and revoke access in separate runs. Inspect the screen and stored snapshot after each. With clock-controlled fixtures compare just under two hours, two hours and a pending action older than seven days. Reopen twice. | Expired or changed access removes snapshot and identifying labels. Unresolved actions survive with redacted details. A report older than seven days cannot replay automatically. Reconcile it with the Manager before cleanup. |

## 8. Lookup, transfer, cancellation, refunds and audit

| ID | Screen and scenario | Steps in order | Expected result and evidence |
| --- | --- | --- | --- |
| D01 | S28 · Order lookup | M1 searches by exact order reference, then table and venue-local time covering that order. Try a range over three hours, no match, uncertain payment, more than 30 results and a failed connection. | Correct saved summary and distinct rounds. Invalid range rejected. Narrow a truncated result. Uncertainty is visible. No guest secrets, live provider action or payment mutation. |
| D02 | S29 · Transfer | Create two paid orders at Table 12. Serve one unit of the first. Select only that order, review remaining food and choose Table 13. Cancel, then confirm. Compare Kitchen, Runner, lookup and audit. | Only chosen order moves. Original table remains in history. Served quantities stay served. Second order remains at Table 12. New destination and its Runner assignment govern remaining service. |
| D03 | S29 · Stale destination | Open transfer in two sessions. Complete one elsewhere or retire the intended destination before submitting. Try current, inactive and foreign tables. | Only eligible destinations are selectable. Stale transfer requires review. No duplicate movement or cross-venue access. |
| D04 | S30 · Partial cancellation | Start with three mains. Serve one, leave one cooking and cancel one unserved unit with a reason. Repeat on fresh orders for sent, preparing and ready stages. Attempt zero, excess, served and missing-reason cancellations. | One served, one preparing, one cancelled yields one outstanding. Only the selected stage decreases. Audit records actor and reason. One decision opens per accepted cancellation, independent of refund status. |
| D05 | S30 · Deal and race | Cancel a drink component from a paid deal. Compare its stored share and remaining main. On a different last ready unit submit Runner serve and Manager cancel simultaneously. Repeat reversing order. | Only the chosen component changes. Unreconciled money is flagged for review. Exactly one competing action wins. Loser reloads the current state before retry. No negative counts or second decision. |
| D06 | S31 · Decision ledger | Open Refund decisions for D04. Review order, suggested amount and history. Try closing without a reason, then choose the appropriate test reason and confirm. Repeat the old action in another tab. Inspect Already Acted On. | One recorded decision and actor. No money moves on close. Duplicate or stale actions are blocked. Runner and unrelated Manager cannot access the ledger. |
| D07 | S31 · Local simulation only | Use the special fixture below. Confirm A$20 on one decision, check Pending twice, then completed. Repeat with the failed outcome. Attempt over-limit amount, another simultaneous reservation and a duplicate confirmation. | One reservation. Completion consumes only that amount. Failure releases it and shows Follow-Up. No duplicate refund or change to served history. Verify simulation controls unavailable on hosted Preview. |
| D08 | PAY-05 · Stripe Sandbox refunds • release gate | With the authorized Sandbox payments owner, use a fresh refundable partial-cancellation case and a distinct full-refund case. Compare proposed allocation, verify currency and paid reference, submit once, retry safely and compare provider, Manager record, private receipt and audit. Use a provider stub for failed or ambiguous outcomes; check that Runner cannot access refund controls. | Only eligible verified Sandbox payments can be refunded. No over-refund, duplicate or lost decision; served history survives. Receipt and staff status show verified results. Prior partial test is evidence for that slice only. Obtain separate live approval; no Production or manual payout from this guide. |
| D09 | S32 · History and search | Change a test venue name and two same-floor table labels using distinct punctuation or accents. Issue and replace a QR. Pause/resume. Open Audit, select events, use Older/Newer, type filter, literal search and Clear. Search an event beyond page one. | Distinct before/after labels, venue-local time, responsible actor and permitted detail. Correct page and selection. Follow continuation pages even when a filtered page has zero matches. Include a fixture with over 150 tables. |
| D10 | S32 · Date and CSV | Choose the same From and To venue date. Verify records either side of midnight, export matching CSV and compare with filtered pages. Try reversed dates and an oversized export. Open as another venue Manager. | Inclusive local day, matching safe columns and rows. No private payloads. Oversize requests ask for narrower filters instead of returning a partial file. Check over 2,000 events, 120 reads or 8 MB with prepared data. |

## 9. Feedback, email and privacy

| ID | Screen and scenario | Steps in order | Expected result and evidence |
| --- | --- | --- | --- |
| F01 | S05/S17 · Feedback entry | Super Admin issues the separate feedback card. Scan and submit a food complaint, service complaint, suggestion and compliment using synthetic text. Try blank message and optional table or order fields. Copy each reference. | Correct venue, category validation and unique reference. Anonymous submission works. Immediate help points to staff. Feedback does not create a food order or a live help request. |
| F02 | S17 · Interruption and replacement | Interrupt submission after sending and retry the same form. Save old code, rotate it and scan both. In an isolated race retire the venue or replace QR before the pending submission commits. | One saved case per accepted submission. Old card and inactive venue cannot create later cases. Old download disappears during replacement. Check queued notification count against accepted references. |
| F03 | S33 · Inbox and test delivery | Use manual Preview email setup. M1 searches by exact reference and filters All, New, Assigned, Resolved and delivery attention. Super Admin chooses Send test email on a queued case. Check the approved mailbox and open its staff link signed out. | Matching case and one actual arrival. No contact or raw guest message in email. Authorised return reaches the case. Ordinary Manager cannot trigger the restricted Preview send. |
| F04 | S33 · Retry and retirement | In an isolated worker use controlled provider failure. Submit feedback and run the worker. Check attention view and header link. Restore delivery, retry the same case and drain. Repeat with venue deactivated before retry. | Case retained, failure discoverable and retry uses the same reference. No duplicate case. Successful retry reaches the correct mailbox once. No new retry for retired venue. |
| F05 | S33 · Scheduler and health | Follow the monitoring drill below. Verify unauthorised requests, disabled mail, normal run, stalled queue, missing scheduler secret, rate limit and recovery. | Health and alert transitions agree with the configuration. Record invocation, job age, receipt and recovery times. No private case data in health responses. |
| F06 | S34 · Assignment | Open a New case, assign to an eligible person and inspect Assigned. Change or remove assignment. Repeat from a stale tab. Try direct case access as Runner, Cook and unrelated Manager. | Correct current owner and state. Unassignment returns to New. Stale change cannot overwrite the owner. Restricted roles cannot retrieve sensitive details. |
| F07 | S34 · Guarded closure | With ledger verification off, try closure. In a verified drill submit a too-short summary, a synthetic email, a phone number and an identifying reference. Then confirm a reviewed summary such as “Service delay reviewed with the floor team.” | Unverified closure stays blocked. Summary requires confirmation and 15–1,500 characters without identifying details. Success leaves redacted Resolved history. Check original free text, optional table, order and contact removal. |
| F08 | FB-04 · Restore drill | Follow the independent ledger drill below. Include a synthetic contact-bearing legacy case and an anonymous case with identifiers in free text. Interrupt one closure and retry. Inspect restored data before any release. | No erased information reappears. Marker and final resolution survive retries. Collect privacy owner evidence. Use F10–F11 for synthetic contact and manual follow-up. |
| F09 | FB-03/04 · Follow-up acceptance | Run F10 then F11 in protected Preview. Use F07 and F08 for closure and restore. Have the privacy owner review consent, role access, retention, evidence and operational recovery. | Separate the synthetic result from written privacy approval. Keep live intake blocked until approval and a separate authorised rollout. |
| F10 | Contact consent • S17 | Use §2D contact mode. Compare disabled, enabled and other-venue forms. Submit anonymously, try consent without address, address without consent and a disallowed domain. Then consent with guest@example.test and save the case reference. | Anonymous still works. Incomplete or non-test contact is rejected. Only the matching Preview venue accepts the complete synthetic pair. No mail goes out. |
| F11 | Private contact • S33/S34 | Assign F10 to M1. Check list, detail, explicit reveal, tab blur and role change during reveal. Try Cook, Runner and unrelated Manager. On separate open cases record attempted, contacted and not needed. Repeat a stale update, close via F07 and check F08. | Contact stays hidden until authorised reveal, is not cached and hides on blur. No stale reveal, leaked address in history, notification, export or audit, or duplicate outcome. Closure removes sensitive data. No actual guest outreach. |

### Cross-feature safeguards

| ID | Scenario | Steps in order | Expected result and evidence |
| --- | --- | --- | --- |
| X01 | Access by role and venue | Use the §2D worksheet and §2C role list. For each protected action run the permitted control, then repeat signed out, with wrong role, other venue and inactive membership. Use scoped synthetic data for directory, assignments, help, assisted orders, refunds, feedback, audit and export. Recheck owner counts. | Only the allowed identity sees or changes the intended record. Rejected actions expose no foreign data or side effects. Report missing route coverage per method. |
| X02 | Input and stale updates | Run the local directory fixtures for a short multilingual name, invalid JSON, invalid encoding, missing body and over 8,192 bytes. Repeat a stale directory save and a scope change on the supported staff actions. Compare history and original versions. | Valid control succeeds. Invalid body returns 400, oversized directory body 413. Stale scope or version cannot overwrite newer work. No raw error, secrets or partial mutation. |
| X03 | Browser safeguards | On protected HTTPS Preview inspect document responses for staff, guest, missing page and payment return in browser Network. Check §2D headers. Complete Auth0, display QR, open menu and finish Sandbox return. Check console for blocked required resources. | Policies apply to tested HTML including errors. No required resource is blocked and no sensitive referrer leaves the app. Record header names and functional outcome only. |
| X04 | Monitoring and recovery | Use synthetic event fixtures per §2D. Compare below threshold, at threshold, a missing queue heartbeat and recovery. Through the approved test alert channel verify on-call receipt, acknowledgement, incident owner and closure. | Expected severity, no guest or session details. Capture timestamps for detection and recovery. Local output alone cannot pass delivery or incident response. |
| X05 | Build and security evidence | Release owner opens checks on the exact SHA. Review project checks, dependency audit, secret scan, CodeQL and commit-specific software inventory. Match each applicable ASVS Level 2 row to private evidence and independent assessment. Retest fixes. | No missing, skipped or stale required reports counted as passed. Each exception has an owner, reason and expiry. Record only the restricted evidence reference here. |
| X06 | Recovery and rollback | In a quarantined rehearsal with outbound delivery disabled record backup time and expected counts. Restore to an isolated target, run F08 before access, reconcile T06, revert a test deployment to the approved prior compatible build, then run A01, G01 and K01. Reconcile interrupted work before reopening. | Record actual recovery time and lost-data window against agreed limits. No duplicate payments, sends or lost tickets. Confirm rollback owner, compatibility and explicit decision before resuming. |

### Special drills for the setup owner

**D07 • Local refund fixture**

1. Use the disposable staff app on `http://127.0.0.1:<port>` with no Vercel runtime. Confirm the QA launcher’s development configuration uses `restaurant_qa`, issuer `https://qa-identity.example.invalid` and `STAFF_REFUND_SIMULATION=1`. Never enable simulation on a hosted system.
2. Have the fixture owner prepare linked synthetic records following [the refund test](https://github.com/sabeenshrestha/restauant-solution/blob/638a80f202ff8320d4d6ed88d84a19ef658eeb42/test/refund-decisions.test.mjs). Use the test venue and a paid A$30 order, a served ticket, a succeeded `local-simulation` payment with `amountCents=3000`, zero reserved/refunded, and a linked `refundDecisions` record with `simulation=true`, `state=awaiting_decision`, `version=0`, `suggestedCents=2000` and the same service ticket. Use separate records for success and failure. The standard sent ticket alone cannot exercise this.
3. Start `testOutcome` at `pending`. After the tester has confirmed, set the fixture outcome to `completed` or `failed` as appropriate and use Check status. On success expect A$20 refunded, zero reserved, A$10 remaining. On failure expect zero refunded and zero reserved on that fresh A$30 order. Remove the disposable data.

**F05 • Scheduled delivery and independent alerting**

1. Use an isolated test deployment with automatic email configured. Pause competing workers. Supply separate random `CRON_SECRET` and `FEEDBACK_QUEUE_HEALTH_SECRET` values of at least 32 characters each. Have the operations owner configure an authorised HTTP client using protected secret references. Send each matching credential only as a Bearer header. Keep deployment protection enabled.
2. Issue GET `/api/internal/feedback-email` without scheduler credentials and verify no work. Repeat with scheduler credentials. Compare queued and processed counts, including a future job. The run handles at most 20 jobs, starts no new one after 35 seconds and stops on rate limiting. Use an isolated provider stub for rate limits. Check remaining jobs on subsequent invocations.
3. Configure a separate monitor to GET `/api/internal/feedback-queue-health` every minute using the health credential. Expect 200 when healthy, 404 with invalid health credentials and 204 with email disabled. Re-enable email. Test a missing scheduler secret in a dedicated clone and expect 503.
4. Stop the test drain and leave a due job for at least ten minutes. Check 503, an alert after two consecutive failures and the named on-call recipient. Restore configuration and drain. Confirm 200, recovery alert and actual mailbox receipt. Repeat with a lease expired for ten minutes. Confirm scheduler invocation logs separately. Preview button success does not establish scheduled delivery.

**F07–F08 • Erasure and restore**

**Evidence (22 December 2026):** The [hosted-ledger rehearsal](../PROJECT_PROGRESS.md#fb-04-hosted-ledger-restore-rehearsal--22-december-2026) passed at `0edd728` using disposable local synthetic backups and a separate Atlas marker store. The managed backup and application-hosted steps below remain open.

1. The database owner provisions `FEEDBACK_ERASURE_LEDGER_URI` on a different MongoDB replica set outside the application backup and restore boundary. Verify separate set names, restricted credentials, majority writes and independent recovery. Keep `FEEDBACK_ERASURE_LEDGER_VERIFIED` off until the boundary has been verified. Then set it to `true` in the isolated drill and redeploy.
2. Take a test backup with synthetic identifiers before closure. Close one case normally. In a fault-injection clone interrupt a second closure after its marker is durable and before cleanup. Restore access, retry and verify one marker per case in `restaurant_feedback_erasure.caseErasures`. Inspect redacted history and the absence of the original sensitive subdocument.
3. Restore the earlier application backup into a quarantined database with user access and sending disabled. Keep the independent ledger current. Have the recovery owner reconcile every marker by venue and case against restored data and apply the approved erasure procedure before reopening. If the procedure is unavailable, stop and mark **Blocked**.
4. Verify all marked records through authorised storage inspection and restricted application views. Check exports, notifications and logs for synthetic identifiers. Keep an unmarked control case to detect over-deletion. Record counts, times and privacy approval without retaining raw personal information. Destroy the drill copy.

## 10. Pilot rehearsal and cross-device acceptance

Run these six scenarios in sequence with venue staff. Start with fresh data for each scenario. Record the case IDs, actual device results and references. A dry run may continue past a blocked dependency using a labelled fixture. It cannot earn an end-to-end pass for that step.

| Run | Exercise | Evidence required |
| --- | --- | --- |
| T01 • Table 12 | G1 and G2 independently order at Table 12. Staff submit another round by link. Interrupt confirmation, recover the original bill and replay provider success. | Three independent references; verify private receipts for the two guest rounds and any supported assisted receipt separately. Match each charge and routed quantity once. Include P04, P07–P15. |
| T02 • Split delivery | Dispatch drinks and mains. Serve drink first. Move one order to Table 13. Hand over that table and deliver the rest. | Original/current destination, actor and correct order at both stations. Second order stays put. Include K01–K03, R02 and D02. |
| T03 • Busy service | Change price and sell out a modifier while another guest is paying. Pause. Finish the in-flight payment, cancel an unfulfillable component and follow its refund. | Before/after cart, snapshot, outstanding totals, provider outcome and receipt. Include V05, G04, P05, D04–D08. |
| T04 • Outage and race | Miss the two-minute acknowledgement. Disconnect a Runner, restart, reconnect twice, and race delivery with cancellation. Review one retained and one corrected report. | Timed alert, pending queue, single replay, final quantities, resolution actor and financial reconciliation. Include K05 and O01–O09. |
| T05 • Help and feedback | Have someone other than the assigned Runner deliver water. Submit anonymous feedback during mail failure. Retry, assign and close. Repeat using synthetic identifying content and verify the restore control. | One claimant, retained case, actual email, safe closure and independent erasure evidence. Include H01–H02 and F01–F11. |
| T06 • Close service | Compare Cook-ready timestamps with Runner and Manager visibility at normal and agreed peak load. Reconcile every order, payment, cancelled unit, refund and outstanding case. | Report maximum and individual delays, mismatches, named owners and the venue manager’s decision. Include K03–K07, D09–D10. |

### Device and design pass

| ID | Steps | Expected |
| --- | --- | --- |
| U01 | Compare every applicable S01–S34 page with its [Stitch reference](https://stitch.withgoogle.com/projects/8063786424285650992) at 390, 820 and 1366 CSS pixels. Also check 360px Runner, tablet rotation, large text and phone keyboard. | No clipped primary actions or unintended horizontal page scroll. Staff header, left navigation icons, active subsection, compact panels and Runner navigation stay usable. Record an image pair for each discrepancy. |
| U02 | Use keyboard only for search, drawers, confirmations, menus and errors. Check visible focus, Escape, return of focus and readable alerts. Repeat by touch. Test loading, empty, stale, error and long-name states. | No trapped user, obscured action or colour-only status. Destructive actions require explicit confirmation. Compare outsourced Auth0 and Stripe pages for successful handoff separately. |
| U03 | On real Android and iOS phones scan printed codes and test menu, checkout return, help and feedback. On both tablet platforms test Kitchen, Runner, Manager, sleep/wake and network loss. | Save platform-specific results. Confirm real camera, printed output, role updates and recovery. Record simulated viewport evidence separately. |

### Reconciliation worksheet

Use one row per component and one row per financial transaction. Count deal components in their actual quantities. Count a payment once per order, even if several stations handled it.

| Reference / table before → after | Component / station | Bought | Awaiting dispatch | Sent | Preparing | Ready | Served | Cancelled | Difference |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| | | | | | | | | | |

**Difference** = bought − (awaiting dispatch + sent + preparing + ready + served + cancelled). Require zero. Outstanding = bought − served − cancelled. Count each active order once across stages. A transfer or acknowledgement alone changes no quantities.

| Bill / order | Provider test reference | Charged AUD | Completed refund | Pending / reserved | Net settled before fees | Dispatch count / expected | Exception owner |
| --- | --- | --- | --- | --- | --- | --- | --- |
| | | | | | | | |

Net settled before fees = confirmed charge − completed refunds. Record pending amounts separately. Compare against the provider and investigate every mismatch. Count one dispatch per expected component, including its ordered units.

| Trial / device / load | Ready time | Runner visible | Runner seconds | Manager visible | Manager seconds | Both ≤30 s? |
| --- | --- | --- | --- | --- | --- | --- |
| | | | | | | |

## 11. Test records and approval

**Run PH1-20261223-972cb31** · Evidence reconciled on 23 December 2026. Preserve this record when starting a new candidate.

| Field | Recorded scope |
| --- | --- |
| Revision | [972cb31](https://github.com/sabeenshrestha/restauant-solution/commit/972cb313e4108ec905e47c42c06f75f2c3e89240) on develop. Local checkout a111693 had the same tracked tree. The launcher reused the existing build and connected to the isolated database over loopback instead of a Unix socket. The existing build ran with disposable fixtures and loopback MongoDB. |
| Environment | QA Bistro and a separate venue, Table 12 Upstairs, QA-ORDER-12. Synthetic guest, Super Admin, Manager, Cook, Runner and other-venue Manager. No real email, charges or production changes. |
| Tester and timing | Codex on macOS, 23 Dec 2026, Australia/Sydney. Exact run boundaries, browser version and individual event times were not retained. No physical-device run in this session. |
| Operating limits | No approved peak load, mail recipient, incident contact or hosted configuration revision recorded for this run. No owner signatures. |
| Evidence | Results below summarise the session. Source links identify the checks. Disposable data was removed. Earlier device evidence follows the log and is excluded from totals. |

Use **Not run**, **Pass**, **Fail**, **Blocked** or **N/A**. Record a reason and approver for N/A. A missing required feature remains Blocked. Split a row for each additional role, device or variant. Keep earlier failed results and append retests.

### Requirements index

| Requirement | Feature | Cases |
| --- | --- | --- |
| VEN-01 | Configure venue | V01–V02, V06–V07 |
| VEN-02 | Individual staff access | A01–A15, X01–X03 |
| VEN-03 | Table ordering QR | V03–V04 |
| VEN-04 | Transfer an order | D02–D03 |
| VEN-05 | Audit sensitive actions | D09–D10, A12 |
| VEN-06 | Pause and resume orders | V05, P05 |
| MEN-01 | Publish the menu | M01–M02, M05 |
| MEN-02 | Configure choices and deals | M03–M04, G02 |
| MEN-03 | Change availability and price | M03, G04 |
| ORD-01 | Guest cart and submission | G01–G04, P01 |
| ORD-02 | Independent diners and rounds | P07, T01 |
| ORD-03 | Staff-assisted submission | P08, P10, P12–P13, T01 |
| ORD-04 | Checkout during a service change | V05, G04, P05, P11 |
| PAY-01 | Confirm payment before dispatch | P01–P06, P09, P11 |
| PAY-02 | Recover an interrupted payment | P03–P04, P15 |
| PAY-03 | Receipt and lookup | P07, P14, D01 |
| PAY-04 | Cancel unserved quantities | D04–D05 |
| PAY-05 | Full or partial refund | D06–D08 |
| KIT-01 | Route paid items | P02, P06, P11, K01, K08 |
| KIT-02 | Progress by dish quantity | K01, K03 |
| KIT-03 | Expedite a whole order | K02 |
| KIT-04 | Record offline work | O01–O05, O09 |
| KIT-05 | Reconnect and reconcile | O02–O08 |
| RUN-01 | Assign or hand over a table | R01–R03 |
| RUN-02 | Deliver partial quantities | K03, R01 |
| RUN-03 | Simultaneous actions | D05, O06 |
| RUN-04 | Request and claim help | H01–H02 |
| QUE-01 | Active orders and stage filters | K04, K06–K07 |
| QUE-02 | Outstanding quantities | K03–K04, D04 |
| QUE-03 | Timely ready updates | K03, T06 |
| QUE-04 | Detect stalled tickets | K05, T04 |
| FB-01 | Separate feedback QR | F01–F02 |
| FB-02 | Save case and notify | F03–F05 |
| FB-03 | Assign and resolve | F06–F07, F09–F11 |
| FB-04 | Close and anonymise | F07–F11 |
| Cross-feature | Operational and security acceptance | X01–X06 |

### Execution log

| Total | Pass | Fail | Blocked | N/A | Not run |
| --- | --- | --- | --- | --- | --- |
| 104 | 0 | 1 | 26 | 0 | 77 |

**Coverage** separates partial checks from full case status. **Partial** means at least one related step or fixture was exercised. **None** means no current execution was recorded. **Prerequisite** identifies an unavailable environment, device, approval or dependency. A14 carries the failure once. A04 retains the successful account switch and references the same defect.

#### Evidence register • 23 December 2026

| Key | Method and scope | Result |
| --- | --- | --- |
| B | In-app desktop browser, isolated venue | Guest cart, help, anonymous feedback, Manager inbox and dashboard, Runner filters, shared tabs and sign-out. Four distinct feedback references matched the inbox. |
| I | Local HTTP and database checks | 75 page requests across five roles. Eleven management pages denied each of Cook, Runner and other-venue Manager. Service, floor and feedback writes checked separately. One order, one ticket and four feedback cases remained. |
| G | Section 2D preflight with disposable MongoDB | 41 frontend, 88 backend and 26 Node tests passed. Includes all four [proxy tests](https://github.com/sabeenshrestha/restauant-solution/blob/972cb313e4108ec905e47c42c06f75f2c3e89240/test/qa-preview.test.mjs), resolving the earlier listener test gap. Those tests did not establish browser sign-out. |
| R | [Additional Node regression suites](https://github.com/sabeenshrestha/restauant-solution/blob/972cb313e4108ec905e47c42c06f75f2c3e89240/test) | 68 tests passed across staff entry, profile, directory, settings, menu, table QR, ordering control, service queue, assignments, conflicts, transfer, cancellation, refunds, audit, feedback notifications and cron. G + R total 223 passed, zero failed or skipped. |
| E | [Local security evaluator](https://github.com/sabeenshrestha/restauant-solution/blob/972cb313e4108ec905e47c42c06f75f2c3e89240/scripts/security-evaluate.mjs) | Synthetic threshold, heartbeat loss and recovery only. No live alert was sent. |
| C | [Project checks](https://github.com/sabeenshrestha/restauant-solution/actions/runs/51321155769) and [Security checks](https://github.com/sabeenshrestha/restauant-solution/actions/runs/51321155641) | Both passed for 972cb31. CI does not grant manual acceptance. |

Each source key inherits the tester, device and date above. A dash means no candidate evidence attached. [Project Progress](https://github.com/sabeenshrestha/restauant-solution/blob/972cb313e4108ec905e47c42c06f75f2c3e89240/PROJECT_PROGRESS.md) supplies earlier observations. For a retest append the variant, revision, environment, date, tester and result under [Defects and retests](#defects-and-retests).

| Case | Status | Coverage | Observation and remaining work | Source |
| --- | --- | --- | --- | --- |
| A01 | Not run | Partial | Staff callback tests passed. Repeat hosted Cook and other role sign-ins, reopening and sign-out. | R |
| A02 | Not run | Partial | Membership changes affected workspace access. Walk through zero, one and two venues and loss of the selected membership. | R |
| A03 | Not run | None | Exercise cancellation, provider outage, expired sign-in and retry in the browser. | — |
| A04 | Not run | Partial | Manager case cleared when a second tab became Runner. Callback ordering passed in fixtures. Local sign-out retest passed. Overlapping hosted Auth0 attempts and stale actions remain. | B+R |
| A05 | Not run | Partial | Callback destination handling passed. Restricted roles could not read the case. Repeat signed-out deep links, external targets and dotted venue names. | R+I |
| A06 | Not run | Partial | Profile regression passed. Check JPEG persistence, invalid inputs, Help, Notifications and page-specific actions in the browser. | R |
| A07 | Not run | Partial | Directory invitation checks passed in fixtures. Complete the verified mailbox claim and identity variants. | R |
| A08 | Blocked | Prerequisite | No approved test mailbox used. Verify sender, invitation content, delivery and failure recovery. | — |
| A09 | Not run | Partial | Directory scope and stale updates covered in fixtures. Verify filtering, selected employee and concurrent edits in the UI. | R |
| A10 | Not run | Partial | Returning employee logic exercised in directory tests. Run both choices and check the resulting history in the browser. | R |
| A11 | Not run | Partial | Directory suite passed. Still need the complete legacy invitation sequence and evidence from two index upgrades. | R |
| A12 | Not run | Partial | Shift and ticket history scope covered. Repeat clock-in and clock-out with a stale tab and inspect history. | R |
| A13 | Not run | Partial | Eleven management pages denied Cook, Runner and the other venue Manager. Check revocation during an edit and read-only settings. | I |
| A14 | Fail | QA-01 | QA-01 reproduced twice. The second tab retained access after failed sign-out. Original failure preserved. Local sign-out passed on 39cff67. Complete the live stale save, expiry index and timed idle and absolute expiry checks. | B+G+R |
| A15 | Not run | Partial | MFA claim checks passed. Earlier scoped trial e49791c passed. Repeat provider challenge, recovery and revocation on this candidate. | R |
| V01 | Not run | Partial | Settings validation and atomic persistence passed. Repeat the full Super Admin edit and reload in the UI. | R |
| V02 | Not run | Partial | Isolated venue creation and safe retry passed in fixtures. Verify navigation and access after creation. | R |
| V03 | Not run | Partial | Generated Table 12 link opened the right menu. Verify Super Admin download, printing and physical scan. | B+R |
| V04 | Not run | Partial | Table QR regression passed. Repeat rotation with the old printed card and an open cart. | R |
| V05 | Not run | Partial | Ordering-control fixtures passed. Check pause cancellation, actual pause and resumption alongside a paid ticket. | R |
| V06 | Not run | Partial | Stale settings writes rejected. Repeat with two Super Admin editors and verify the saved revision. | R |
| V07 | Not run | Partial | Setup page available to Manager. Verify incomplete and completed checklist states and edit permissions. | I |
| M01 | Not run | Partial | Published catalogue validation passed. Publish the complete standard menu with images and check guest presentation. | R |
| M02 | Not run | Partial | Menu timing tests ran. Observe real category boundaries and venue time in a browser. | R |
| M03 | Not run | Partial | Modifier validation covered. Walk through required, optional and sold-out variants with price adjustments. | R |
| M04 | Not run | Partial | Incompatible deal choices rejected in fixtures. Build the A$20 deal and verify the sales and routing views. | R |
| M05 | Not run | None | Exercise filtered edits, navigation warnings and recovery of an unsaved dish draft. | — |
| G01 | Not run | Partial | Table 12 showed Upstairs, A$18 momo, vegetarian and wheat labels and help. Check printed scan, deals, sold-out items and refresh after publication. | B |
| G02 | Not run | None | Seeded dish had no choices. Test required size, extras, note, unavailable options and two deals. | — |
| G03 | Not run | Partial | Two items survived reload at A$36. One verified at A$18 and removal emptied the cart. Repeat the A$58 sequence, offline review and second table. | B |
| G04 | Not run | Partial | Sell-out propagation covered in menu tests. Repeat the price rise and modifier removal on a populated cart. | R |
| P01 | Blocked | Prerequisite | Local payment control disabled. Create a Sandbox bill and check duplicate taps and provider totals. | — |
| P02 | Blocked | Prerequisite | No provider checkout in this run. Complete P01 and match the payment, order and ticket. | — |
| P03 | Blocked | Prerequisite | Earlier expiry recovery recorded in Progress. Run decline, expiry, edited notes and safe replacement on this revision. | — |
| P04 | Blocked | Prerequisite | Requires a Sandbox payment. Interrupt the return and reconcile before retrying. | — |
| P05 | Blocked | Prerequisite | Prior service-change tests are historical. Repeat pause, price and availability changes before and during payment. | — |
| P06 | Blocked | Prerequisite | Requires isolated dispatch configurations. Check the two-deal split and unavailable routing. | — |
| P07 | Blocked | Prerequisite | Earlier independent receipts and second round recorded below. Repeat full privacy and round checks on Preview. | — |
| P08 | Blocked | Prerequisite | Assisted checkout disabled locally. Verify staff submission, guest handoff and fulfillment with Sandbox enabled. | — |
| P09 | Blocked | Prerequisite | Earlier relay dispatch and duplicate replay passed. Repeat on the approved Sandbox relay with no guest return. | — |
| P10 | Blocked | Prerequisite | Earlier phone and tablet layouts recorded below. Recheck both roles at both widths on enabled Preview. | — |
| P11 | Blocked | Prerequisite | Earlier held-payment recovery recorded in Progress. Verify the paid hold and Manager recovery when routing changes mid-payment. | — |
| P12 | Not run | Partial | Ownership and concurrent claims covered by automated checks. Repeat one link across two independent guest browsers. | G |
| P13 | Not run | Partial | Assisted-order component tests passed. Repeat a real staff change during draft, refresh and cancellation. | G |
| P14 | Blocked | Prerequisite | No newly dispatched paid guest order. Check automatic progress, reopen, unpaid and held states. | — |
| P15 | Not run | Partial | Quota fixtures admitted 24, covered recovery, venue isolation and competing claims. Verify the full bill path, reset and redacted logs. | G |
| K01 | Not run | Partial | Three sent units acknowledged once and started. Repeat with both Kitchen and Bar on the A$58 order. | I |
| K02 | Not run | Partial | Manager expediter lookup succeeded for QA-ORDER-12. Repeat both entry paths and staged drink delivery. | I |
| K03 | Not run | Partial | Staff views agreed on partial quantities. Earlier 25-second timing excluded. Measure both foreground views on this build. | B+I |
| K04 | Not run | Partial | Three roles saw two ready and one preparing. After delivery the dashboard showed one each preparing, ready and served. Verify every filter total. | B+I |
| K05 | Not run | Partial | Two-minute warning visible and overdue flag cleared on acknowledgement. Repeat around both thresholds with a disconnected Cook. | B+I |
| K06 | Not run | Partial | Runner Upstairs and Ready for me filters showed the correct ticket. Finish the last unit, switch Cook tabs and interrupt a fresh fetch. | B |
| K07 | Not run | Partial | Pagination fixture reached the ready item after 240 tickets. Verify 723 to 720 units, interrupted refresh and agreed peak capacity. | R |
| K08 | Blocked | Prerequisite | Earlier paid modifier and note check recorded below. Local ticket had a note only. Repeat with the full paid customisation and deal. | — |
| R01 | Not run | Partial | Unassigned-table service and duplicate replay succeeded. Repeat assigned delivery restrictions with two Runners. | I+R |
| R02 | Not run | Partial | Handover regression passed. Rehearse outstanding food with two active Runner profiles and a stale delivery. | R |
| R03 | Not run | Partial | Assignment regression passed. Deactivate an assigned Runner and inspect stale work and reassignment in the UI. | R |
| H01 | Not run | Partial | Three independent requests appeared for both roles. Repeating water after reload found the open request. Repeat with a network interruption and after payment. | B+I |
| H02 | Not run | Partial | Runner won the claim and Manager received 409. Repeat completion left clearing and other help open. Verify owner filters and separate assigned food rights. | B+I |
| O01 | Not run | None | Prepare separate physical devices with cached paid work and record sync time before disconnecting. | — |
| O02 | Not run | Partial | Offline UI and replay fixtures passed. Exercise the full Cook sequence offline and confirm a single application on reconnect. | G |
| O03 | Not run | Partial | Runner cache fixtures passed. Earlier physical delivery replay recorded below. Repeat Runner restart and reconnect with assigned work on this revision. | G |
| O04 | Not run | Partial | Scope and offline tests ran separately. Interrupt a queued replay across staff and venue switches on one device. | G |
| O05 | Not run | None | Queue 13 independent actions and interrupt the first batch before reconnecting. | — |
| O06 | Not run | Partial | Cancellation conflict exercised in a fixture. Earlier physical result below. Repeat assigned Runner cancellation and Manager review. | G |
| O07 | Not run | Partial | Conflict resolution regression passed. Verify actual delivery reconciliation across both Runner sessions. | R |
| O08 | Not run | Partial | Resolution guards covered in fixtures. Change assignment during review and inspect blocked dependencies and history. | R |
| O09 | Blocked | Prerequisite | Needs an isolated tablet. Check retained data after switch, logout, revocation and expiry. | — |
| D01 | Not run | None | Expediter lookup alone does not cover S28. Exercise reference, table and other search paths with two orders. | — |
| D02 | Not run | Partial | Single-order transfer passed in fixtures. Repeat two-order partial service and verify updated destinations. | R |
| D03 | Not run | Partial | Stale transfer rejected. Exercise inactive, same and foreign destinations in two sessions. | R |
| D04 | Not run | Partial | Quantity cancellation validation and race tests passed. Repeat each stage in the browser and check the decision ledger. | R |
| D05 | Not run | Partial | Cancellation race covered. Check the paid deal component share and reconcile the remaining main. | R |
| D06 | Not run | Partial | Decision review without payment passed in fixtures. Verify required reason, history and remaining balance in the UI. | R |
| D07 | Not run | Partial | Fake reservations, failure and settlement tested. Repeat the A$20 Pending sequence and verify all balances in the browser. | R |
| D08 | Blocked | Prerequisite | Prior A$14 full and A$7.50 partial refunds recorded below. Repeat provider and receipt reconciliation with the payments owner. | — |
| D09 | Not run | Partial | Audit suite passed. Compare venue and staff changes, history labels and search in the UI. | R |
| D10 | Not run | None | Verify same-day venue boundaries, export contents and CSV safety on a fresh download. | — |
| F01 | Not run | Partial | Blank form rejected. Four categories produced four unique references in the inbox. Optional table and order persisted. Verify card issuance and a physical scan. | B+I |
| F02 | Not run | Partial | Case and outbox atomicity covered. Interrupt submission, rotate the printed card and race retirement against a pending write. | R |
| F03 | Not run | Partial | Four queued cases visible. Reference lookup succeeded. Exercise all filters and confirm delivery to the approved test mailbox. | B+I+R |
| F04 | Not run | Partial | Notification failure and retry fixtures passed. Verify worker retirement, attention count and retry in the UI. | R |
| F05 | Not run | Partial | Scheduler tests and local heartbeat evaluation passed. Verify deployed drain limits, outage alert, actual mail and recovery. | R+E |
| F06 | Not run | Partial | Manager assigned, stale update rejected with 409, reassignment succeeded and removal restored New. Three restricted roles received 403. Repeat with two live editor tabs. | B+I |
| F07 | Not run | Partial | Browser blocked unverified closure. Synthetic closure tests passed. Verify summary rejection and redaction in a ledger-enabled browser drill. | B+G |
| F08 | Blocked | Prerequisite | Earlier independent ledger rehearsal recorded in Progress. Restore managed backups with contact and control cases and verify erasure before access. | — |
| F09 | Blocked | Prerequisite | Await hosted F10 and F11, verified closure and restore, and privacy owner review. | — |
| F10 | Not run | Partial | Anonymous submission and consent component tests passed. Repeat enabled, disabled and other-venue forms in protected Preview. | B+G |
| F11 | Not run | Partial | Restricted case access denied and contact fixtures passed. Test explicit reveal, blur, role change and closure with hosted synthetic contact. | G+I |
| X01 | Not run | Partial | Role matrix and rejected writes covered selected routes. Complete signed-out, inactive and cross-venue controls for every protected action. | I |
| X02 | Not run | Partial | Directory body tests passed. Stale ticket and feedback writes rejected. Finish the per-action scope and unchanged-history comparison. | G+I |
| X03 | Blocked | Prerequisite | Earlier anonymous header checks under b185b90 are historical. Verify HTTPS headers, Auth0, QR and payment return on the candidate. | — |
| X04 | Not run | Partial | Four denials produced no warning, five triggered warning, missing heartbeat was critical and recovery cleared it. Verify on-call receipt and closure. | E |
| X05 | Not run | Partial | Both workflows passed. Review the commit inventory and independent ASVS evidence with the release owner. | C |
| X06 | Blocked | Prerequisite | Requires a quarantined recovery target and approved rollback build. Complete F08 before restoring access and reconciling T06. | — |
| T01 | Blocked | Prerequisite | Prior independent rounds below. Combine two diners, assisted handoff, interrupted confirmation and replay on one Sandbox candidate. | — |
| T02 | Blocked | Prerequisite | Prior split and transfer below. Rehearse drink-first service, transfer and active Runner handover on one candidate. | — |
| T03 | Blocked | Prerequisite | Requires concurrent Sandbox diners. Combine menu change, pause, cancellation and receipt reconciliation. | — |
| T04 | Not run | None | Earlier replay below. Combine overdue alert, physical restart, double reconnect and cancellation race in one run. | — |
| T05 | Blocked | Prerequisite | Separate help and feedback checks do not cover mail outage and closure. Rehearse with test worker and verified ledger. | — |
| T06 | Blocked | Prerequisite | Prior four-order totals below. Agree peak load and record both update times and complete financial and quantity reconciliation. | — |
| U01 | Not run | None | Compare all applicable S01–S34 screens and states at required widths. Earlier S18 evidence is limited to that screen. | — |
| U02 | Not run | None | Complete keyboard-only navigation, focus, Escape, error handling and accessibility checks. | — |
| U03 | Blocked | Prerequisite | Physical iOS, Android and tablet matrix outstanding. Repeat printed scans, payment return, help and feedback. | — |

### Previous candidate observations • excluded from current totals

| Case | Prior whole case | Earlier observation | Evidence | Tester |
| --- | --- | --- | --- | --- |
| P07 | Not run | Independent phone/Mac receipts mutually denied; own receipts and second round verified. Full case remains open. | [22 December physical-device rehearsal](../PROJECT_PROGRESS.md#physical-device-service-rehearsal--22-december-2026) · candidate `efcc0a6` | Sabeen / physical Android + Mac Chrome / 22 Dec 2026 |
| P10 | Not run | Targeted Manager/Runner desktop and 390px/768px layout, table/draft/link, changed-cart and unavailable recovery passed; full integrated physical-device rehearsal remains open | [Hosted S18 evidence](../PROJECT_PROGRESS.md#s18-responsive-preview-qa--22-december-2026) | Super Admin, Runner, Manager / Chrome and emulation / 22 Dec 2026 |
| K03 | Not run | Tester reported 25 seconds for Runner and Manager; 5 of 7 new dishes served, 2 cancelled, none outstanding. Exact timing/fixture sequence remains open. | [22 December physical-device rehearsal](../PROJECT_PROGRESS.md#physical-device-service-rehearsal--22-december-2026) · candidate `efcc0a6` | Sabeen / physical Android + Mac Chrome / 22 Dec 2026 |
| K04 | Not run | Four paid order records reconciled at zero outstanding; exact mixed-stage fixture and paging remain open. | [22 December physical-device rehearsal](../PROJECT_PROGRESS.md#physical-device-service-rehearsal--22-december-2026) · candidate `efcc0a6` | Sabeen / physical Android + Mac Chrome / 22 Dec 2026 |
| K08 | Not run | Combined candidate rehearsal remains open; Cook modifier, extra and note passed on `ORD-AA8F8A15` at `5c37b79` | [Targeted hosted evidence](../PROJECT_PROGRESS.md#k08-paid-cook-ticket-qa--22-december-2026); earlier split `ORD-739072BE` separately verified | Sabeen / Chrome Preview / 22 Dec 2026 |
| H01 | Not run | Full candidate rehearsal open; physical-phone Clearing and Other help independent completion passed | [Targeted preview evidence](../PROJECT_PROGRESS.md#run-04-physical-phone-floor-help-qa--22-december-2026); prior water pass separate | Sabeen / Android and Chrome Preview / 22 Dec 2026 |
| O06 | Not run | **Targeted conflict and retry PASS:** Physical Runner served offline, Super Admin cancelled online, reconnect yielded one conflict; retained 1 cancelled and 0 served; retry did not create another conflict. Exact Manager-role rerun remains open. | [22 December physical-device rehearsal](../PROJECT_PROGRESS.md#physical-device-service-rehearsal--22-december-2026) · candidate `efcc0a6` | Sabeen / physical Android + Mac Chrome / 22 Dec 2026 |
| D08 | Not run | **Targeted refund/receipt reconciliation PASS:** A$14 full and A$7.50 partial Sandbox refunds completed; Stripe and staff records agree; phone partial receipt confirmed. Full receipt and remaining negative/retry acceptance open. | [22 December physical-device rehearsal](../PROJECT_PROGRESS.md#physical-device-service-rehearsal--22-december-2026) · candidate `efcc0a6` | Sabeen / physical Android + Mac Chrome / 22 Dec 2026 |
| T01 | Not run | Independent phone/Mac receipts and second round passed; integrated staff link and lost-return checks not repeated. | [22 December physical-device rehearsal](../PROJECT_PROGRESS.md#physical-device-service-rehearsal--22-december-2026) · candidate `efcc0a6` | Sabeen / physical Android + Mac Chrome / 22 Dec 2026 |
| T02 | Not run | Kitchen/Bar split, single-order transfer and delivery reconciled; second active Runner handover not run. | [22 December physical-device rehearsal](../PROJECT_PROGRESS.md#physical-device-service-rehearsal--22-december-2026) · candidate `efcc0a6` | Sabeen / physical Android + Mac Chrome / 22 Dec 2026 |
| T04 | Not run | One physical Runner delivery replay applied and offline cancellation conflict retained; restart, corrected conflict and stalled-station alert in combined run remain open. | [22 December physical-device rehearsal](../PROJECT_PROGRESS.md#physical-device-service-rehearsal--22-december-2026) · candidate `efcc0a6` | Sabeen / physical Android + Mac Chrome / 22 Dec 2026 |
| T06 | Not run | **Four-order reconciliation PASS:** Four new orders: A$78.50 paid, A$21.50 refunded, A$57 net; 7 dishes, 5 served, 2 cancelled, zero outstanding. User-reported 25s both views; peak timing and Manager decision open. | [22 December physical-device rehearsal](../PROJECT_PROGRESS.md#physical-device-service-rehearsal--22-december-2026) · candidate `efcc0a6` | Sabeen / physical Android + Mac Chrome / 22 Dec 2026 |

### Defects and retests

**QA-01 · High for local QA · Fixed and verified locally at `39cff67` · A14, related A04.** The [staff proxy](https://github.com/sabeenshrestha/restauant-solution/blob/972cb313e4108ec905e47c42c06f75f2c3e89240/scripts/qa/proxy.mjs#L32) at the original revision omitted the Next-Action header required by the [sign-out action](https://github.com/sabeenshrestha/restauant-solution/blob/972cb313e4108ec905e47c42c06f75f2c3e89240/src/app/staff/actions.ts#L41). No hosted failure was established.

| Attempt • Codex, macOS, 23 Dec 2026 | Setup and action | Observed result | Disposition |
| --- | --- | --- | --- |
| Original • 972cb31 tree | Open Manager feedback. Switch to Runner in a second tab. Sign out, reload the other tab and retry sign-out there. | Account switch cleared Manager content. Both sign-out attempts showed “Something went wrong”. The second tab still loaded Runner work after reload. | Fail. Stop shared-device acceptance. |
| Diagnostic retest • temporary proxy copy | Forward Next-Action in the staff proxy only. Open two Manager tabs and sign out in one. | Both returned to Staff sign-in. Reloading the second tab still required sign-in. | Passed only in the temporary setup. Diagnostic evidence only. |
| Manager retest • 39cff67 | Open the Manager queue in two tabs in the same desktop browser. Sign out in one. | Both automatically reached Staff sign-in. Reload and direct navigation to the protected queue also required sign-in. | Pass for local sign-out. |
| Role switch retest • 39cff67 | Open Manager feedback, switch the second tab to Runner and sign out there. | Both tabs switched to Deliveries, then returned to Staff sign-in. Reload and reopening the Runner URL showed no delivery data. | Pass for local sign-out. |
| Regression • 39cff67 | Run qa-preview, staff-entry and staff-session-db tests with disposable MongoDB. | The new assertion failed before the fix. All 19 tests passed afterward. Staff page POSTs forwarded Next-Action. Guest feedback and profile API requests excluded it. A simulated stale save carried no staff session. | QA-01 closed locally. Full A04 and A14 acceptance remains pending. |

Fix revision `39cff67bb414c4b550287b9d0523c0ded1e14f84` used the committed proxy with the existing application build and disposable loopback database. Original 972cb31 results and release totals remain unchanged. Hosted authentication and wall-clock expiry were outside this retest.

### Release gates

The following are proposed decision rules. Record the venue’s approved criteria before the rehearsal. Keep every release dependency open until its owner supplies evidence.

| Gate | Evidence to close | Owner | Status / evidence |
| --- | --- | --- | --- |
| Build and access | Candidate identified, checks reviewed, correct deployment, role isolation and two-tab session tests passed | Engineering / QA | Open |
| Venue operations | Six rehearsal results, actual staff and physical devices, printable codes, agreed capacity, both connected update times within 30 seconds | Venue Manager | Open |
| Money and fulfillment | Independent rounds, assisted link, private receipts, automatic fulfillment, expiry recovery, full/partial refunds and reconciliation with zero unexplained differences | Payments owner | Open |
| Offline and continuity | Restart, replay, race and Manager resolution on real devices. Record manual fallback, staff lead, recovery time and acceptable data loss | Operations | Open |
| Feedback and privacy | Approved intake and contact workflow, restricted access, real test delivery, monitoring and independent erasure restore evidence | Privacy / operations | Open |
| Security and recovery | X01–X06, MFA recovery, revocation, independent assessment, alert delivery and tested rollback | Security / operations | Open |
| Final deployment | Separate Preview and Production configuration, approved sender, scheduler capacity, alert owner, data location, backup/restore, rollback plan and release approval | Release owner | Open |

**Baseline limitations** — S15 private receipts, S18 assisted submission and provider-backed S31 refunds exist in Sandbox; prior tests do not sign off live payment or Production. The remaining build and acceptance work is listed in section 1. An empty conflict queue does not demonstrate resolution. Recheck the exact candidate before changing any gate.

**Stop conditions** — Pause the affected test for wrong venue or user access, duplicate charges, lost paid work, incorrect destination, unreconciled quantities, exposure of personal data or failed recovery. Record references, mark the gate blocked, assign an owner and repeat the affected sequence on the fixed candidate.

**Cleanup** — Account for every pending action before clearing test storage. Restore hours, warning thresholds, prices, availability and test assignments. Retire test invitations and QR printouts. Stop tunnels and temporary workers. Restore test flags and monitor settings. Remove disposable fixtures under the agreed retention policy. Keep redacted evidence, sign out shared devices and record the cleanup owner.

### Separate decisions

| Decision | Candidate / date | Pass / Fail / Blocked / N/A / Not run totals | Conditions, exclusions, defects and rollback trigger | Name and signature | Outcome |
| --- | --- | --- | --- | --- | --- |
| QA recommendation | 972cb31 · 23 Dec 2026 | 0 / 1 / 26 / 0 / 77 | QA-01 fixed locally after this run. Complete remaining cases and gates before sign-off. | QA lead signature pending | No-go recommended |
| Permission for controlled pilot | | | | Venue Manager and product owner | Pending |
| Pilot completion | | | | Venue Manager and QA lead | Pending |
| Financial and privacy acceptance | | | | Payments and privacy owners | Pending |
| Final release authorisation | | | | Release owner | Pending |

For each decision select **Go**, **Conditional go** or **No-go**. Limit any conditional pilot to the named scope, mitigations, owner and expiry date. Require closure of mandatory gates and retesting of blockers before final release. Record who can stop service, how to revert to manual ordering, and when the next review occurs.

### Project references

[Phase One requirements](PRD.md) · [Screen alignment](STITCH_ALIGNMENT.md) · [Setup](../README.md) · [Disposable QA](QA_PREVIEW.md) · [Progress](../PROJECT_PROGRESS.md) · [Service contracts](API_REFERENCE.md) · [Stripe test cards](https://docs.stripe.com/testing)
