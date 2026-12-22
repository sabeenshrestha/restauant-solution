import { recordStaffRejection } from './security-monitor.mjs';
import { cookies } from 'next/headers';
import { randomUUID } from 'node:crypto';
import { readIdentity, sessionCookie, settings } from './staff-session.mjs';
import { staffScope } from './staff-scope.mjs';
import { staffDatabase } from './staff-db.mjs';
import { VenueSettingsError, createVenue, readVenueSettings, saveVenueSettings } from './venue-settings.mjs';

async function settingsBody(req: Request): Promise<unknown> {
  const reader = req.body?.getReader();
  if (!reader) throw new VenueSettingsError(400, 'Send JSON venue settings.');
  const decoder = new TextDecoder();
  let body = '';
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 128 * 1024) {
        await reader.cancel().catch(() => {});
        throw new VenueSettingsError(413, 'Venue settings are too large.');
      }
      body += decoder.decode(value, { stream: true });
    }
    return JSON.parse(body + decoder.decode());
  } catch (error) {
    if (error instanceof VenueSettingsError) throw error;
    throw new VenueSettingsError(400, 'Invalid JSON.');
  } finally {
    reader.releaseLock();
  }
}

export async function venueSettingsRequest(req: Request, venue: string) {
  const headers = { 'Cache-Control': 'private, no-store' };
  try {
    const cookie = (await cookies()).get(sessionCookie)?.value;
    if (!cookie) throw new VenueSettingsError(401, 'Sign in to continue.');
    const config = settings();
    const identity = await readIdentity(config, cookie);
    if (!identity) throw new VenueSettingsError(401, 'Sign in to continue.');
    const scope = req.headers.get('X-Staff-Scope');
    if (scope !== null && scope !== staffScope(identity, venue)) {
      return Response.json({ code: 'staff_scope_changed', message: 'The staff session changed.' },
        { status: 409, headers: { ...headers, 'X-Staff-Scope-Changed': '1' } });
    }
    if (req.method === 'GET') {
      return Response.json(await readVenueSettings(await staffDatabase(), identity, venue), { headers });
    }
    if (req.headers.get('origin') !== config.origin)
      throw new VenueSettingsError(403, 'A same-origin request is required.');
    if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
      throw new VenueSettingsError(400, 'Send JSON venue settings.');
    if (req.method === 'POST') {
      const body = await settingsBody(req);
      const created = await createVenue(await staffDatabase(), identity, venue, body, req.headers.get('idempotency-key'));
      return Response.json(created, { status: 201, headers });
    }
    const match = req.headers.get('if-match');
    if (!match || !/^"\d+"$/.test(match)) throw new VenueSettingsError(400, 'Send the quoted settings version in If-Match.');
    const version = Number(match.slice(1, -1));
    const body = await settingsBody(req);
    return Response.json(await saveVenueSettings(await staffDatabase(), identity, venue, body, version), { headers });
  } catch (error) {
    const known = error instanceof VenueSettingsError;
    const status = known ? error.status : 503;
    recordStaffRejection(status, 'venue_settings');
    return Response.json({
      code: `venue_settings_${status}`,
      message: known ? error.message : 'Venue settings are temporarily unavailable.',
      requestId: randomUUID(),
    }, { status, headers });
  }
}
