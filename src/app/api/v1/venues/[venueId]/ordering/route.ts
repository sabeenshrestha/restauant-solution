import { cookies } from 'next/headers';
import { staffDatabase } from '../../../../../../server/staff-db.mjs';
import { readIdentity, sessionCookie, settings } from '../../../../../../server/staff-session.mjs';
import { staffScope } from '../../../../../../server/staff-scope.mjs';
import { OrderingControlError, readOrderingControl, updateOrderingControl } from '../../../../../../server/ordering-control.mjs';

const headers = { 'Cache-Control': 'private, no-store' };

async function readBody(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) throw new OrderingControlError(400, 'Send JSON ordering status.');
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 1024) {
        await reader.cancel().catch(() => {});
        throw new OrderingControlError(413, 'Ordering status is too large.');
      }
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch (error) {
    if (error instanceof OrderingControlError) throw error;
    throw new OrderingControlError(400, 'Send valid JSON ordering status.');
  } finally {
    reader.releaseLock();
  }
}

export async function GET(req: Request, { params }: { params: Promise<{ venueId: string }> }) {
  try {
    const { venueId } = await params;
    const cookie = (await cookies()).get(sessionCookie)?.value;
    if (!cookie) throw new OrderingControlError(401, 'Sign in to continue.');
    const config = settings();
    const identity = await readIdentity(config, cookie);
    if (!identity) throw new OrderingControlError(401, 'Sign in to continue.');
    const scope = req.headers.get('X-Staff-Scope');
    if (scope !== null && scope !== staffScope(identity, venueId)) {
      return Response.json({ code: 'staff_scope_changed', message: 'The staff session changed.' },
        { status: 409, headers: { ...headers, 'X-Staff-Scope-Changed': '1' } });
    }
    if (req.method === 'GET') {
      return Response.json(await readOrderingControl(await staffDatabase(), identity, venueId), { headers });
    }
    if (req.headers.get('origin') !== config.origin) throw new OrderingControlError(403, 'A same-origin request is required.');
    if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      throw new OrderingControlError(400, 'Send JSON ordering status.');
    }
    const match = req.headers.get('if-match');
    if (!match || !/^"\d+"$/.test(match)) throw new OrderingControlError(400, 'Send the quoted ordering version in If-Match.');
    const input = await readBody(req);
    return Response.json(await updateOrderingControl(await staffDatabase(), identity, venueId, input,
      Number(match.slice(1, -1))), { headers });
  } catch (error) {
    const known = error instanceof OrderingControlError;
    const status = known ? error.status : 503;
    return Response.json({ code: `ordering_${status}`,
      message: known ? error.message : 'Ordering controls are temporarily unavailable.' }, { status, headers });
  }
}

export const PUT = GET;
