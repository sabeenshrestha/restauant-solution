import { recordStaffRejection } from './security-monitor.mjs';
import { cookies } from 'next/headers';
import { advanceFloorRequest, FloorRequestError, readFloorRequests, requestTableHelp } from './floor-requests.mjs';
import { staffDatabase } from './staff-db.mjs';
import { staffScope } from './staff-scope.mjs';
import { readIdentity, sessionCookie, settings } from './staff-session.mjs';
import { isTableQrToken } from './table-qr.mjs';

const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' };
const json = (data: object, status = 200) => Response.json(data, { status, headers: status === 429 ? { ...headers, 'Retry-After': '30' } : headers });
function errorReply(error: unknown) {
  return error instanceof FloorRequestError ? json({ code: error.code, message: error.message }, error.status)
    : json({ code: 'unavailable', message: 'Floor requests are temporarily unavailable.' }, 503);
}
async function readBody(req: Request, origin: string | undefined) {
  if (!origin || req.headers.get('origin') !== new URL(origin).origin)
    throw new FloorRequestError(403, 'invalid_origin', 'Open the app to send this request.');
  const reader = req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === 'application/json'
    ? req.body?.getReader() : null;
  const invalid = () => new FloorRequestError(400, 'invalid_request', 'Send a valid JSON request.');
  if (!reader) throw invalid();
  try {
    const decoder = new TextDecoder();
    let size = 0;
    let text = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 512) {
        await reader.cancel().catch(() => {});
        throw new FloorRequestError(413, 'invalid_request', 'The request is too large.');
      }
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch (error) {
    if (error instanceof FloorRequestError) throw error;
    throw invalid();
  } finally { reader.releaseLock(); }
}

export async function guestTableHelpRequest(req: Request, token: string) {
  try {
    if (!isTableQrToken(token))
      return json({ code: 'table_unavailable', message: 'Scan the current table code or ask a staff member in person.' }, 404);
    const body = await readBody(req, process.env.STAFF_APP_URL);
    return json(await requestTableHelp(await staffDatabase(), token, body, req.headers.get('Idempotency-Key')), 201);
  } catch (error) { return errorReply(error); }
}

export async function staffFloorRequest(req: Request, venue: string, id?: string) {
  try {
    const unauthenticated = () => {
      recordStaffRejection(401, 'floor_requests');
      return json({ code: 'sign_in', message: 'Sign in to continue.' }, 401);
    };
    const cookie = (await cookies()).get(sessionCookie)?.value;
    if (!cookie) return unauthenticated();
    const config = settings();
    const identity = await readIdentity(config, cookie);
    if (!identity) return unauthenticated();
    if (req.headers.get('X-Staff-Scope') !== staffScope(identity, venue))
      return Response.json({ code: 'staff_scope_changed', message: 'The staff session changed.' },
        { status: 409, headers: { ...headers, 'X-Staff-Scope-Changed': '1' } });
    if (id === undefined) return json(await readFloorRequests(await staffDatabase(), identity, venue, new URL(req.url).searchParams));
    const body = await readBody(req, config.origin);
    return json(await advanceFloorRequest(await staffDatabase(), identity, venue, id, body));
  } catch (error) {
    if (error instanceof FloorRequestError) recordStaffRejection(error.status, 'floor_requests');
    return errorReply(error);
  }
}
