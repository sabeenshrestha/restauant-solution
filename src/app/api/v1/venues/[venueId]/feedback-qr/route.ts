import { cookies } from 'next/headers';
import { staffDatabase } from '../../../../../../server/staff-db.mjs';
import { FeedbackError, feedbackEnabled, issueFeedbackQr } from '../../../../../../server/feedback.mjs';
import { readIdentity, sessionCookie, settings } from '../../../../../../server/staff-session.mjs';
import { staffScope } from '../../../../../../server/staff-scope.mjs';

const headers = { 'Cache-Control': 'private, no-store' };

export async function POST(req: Request, { params }: { params: Promise<{ venueId: string }> }) {
  try {
    const { venueId } = await params;
    const cookie = (await cookies()).get(sessionCookie)?.value;
    if (!cookie) throw new FeedbackError(401, 'Sign in to continue.');
    const config = settings();
    const identity = await readIdentity(config, cookie);
    if (!identity) throw new FeedbackError(401, 'Sign in to continue.');
    if (!feedbackEnabled()) throw new FeedbackError(404, 'Feedback QR isn’t enabled.');
    if (req.headers.get('origin') !== config.origin) throw new FeedbackError(403, 'A same-origin request is required.');
    const scope = req.headers.get('X-Staff-Scope');
    if (scope !== null && scope !== staffScope(identity, venueId)) {
      return Response.json({ code: 'staff_scope_changed', message: 'The staff session changed.' },
        { status: 409, headers: { ...headers, 'X-Staff-Scope-Changed': '1' } });
    }
    const match = req.headers.get('if-match');
    if (!match || !/^"\d+"$/.test(match)) throw new FeedbackError(400, 'Send the quoted feedback QR version in If-Match.');
    return Response.json(await issueFeedbackQr(await staffDatabase(), identity, venueId,
      Number(match.slice(1, -1)), config.origin), { status: 201, headers });
  } catch (error) {
    const known = error instanceof FeedbackError;
    return Response.json({ message: known ? error.message : 'The feedback QR is temporarily unavailable.' },
      { status: known ? error.status : 503, headers });
  }
}
