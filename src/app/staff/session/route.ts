import { cookies } from 'next/headers';
import { sessionCookie, settings, staffSessionStatus } from '../../../server/staff-session.mjs';
import { staffRevisionCookie } from '../../../state/staff-session-revision';

async function status(req: Request, activity: boolean) {
  const reply = (code: number, value: object) => Response.json(value, {
    status: code, headers: { 'Cache-Control': 'no-store' },
  });
  try {
    const config = settings();
    if (activity && req.headers.get('origin') !== config.origin)
      return reply(403, { error: 'origin' });
    const jar = await cookies();
    const revision = jar.get(staffRevisionCookie)?.value;
    if (!revision || req.headers.get('X-Staff-Revision') !== revision)
      return reply(401, { error: 'expired' });
    const session = await staffSessionStatus(config, jar.get(sessionCookie)?.value, { activity });
    return session ? reply(200, { expiresAt: session.expiresAt }) : reply(401, { error: 'expired' });
  } catch { return reply(503, { error: 'unavailable' }); }
}

export const GET = (request: Request) => status(request, false);
export const POST = (request: Request) => status(request, true);
