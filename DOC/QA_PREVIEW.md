# Disposable Restaurant Solution QA preview

Run this from the checkout containing the QA launcher. It builds a **committed Git revision**, not the uncommitted working tree. No existing MongoDB database, real identity provider, mail service, payment service or app .env file is used. The optional phone launcher reads one public tunnel URL from its own local config file. npm runs with a disposable home and no user npm config. Build only trusted commits; this is not a sandbox for running code from unreviewed branches.

## Mac or Linux

1. Use Node 24, npm, Git, tar and a local MongoDB 8 server binary. No MongoDB service has to be running.
2. Start a preview:

       npm run qa:preview -- --ref develop --mongod /path/to/mongod

   If mongod is already on your PATH, omit the option. Use --ref feature/men-01-publish-menu to test that exact committed branch instead. If a port is busy, use --help to see the five port overrides.
3. Use the printed staff links to switch between QA Super Admin, Manager, Cook, Runner and Other Venue Manager. Only use synthetic inputs. The preview selects the role without real Auth0; it **does not test hosted sign-in**.
4. Use the printed QR links and PNGs. On a revision with FB-01, the Feedback QR opens the synthetic venue. On a revision that includes VEN-03, Table 12 opens Upstairs. Where MEN-01 is present, the fixture publishes a Vegetable momo with an AUD price, dietary label and allergen.
5. Stop with Ctrl+C, or let the preview expire (30 minutes by default; use --minutes to change this). The launcher closes its ports and removes its own temporary build, database and PNGs.

The Manager can read audit history on revisions that include VEN-05. The Other Venue Manager cannot read the first venue. The mail worker stays off even if the selected revision has FB-02; this preview does not test delivery to a real mailbox.

## Phone-camera QA

Use a trusted HTTPS tunnel or test proxy that you have explicitly chosen. Route it to **only** the guest-only listener (default 127.0.0.1:34911). The launcher does not start, configure or authenticate an external tunnel.

1. If using ngrok, start it in a separate terminal:

       ngrok http 127.0.0.1:34911 --inspect=false

2. Put the HTTPS origin shown by your tunnel in a local, Git-ignored file named .env.qa.local in the repository root. Put only this setting in that file, not app credentials:

       QA_GUEST_PUBLIC_ORIGIN=https://YOUR-TEST-HOST

   Start the local phone tester:

       npm run qa:phone -- --ref develop --mongod /path/to/mongod

   Omit the --mongod option when it is already on your PATH. For a one-off run without the file, the existing command remains available:

       npm run qa:preview -- --ref develop --public-origin https://YOUR-TEST-HOST

   The public URL is used only for this disposable guest fixture. It does not change normal local development, the staff URL, Vercel Preview, or Production. The env setting does not create a tunnel; the tunnel and the local QA runner must both be up for a phone to reach the QR.

3. Open the generated feedback-qr.png or table-12-qr.png on a different screen and scan it using the phone camera. Confirm the expected venue/table and submit synthetic feedback if applicable. Use the generated PNG, not an older localhost code. If the tunnel host changes, restart the preview to generate fresh codes.
4. Close the launcher and the tunnel when finished. If the launcher expires first, its guest listener closes and the tunnel no longer serves the preview.

The public listener accepts the seeded guest page links, static assets and same-origin feedback submissions only. It returns 404 for staff pages, staff APIs and unrecognised QR codes, and does not forward incoming cookies, authorization, framework routing headers or query strings. Do not forward the staff, app or MongoDB ports. The setup deliberately does not expose the management UI or enable production feedback.

Record whether you scanned using a **physical camera** or opened the decoded link. Do not count an automated browser QR decode as physical-phone acceptance. Sign-off for live Auth0, real Resend delivery and payment belongs in the relevant feature’s test deployment.
