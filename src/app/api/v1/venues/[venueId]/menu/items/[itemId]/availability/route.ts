import { cookies } from 'next/headers';
import { boundedGuestJson } from '../../../../../../../../../server/guest-json';
import { changeMenuAvailability, MenuError } from '../../../../../../../../../server/menu.mjs';
import { staffDatabase } from '../../../../../../../../../server/staff-db.mjs';
import { staffScope } from '../../../../../../../../../server/staff-scope.mjs';
import { readIdentity, sessionCookie, settings } from '../../../../../../../../../server/staff-session.mjs';

const headers = { 'Cache-Control': 'private, no-store' };
const reply = (result: object, status: number) => Response.json(result, { status, headers });

export async function PATCH(req: Request, { params }: { params: Promise<{ venueId: string; itemId: string }> }) {
  try {
    const { venueId, itemId } = await params;
    const cookie = (await cookies()).get(sessionCookie)?.value;
    if (!cookie) return reply({ message: 'Sign in to continue.' }, 401);
    const config = settings();
    const identity = await readIdentity(config, cookie);
    if (!identity) return reply({ message: 'Sign in to continue.' }, 401);
    if (req.headers.get('origin') !== config.origin) return reply({ message: 'A same-origin request is required.' }, 403);
    if (req.headers.get('X-Staff-Scope') !== staffScope(identity, venueId))
      return reply({ message: 'Your staff session changed. Reopen this page.' }, 409);
    if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
      return reply({ message: 'Send JSON availability data.' }, 400);
    const version = /^"(\d+)"$/.exec(req.headers.get('if-match') ?? '');
    if (!version) return reply({ message: 'Send the quoted menu revision in If-Match.' }, 400);
    const { value, tooLarge } = await boundedGuestJson(req, 2048);
    if (tooLarge) return reply({ message: 'Availability data is too large.' }, 413);
    const body = value as { soldOut?: unknown; optionId?: unknown } | null;
    if (!body || typeof body.soldOut !== 'boolean' ||
        Object.keys(body).some(key => key !== 'soldOut' && key !== 'optionId') ||
        (Object.hasOwn(body, 'optionId') && typeof body.optionId !== 'string'))
      return reply({ message: 'Send a sold-out state and optionally an option ID.' }, 400);
    return reply(await changeMenuAvailability(await staffDatabase(), identity, venueId, itemId,
      { soldOut: body.soldOut, ...(typeof body.optionId === 'string' && { optionId: body.optionId }) }, Number(version[1])), 200);
  } catch (error) {
    if (error instanceof MenuError) return reply({ message: error.message }, error.status);
    return reply({ message: 'Availability could not be confirmed. Refresh the published menu before retrying.' }, 503);
  }
}
