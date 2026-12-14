import { cookies } from 'next/headers';
import { readIdentity, sessionCookie, settings } from '../../../../../../../../server/staff-session.mjs';
import { staffScope } from '../../../../../../../../server/staff-scope.mjs';
import { staffDatabase } from '../../../../../../../../server/staff-db.mjs';
import { issueTableQr, readTableQr, TableQrError } from '../../../../../../../../server/table-qr.mjs';

type Context = { params: Promise<{ venueId: string, tableId: string }> };
const headers = { 'Cache-Control': 'private, no-store' };

async function recoveryToken(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) throw new TableQrError(400, 'Paste the existing guest table link.');
  let token = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return token;
      if (token.length + value.byteLength > 43) {
        await reader.cancel().catch(() => {});
        throw new TableQrError(400, 'Invalid guest table link.');
      }
      token += Buffer.from(value).toString('latin1');
    }
  } finally { reader.releaseLock(); }
}

async function handle(req: Request, { params }: Context, action: 'read' | 'issue' | 'restore') {
  try {
    const cookie = (await cookies()).get(sessionCookie)?.value;
    if (!cookie) throw new TableQrError(401, 'Sign in to continue.');
    const config = settings();
    const identity = await readIdentity(config, cookie);
    if (!identity) throw new TableQrError(401, 'Sign in to continue.');
    if (action !== 'read' && req.headers.get('origin') !== config.origin)
      throw new TableQrError(403, 'A same-origin request is required.');
    const { venueId, tableId } = await params;
    if (req.headers.get('X-Staff-Scope') !== staffScope(identity, venueId))
      return Response.json({ code: 'staff_scope_changed', message: 'The staff session changed.' },
        { status: 409, headers: { ...headers, 'X-Staff-Scope-Changed': '1' } });
    if (action === 'read') return Response.json(
      await readTableQr(await staffDatabase(), identity, venueId, tableId, config.origin, config.key), { headers },
    );
    const match = req.headers.get('If-Match');
    if (!match || !/^"[0-9]{1,16}"$/.test(match)) throw new TableQrError(400, 'Pass the quoted QR version in If-Match.');
    return Response.json(await issueTableQr(await staffDatabase(), identity, venueId, tableId,
      Number(match.slice(1, -1)), config.origin, config.key, action === 'restore' ? await recoveryToken(req) : undefined),
    { headers, status: action === 'issue' ? 201 : 200 });
  } catch (error) {
    const status = error instanceof TableQrError ? error.status : 503;
    const message = error instanceof TableQrError ? error.message : 'Table QR codes are temporarily unavailable.';
    return Response.json({ code: `table_qr_${status}`, message }, { status, headers });
  }
}

export const GET = (req: Request, context: Context) => handle(req, context, 'read');
export const POST = (req: Request, context: Context) => handle(req, context, 'issue');
export const PATCH = (req: Request, context: Context) => handle(req, context, 'restore');
