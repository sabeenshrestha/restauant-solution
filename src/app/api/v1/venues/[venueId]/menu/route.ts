import { cookies } from 'next/headers';
import { readIdentity, sessionCookie, settings } from '../../../../../../server/staff-session.mjs';
import { staffScope } from '../../../../../../server/staff-scope.mjs';
import { staffDatabase } from '../../../../../../server/staff-db.mjs';
import { MenuError, publishMenu, readMenuEditor } from '../../../../../../server/menu.mjs';

const headers = { 'Cache-Control': 'private, no-store' };
async function readBody(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) throw new MenuError(400, 'Send JSON menu data.');
  const decoder = new TextDecoder();
  let bytes = 0;
  let body = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 1024 * 1024) {
        await reader.cancel().catch(() => {});
        throw new MenuError(413, 'The menu is too large.');
      }
      body += decoder.decode(value, { stream: true });
    }
    return JSON.parse(body + decoder.decode());
  } catch (error) {
    if (error instanceof MenuError) throw error;
    throw new MenuError(400, 'Invalid JSON menu data.');
  } finally {
    reader.releaseLock();
  }
}

export async function GET(req: Request, { params }: { params: Promise<{ venueId: string }> }) {
  try {
    const { venueId } = await params;
    const cookie = (await cookies()).get(sessionCookie)?.value;
    if (!cookie) throw new MenuError(401, 'Sign in to continue.');
    const config = settings();
    const identity = await readIdentity(config, cookie);
    if (!identity) throw new MenuError(401, 'Sign in to continue.');
    const scope = req.headers.get('X-Staff-Scope');
    if (scope !== null && scope !== staffScope(identity, venueId)) {
      return Response.json({ code: 'staff_scope_changed', message: 'The staff session changed.' },
        { status: 409, headers: { ...headers, 'X-Staff-Scope-Changed': '1' } });
    }
    if (req.method === 'GET') return Response.json(await readMenuEditor(await staffDatabase(), identity, venueId), { headers });
    if (req.headers.get('origin') !== config.origin) throw new MenuError(403, 'A same-origin request is required.');
    if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
      throw new MenuError(400, 'Send JSON menu data.');
    const match = req.headers.get('if-match');
    if (!match || !/^"\d+"$/.test(match)) throw new MenuError(400, 'Send the quoted menu revision in If-Match.');
    const result = await publishMenu(await staffDatabase(), identity, venueId, await readBody(req), Number(match.slice(1, -1)));
    return Response.json(result, { headers });
  } catch (error) {
    const known = error instanceof MenuError;
    const status = known ? error.status : 503;
    return Response.json({ code: `menu_${status}`,
      message: known ? error.message : 'The menu is temporarily unavailable.' }, { status, headers });
  }
}

export const PUT = GET;
