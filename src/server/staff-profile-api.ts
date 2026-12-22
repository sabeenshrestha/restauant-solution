import { recordStaffRejection } from './security-monitor.mjs';
import { cookies } from 'next/headers';
import { Binary } from 'mongodb';
import { readIdentity, sessionCookie, settings } from './staff-session.mjs';
import { staffScope } from './staff-scope.mjs';
import { staffDatabase } from './staff-db.mjs';
import { readStaffProfile, saveStaffProfile, staffProfileAccess, StaffProfileError } from './staff-profile.mjs';

const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin' };

async function profileBody(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) throw new StaffProfileError(400, 'Send a profile update.');
  let bytes = 0;
  let text = '';
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      bytes += next.value.byteLength;
      if (bytes > 180_000) {
        await reader.cancel().catch(() => {});
        throw new StaffProfileError(413, 'Profile photo is too large.');
      }
      text += decoder.decode(next.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch (error) {
    if (error instanceof StaffProfileError) throw error;
    throw new StaffProfileError(400, 'Send valid JSON.');
  } finally { reader.releaseLock(); }
}

export async function staffProfileRequest(req: Request, photo = false) {
  try {
    const cookie = (await cookies()).get(sessionCookie)?.value;
    if (!cookie) throw new StaffProfileError(401, 'Sign in to continue.');
    const config = settings();
    const identity = await readIdentity(config, cookie);
    if (!identity) throw new StaffProfileError(401, 'Sign in to continue.');
    const db = await staffDatabase();
    if (photo) {
      await staffProfileAccess(db, identity);
      const blob = await readStaffProfile(db, identity, true);
      if (!(blob instanceof Binary)) throw new StaffProfileError(404, 'No profile photo.');
      return new Response(new Uint8Array(blob.value()), { headers: { ...headers, 'Content-Type': 'image/jpeg' } });
    }
    if (req.headers.get('X-Staff-Scope') !== staffScope(identity, 'self-profile'))
      throw new StaffProfileError(409, 'Your staff session changed. Reload before saving.');
    if (req.headers.get('origin') !== config.origin) throw new StaffProfileError(403, 'A same-origin request is required.');
    if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
      throw new StaffProfileError(400, 'Send a JSON profile update.');
    return Response.json(await saveStaffProfile(db, identity, await profileBody(req)), { headers });
  } catch (error) {
    const known = error instanceof StaffProfileError;
    recordStaffRejection(known ? error.status : 503, 'staff_profile');
    return Response.json({ message: known ? error.message : 'The staff profile is temporarily unavailable.' },
      { status: known ? error.status : 503, headers });
  }
}
