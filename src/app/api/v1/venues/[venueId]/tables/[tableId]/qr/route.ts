import { cookies } from 'next/headers';
import { readIdentity, sessionCookie, settings } from '../../../../../../../../server/staff-session.mjs';
import { staffScope } from '../../../../../../../../server/staff-scope.mjs';
import { staffDatabase } from '../../../../../../../../server/staff-db.mjs';
import { issueTableQr, TableQrError } from '../../../../../../../../server/table-qr.mjs';

type Context = { params: Promise<{ venueId: string, tableId: string }> };
const headers = { 'Cache-Control': 'private, no-store' };

export async function POST(req: Request, { params }: Context) {
  try {
    const cookie = (await cookies()).get(sessionCookie)?.value;
    if (!cookie) throw new TableQrError(401, 'Sign in to continue.');
    const config = settings();
    const identity = await readIdentity(config, cookie);
    if (!identity) throw new TableQrError(401, 'Sign in to continue.');
    if (req.headers.get('origin') !== config.origin)
      throw new TableQrError(403, 'A same-origin request is required.');
    const { venueId, tableId } = await params;
    if (req.headers.get('X-Staff-Scope') !== staffScope(identity, venueId))
      return Response.json({ code: 'staff_scope_changed', message: 'The staff session changed.' },
        { status: 409, headers: { ...headers, 'X-Staff-Scope-Changed': '1' } });
    const match = req.headers.get('If-Match');
    if (!match || !/^"[0-9]{1,16}"$/.test(match)) throw new TableQrError(400, 'Pass the quoted QR version in If-Match.');
    return Response.json(await issueTableQr(await staffDatabase(), identity, venueId, tableId,
      Number(match.slice(1, -1)), config.origin), { headers, status: 201 });
  } catch (error) {
    const status = error instanceof TableQrError ? error.status : 503;
    const message = error instanceof TableQrError ? error.message : 'Table QR codes are temporarily unavailable.';
    return Response.json({ code: `table_qr_${status}`, message }, { status, headers });
  }
}
