import { randomBytes } from 'node:crypto';
import { receiptCookieName, requestReceiptDevice } from '../../../../../../server/guest-sandbox-receipt.mjs';
import { readSandboxFoodProgress } from '../../../../../../server/guest-food-progress.mjs';
import { parseGuestCheckoutCart } from '../../../../../../server/cart-review.mjs';
import { assistedCheckoutChannel, isCheckoutChannel, prepareGuestCheckout, guestCheckoutSummary, startGuestCheckout, retryGuestCheckout, previewCheckoutConfig, stripeTestCheckout, validCheckoutKey, recoverGuestCheckout, linkStripeSession } from '../../../../../../server/guest-checkout.mjs';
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
  const input = value as { key?: unknown; action?: unknown; cart?: unknown; checkoutGeneration?: unknown; quote?: unknown } | null;
  if (!input || typeof input.key !== 'string' || !validCheckoutKey(input.key)) return reply({ kind: 'invalid_request' }, 400);
  const { key } = input;
  const path = `/t/${tableToken}/pay?attempt=${key}`;
  try {
    if (input.action === 'prepare' && tableToken !== assistedCheckoutChannel) {
      const cart = parseGuestCheckoutCart(input.cart);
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
        ? await guestCheckoutSummary(db, tableToken, key) : null;
      const bill = summary && { lines: summary.lines, totalCents: summary.totalCents, table: summary.table };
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
