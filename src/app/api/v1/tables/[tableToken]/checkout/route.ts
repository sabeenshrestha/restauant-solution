import { randomBytes } from 'node:crypto';
import { receiptCookieName, requestReceiptDevice, sandboxBillId } from '../../../../../../server/guest-sandbox-receipt.mjs';
import { missingPilotRouting } from '../../../../../../server/sandbox-routing.mjs';
import { readSandboxFoodProgress } from '../../../../../../server/guest-food-progress.mjs';
import { parseGuestCheckoutCart } from '../../../../../../server/cart-review.mjs';
import { assistedCheckoutChannel, isCheckoutChannel, prepareGuestCheckout, guestCheckoutSummary, startGuestCheckout, retryGuestCheckout, previewCheckoutConfig, stripeTestCheckout, validCheckoutKey, recoverGuestCheckout, linkStripeSession } from '../../../../../../server/guest-checkout.mjs';
import { boundedGuestJson } from '../../../../../../server/guest-json';
import { admitAssistedCheckoutClaim, admitCheckout, authorizedCheckout, checkoutSource } from '../../../../../../server/guest-checkout-security.mjs';
import { resolveTableQr } from '../../../../../../server/table-qr.mjs';
import { staffDatabase } from '../../../../../../server/staff-db.mjs';

const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' };
const reply = (payload: object, status: number) => Response.json(payload, { headers, status });
const throttled = () => Response.json({ kind: 'rate_limited' }, { status: 429, headers: { ...headers, 'Retry-After': '300' } });

