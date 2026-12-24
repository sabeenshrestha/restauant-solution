import { recordStaffRejection } from '../../../../../../server/security-monitor.mjs';
import { cookies } from 'next/headers';
import { parseCartReview } from '../../../../../../server/cart-review.mjs';
import { assistedCheckoutChannel, cancelAssistedSandboxBill, checkAssistedSandboxBill, previewCheckoutConfig, renderAssistedPayQr, submitAssistedSandboxBill, validCheckoutKey } from '../../../../../../server/guest-checkout.mjs';
import { boundedGuestJson } from '../../../../../../server/guest-json';
import { staffDatabase } from '../../../../../../server/staff-db.mjs';
import { staffScope } from '../../../../../../server/staff-scope.mjs';
import { readIdentity, sessionCookie, settings } from '../../../../../../server/staff-session.mjs';

const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' };
const reply = (payload: object, status: number) => {
  recordStaffRejection(status, 'staff_assisted_order');
  return Response.json(payload, { headers, status });
};

export async function POST(req: Request, { params }: { params: Promise<{ venueId: string }> }) {
  const config = previewCheckoutConfig();
  const { venueId } = await params;
  if (!config || config.dispatchVenue !== venueId) return reply({ kind: 'unavailable' }, 404);
  if (req.headers.get('origin') !== config.origin) return reply({ kind: 'invalid_request' }, 403);
  if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return reply({ kind: 'invalid_request' }, 400);
  try {
    const cookie = (await cookies()).get(sessionCookie)?.value;
    const identity = cookie ? await readIdentity(settings(), cookie) : null;
    if (!identity) return reply({ kind: 'signed_out' }, 401);
    if (req.headers.get('X-Staff-Scope') !== staffScope(identity, venueId))
      return Response.json({ kind: 'scope_changed' }, { status: 409, headers: { ...headers, 'X-Staff-Scope-Changed': '1' } });
    const { value, tooLarge } = await boundedGuestJson(req);
    if (tooLarge) return reply({ kind: 'invalid_request' }, 413);
    const input = value as { key?: unknown; table?: unknown; action?: unknown; cart?: unknown } | null;
    if (!input || typeof input.key !== 'string' || !validCheckoutKey(input.key)) return reply({ kind: 'invalid_request' }, 400);
    const db = await staffDatabase();
    if (input.action === 'status') {
      const result = await checkAssistedSandboxBill(db, identity, venueId, input.key, config);
      if (result.kind === 'rate_limited') return Response.json(result, { status: 429, headers: { ...headers, 'Retry-After': '300' } });
      return reply(result, result.kind === 'forbidden' ? 403 : result.kind === 'missing' ? 404 : 200);
    }
    if (input.action === 'cancel') {
      const result = await cancelAssistedSandboxBill(db, identity, venueId, input.key);
      return reply(result, result.kind === 'cancelled' ? 200 : result.kind === 'forbidden' ? 403 : 409);
    }
    const cart = parseCartReview(input.cart);
    if (input.action !== 'submit' || !cart || typeof input.table !== 'string' || !input.table || input.table.length > 128)
      return reply({ kind: 'invalid_request' }, 400);
    const result = await submitAssistedSandboxBill(db, identity, venueId, input.table, input.key, cart, new Date(), true);
    if (result.kind === 'prepared') {
      const url = new URL(`/t/${assistedCheckoutChannel}/pay?attempt=${input.key}`, config.origin).href;
      const qr = await renderAssistedPayQr(url);
      return reply({ ...result, url, qr }, 200);
    }
    if (result.kind === 'rate_limited') return Response.json(result, { status: 429, headers: { ...headers, 'Retry-After': '300' } });
    return reply(result, result.kind === 'forbidden' ? 403 : 409);
  } catch { return reply({ kind: 'checking' }, 503); }
}
