import { cookies } from 'next/headers';
import { staffDatabase } from '../../../../../../server/staff-db.mjs';
import { readIdentity, sessionCookie, settings } from '../../../../../../server/staff-session.mjs';
import { staffScope } from '../../../../../../server/staff-scope.mjs';
import { readVenueAudit, VenueAuditError } from '../../../../../../server/venue-audit.mjs';

const headers = { 'Cache-Control': 'private, no-store' };

export async function GET(req: Request, { params }: { params: Promise<{ venueId: string }> }) {
  try {
    const { venueId } = await params;
    const cookie = (await cookies()).get(sessionCookie)?.value;
    if (!cookie) throw new VenueAuditError(401, 'Sign in to continue.');
    const config = settings();
    const identity = await readIdentity(config, cookie);
    if (!identity) throw new VenueAuditError(401, 'Sign in to continue.');
    const scope = req.headers.get('X-Staff-Scope');
    if (scope !== null && scope !== staffScope(identity, venueId)) {
      return Response.json({ code: 'staff_scope_changed', message: 'The staff session changed.' },
        { status: 409, headers: { ...headers, 'X-Staff-Scope-Changed': '1' } });
    }
    const query = new URL(req.url).searchParams;
    return Response.json(await readVenueAudit(await staffDatabase(), identity, venueId, {
      category: query.get('category') ?? '', cursor: query.get('cursor'),
      search: query.get('search') ?? '', from: query.get('from') ?? '', to: query.get('to') ?? '',
    }), { headers });
  } catch (error) {
    const known = error instanceof VenueAuditError;
    return Response.json({ message: known ? error.message : 'Audit history is temporarily unavailable.' },
      { status: known ? error.status : 503, headers });
  }
}