export async function POST(req: Request, { params }: { params: Promise<{ tableToken: string }> }) {
  const config = previewCheckoutConfig();
  const { tableToken } = await params;
  if (!config || !isCheckoutChannel(tableToken) || (tableToken === assistedCheckoutChannel && !config.dispatchVenue)) return reply({ kind: 'unavailable' }, 404);
  if (req.headers.get('origin') !== config.origin) return reply({ kind: 'invalid_request' }, 403);
  if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return reply({ kind: 'invalid_request' }, 400);
  const { value, tooLarge } = await boundedGuestJson(req);
  if (tooLarge) return reply({ kind: 'invalid_request' }, 413);
  const input = value as { key?: unknown; action?: unknown; cart?: unknown; round?: unknown; checkoutGeneration?: unknown; quote?: unknown } | null;
  if (!input || typeof input.key !== 'string' || !validCheckoutKey(input.key)) return reply({ kind: 'invalid_request' }, 400);
  const { key } = input;
  const path = `/t/${tableToken}/pay?attempt=${key}`;
  try {
    const db = await staffDatabase();
    const secure = config.origin.startsWith('https://');
    const cookieName = receiptCookieName(tableToken, key, secure);
    const existing = requestReceiptDevice(req, cookieName);
    const device = existing ?? randomBytes(32).toString('hex');
    const grantCookie = (response: Response) => {
      if (!existing) response.headers.append('Set-Cookie', `${cookieName}=${device}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${secure ? '; Secure' : ''}`);
      return response;
    };
    // Establish the browser cookie before mutating any bill. A lost response
    // cannot strand a newly prepared/claimed bill without its owning cookie.
    if (!existing && ((input.action === 'prepare' && tableToken !== assistedCheckoutChannel) ||
      (input.action === 'claim' && tableToken === assistedCheckoutChannel)))
      return grantCookie(reply({ kind: 'device_required' }, 428));
    if (input.action === 'prepare' && tableToken !== assistedCheckoutChannel) {
      const cart = parseGuestCheckoutCart(input.cart);
      const round = input.round;
      if (!cart || (round !== undefined && (typeof round !== 'string' || !/^[a-f0-9]{32}$/.test(round)))) return reply({ kind: 'invalid_request' }, 400);
      const authorized = await authorizedCheckout(db, tableToken, key, existing);
      if (!authorized) {
        // Existing private bills must not be claimed using only a copied key.
        if (await db.collection('guestCheckoutTests').findOne({ _id: sandboxBillId(tableToken, key) }, { projection: { _id: 1 } }))
          return reply({ kind: 'unavailable' }, 404);
        const table = await resolveTableQr(db, tableToken);
        if (!table) return reply({ kind: 'unavailable' }, 404);
        if (!await admitCheckout(db, table, checkoutSource(req), 'prepare')) return throttled();
      }
      const result = await prepareGuestCheckout(db, tableToken, key, cart, new Date(), device, round);
      if (result.kind !== 'prepared') return reply(result, 409);
      if (!('receiptGranted' in result) || !result.receiptGranted) return reply({ kind: 'unavailable' }, 404);
      return grantCookie(reply({ kind: 'prepared', path }, 200));
    }
    if (input.action === 'claim') {
      const claim = await admitAssistedCheckoutClaim(db, tableToken, key, device, config.dispatchVenue, checkoutSource(req));
      if (claim === 'rate_limited') return throttled();
      if (claim !== 'claimed') return reply({ kind: 'unavailable' }, 404);
      return grantCookie(reply({ kind: 'claimed' }, 200));
    }
    const authorized = await authorizedCheckout(db, tableToken, key, existing);
    if (!authorized) return reply({ kind: 'unavailable' }, 404);
    // Only unreconciled pilot payments may need a provider read after confirmation.
    if (['status', 'open', 'retry'].includes(String(input.action)) && (!authorized.paidConfirmedAt || missingPilotRouting(authorized)) &&
        !await admitCheckout(db, authorized.table, checkoutSource(req), 'provider', authorized._id)) return throttled();
    if (input.action === 'progress') {
      const progress = await readSandboxFoodProgress(db, tableToken, key, config.dispatchVenue);
      return progress ? reply({ kind: 'progress', progress }, 200) : reply({ kind: 'unavailable' }, 404);
    }
    const openStripe = async (row: Parameters<typeof stripeTestCheckout>[1]) => {
      const checkout = await stripeTestCheckout(config, row, path);
      return checkout && await linkStripeSession(db, row, checkout.id)
        ? reply({ kind: 'checkout', url: checkout.url }, 200) : reply({ kind: 'checking' }, 503);
    };
    const renderStatus = async (result: { kind: string; url?: string; dispatch?: string }, redirect = false) => {
      if (result.kind === 'open' && result.url && redirect) return reply({ kind: 'checkout', url: result.url }, 200);
      const status = { ...result };
      delete status.url;
      const summary = result.kind === 'paid' || result.kind === 'open'
        ? await guestCheckoutSummary(db, tableToken, key, new Date(), existing) : null;
      const bill = summary && { lines: summary.lines, totalCents: summary.totalCents, table: summary.table, refunds: summary.refunds };
      return reply({ ...status, ...(bill && { bill }) }, result.kind === 'missing' ? 404 : 200);
    };
    if (input.action === 'status') {
      return await renderStatus(await recoverGuestCheckout(db, tableToken, key, config, path));
    }
    if (input.action === 'retry') {
      const version = input.checkoutGeneration;
      if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 0 || version > 8 ||
        (input.quote !== undefined && (typeof input.quote !== 'string' || !validCheckoutKey(input.quote))))
        return reply({ kind: 'invalid_request' }, 400);
      const retry = await retryGuestCheckout(db, tableToken, key, config, path, version, input.quote);
      return 'row' in retry && retry.row ? await openStripe(retry.row) : await renderStatus(retry.status ?? { kind: 'checking' }, true);
    }
    if (input.action !== 'open') return reply({ kind: 'invalid_request' }, 400);
    const { row, failure } = await startGuestCheckout(db, tableToken, key, new Date(), config);
    if (failure && failure.kind !== 'expired') return reply({ kind: failure.kind }, 409);
    if (!row || row.stripeSessionId || row.paidConfirmedAt)
      return await renderStatus(await recoverGuestCheckout(db, tableToken, key, config, path), true);
    return await openStripe(row);

  } catch {
    return reply({ kind: 'checking' }, 503);
  }
}
