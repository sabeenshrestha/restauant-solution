import { cookies } from 'next/headers';
import { staffScope } from '../../../../../../server/staff-scope.mjs';
import { staffDatabase } from '../../../../../../server/staff-db.mjs';
import { readIdentity, sessionCookie, settings } from '../../../../../../server/staff-session.mjs';
import { OrderLookupError, readOrderLookup } from '../../../../../../server/order-lookup.mjs';

const headers = { 'Cache-Control': 'private, no-store' };

export async function GET(req: Request, { params }: { params: Promise<{ venueId: string }> }) {
  try {
    const { venueId } = await params;
    const cookie = (await cookies()).get(sessionCookie)?.value;
    const identity = cookie && await readIdentity(settings(), cookie);
    if (!identity) throw new OrderLookupError(401, 'Sign in to continue.');
    if (req.headers.get('X-Staff-Scope') !== staffScope(identity, venueId))
      return Response.json({ code: 'staff_scope_changed', message: 'The staff session changed.' },
        { status: 409, headers: { ...headers, 'X-Staff-Scope-Changed': '1' } });
    return Response.json(await readOrderLookup(await staffDatabase(), identity, venueId, new URL(req.url).searchParams), { headers });
  } catch (error) {
    const known = error instanceof OrderLookupError;
    return Response.json({ message: known ? error.message : 'Unable to reach order and payment records.' },
      { status: known ? error.status : 503, headers });
  }
}
