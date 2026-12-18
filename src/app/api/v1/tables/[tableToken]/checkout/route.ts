import { randomBytes } from 'node:crypto';
import { receiptCookieName, requestReceiptDevice } from '../../../../../../server/guest-sandbox-receipt.mjs';
import { parseCartReview } from '../../../../../../server/cart-review.mjs';
import { assistedCheckoutChannel, isCheckoutChannel, prepareGuestCheckout, startGuestCheckout, previewCheckoutConfig, stripeTestCheckout, validCheckoutKey, recoverGuestCheckout, linkStripeSession } from '../../../../../../server/guest-checkout.mjs';
import { boundedGuestJson } from '../../../../../../server/guest-json';
import { staffDatabase } from '../../../../../../server/staff-db.mjs';

const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' };
const reply = (payload: object, status: number) => Response.json(payload, { headers, status });

export async function POST(req: Request, { params }: { params: Promise<{ tableToken: string }> }) {
  const config = previewCheckoutConfig();
  const { tableToken } = await params;
  if (!config || !isCheckoutChannel(tableToken) || (tableToken === assistedCheckoutChannel && !config.dispatchVenue)) return reply({ kind: 'unavailable' }, 404);
  if (req.headers.get('origin') !== config.origin) return reply({ kind: 'invalid_request' }, 403);
  if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return reply({ kind: 'invalid_request' }, 400);
  const { value, tooLarge } = await boundedGuestJson(req);
  if (tooLarge) return reply({ kind: 'invalid_request' }, 413);
  const input = value as { key?: unknown; action?: unknown; cart?: unknown } | null;
  if (!input || typeof input.key !== 'string' || !validCheckoutKey(input.key)) return reply({ kind: 'invalid_request' }, 400);
  const { key } = input;
  const path = `/t/${tableToken}/pay?attempt=${key}`;
  try {
    if (input.action === 'prepare' && tableToken !== assistedCheckoutChannel) {
      const cart = parseCartReview(input.cart);
      if (!cart) return reply({ kind: 'invalid_request' }, 400);
      const secure = config.origin.startsWith('https://');
      const cookieName = receiptCookieName(tableToken, key, secure);
      const existing = requestReceiptDevice(req, cookieName);
      const device = existing ?? randomBytes(32).toString('hex');
      const result = await prepareGuestCheckout(await staffDatabase(), tableToken, key, cart, new Date(), device);
      if (result.kind !== 'prepared') return reply(result, 409);
      const response = reply({ kind: 'prepared', path }, 200);
      if ('receiptGranted' in result && result.receiptGranted && !existing) {
        response.headers.append('Set-Cookie', `${cookieName}=${device}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${secure ? '; Secure' : ''}`);
      }
      return response;
    }
    const db = await staffDatabase();
    if (input.action === 'status') {
      const result = await recoverGuestCheckout(db, tableToken, key, config, path);
      return reply({ kind: result.kind, ...('dispatch' in result && { dispatch: result.dispatch }) }, result.kind === 'missing' ? 404 : 200);
    }
    if (input.action !== 'open') return reply({ kind: 'invalid_request' }, 400);
    const { row, failure } = await startGuestCheckout(db, tableToken, key, new Date(), config);
    // If an earlier attempt can no longer be replayed, try only a read:
    // it may be a completed S13 session whose provider ID was never saved.
    if (failure && failure.kind !== 'expired') return reply({ kind: failure.kind }, 409);
    if (!row || row.stripeSessionId || row.paidConfirmedAt) {
      const status = await recoverGuestCheckout(db, tableToken, key, config, path);
      if (status.kind === 'open' && status.url) return reply({ kind: 'checkout', url: status.url }, 200);
      if (status.kind === 'paid' || status.kind === 'expired') return reply({ kind: status.kind, ...('dispatch' in status && { dispatch: status.dispatch }) }, 200);
      return reply({ kind: failure && status.kind === 'not_started' ? 'expired' : 'checking' }, 200);
    }
    const checkout = await stripeTestCheckout(config, row, path);
    return checkout && await linkStripeSession(db, row, checkout.id)
      ? reply({ kind: 'checkout', url: checkout.url }, 200) : reply({ kind: 'checking' }, 503);
  } catch {
    return reply({ kind: 'checking' }, 503);
  }
}
