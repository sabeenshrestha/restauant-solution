import { staffDatabase } from '../../../../../../server/staff-db.mjs';
import { readGuestMenu } from '../../../../../../server/menu.mjs';
import { isTableQrToken } from '../../../../../../server/table-qr.mjs';
import { parseCartReview, reviewGuestCart } from '../../../../../../server/cart-review.mjs';

const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' };
const reply = (payload: object, status: number) => Response.json(payload, { headers, status });

async function boundedBody(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) return { value: null, tooLarge: false };
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 96 * 1024) {
        await reader.cancel().catch(() => {});
        return { value: null, tooLarge: true };
      }
      text += decoder.decode(value, { stream: true });
    }
    return { value: JSON.parse(text + decoder.decode()) as unknown, tooLarge: false };
  } catch {
    return { value: null, tooLarge: false };
  } finally {
    reader.releaseLock();
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ tableToken: string }> }) {
  try {
    const { tableToken } = await params;
    const unavailable = () => reply({ kind: 'table_unavailable', message: 'Ask a staff member for the current table code.' }, 404);
    if (!isTableQrToken(tableToken)) return unavailable();
    const origin = process.env.STAFF_APP_URL;
    if (!origin || req.headers.get('origin') !== new URL(origin).origin) {
      return reply({ kind: 'invalid_request', message: 'Open the table menu to review this cart.' }, 403);
    }
    if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return reply({ kind: 'invalid_request', message: 'Review requires a JSON cart.' }, 400);
    }
    const body = await boundedBody(req);
    if (body.tooLarge) return reply({ kind: 'invalid_request', message: 'The cart is too large.' }, 413);
    const cart = parseCartReview(body.value);
    if (!cart) return reply({ kind: 'invalid_request', message: 'The cart couldn’t be read. Refresh and try again.' }, 400);
    const result = await readGuestMenu(await staffDatabase(), tableToken, new Date(), true);
    if (!result) return unavailable();
    if (result.ordering !== 'open') return reply({ kind: 'blocked', reason: result.ordering ?? 'hours_unavailable' }, 409);
    const review = reviewGuestCart(cart, result.menu);
    return reply(review, review.kind === 'changed' ? 409 : 200);
  } catch {
    return reply({ kind: 'unavailable', message: 'Cart review is temporarily unavailable. Your draft hasn’t changed.' }, 503);
  }
}
