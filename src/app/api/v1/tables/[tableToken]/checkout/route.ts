import { parseCartReview } from '../../../../../../server/cart-review.mjs';
import { prepareGuestCheckout, startGuestCheckout, previewCheckoutConfig, stripeTestCheckout, validCheckoutKey } from '../../../../../../server/guest-checkout.mjs';
import { boundedGuestJson } from '../../../../../../server/guest-json';
import { staffDatabase } from '../../../../../../server/staff-db.mjs';
import { isTableQrToken } from '../../../../../../server/table-qr.mjs';

const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' };
const reply = (payload: object, status: number) => Response.json(payload, { headers, status });

export async function POST(req: Request, { params }: { params: Promise<{ tableToken: string }> }) {
  const config = previewCheckoutConfig();
  const { tableToken } = await params;
  if (!config || !isTableQrToken(tableToken)) return reply({ kind: 'unavailable' }, 404);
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
    if (input.action === 'prepare') {
      const cart = parseCartReview(input.cart);
      if (!cart) return reply({ kind: 'invalid_request' }, 400);
      const result = await prepareGuestCheckout(await staffDatabase(), tableToken, key, cart);
      return result.kind === 'prepared' ? reply({ kind: 'prepared', path }, 200) : reply(result, 409);
    }
    if (input.action !== 'open') return reply({ kind: 'invalid_request' }, 400);
    const { row, failure } = await startGuestCheckout(await staffDatabase(), tableToken, key);
    if (failure) return reply({ kind: failure.kind }, 409);
    const url = await stripeTestCheckout(config, row, path);
    return url ? reply({ kind: 'checkout', url }, 200) : reply({ kind: 'checking' }, 503);
  } catch {
    return reply({ kind: 'checking' }, 503);
  }
}
