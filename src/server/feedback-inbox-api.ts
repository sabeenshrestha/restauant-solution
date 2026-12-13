import { cookies } from 'next/headers';
import { staffDatabase } from './staff-db.mjs';
import { readIdentity, sessionCookie, settings } from './staff-session.mjs';
import { staffScope } from './staff-scope.mjs';
import { FeedbackInboxError, readFeedbackInbox, retryFeedbackNotification } from './feedback-inbox.mjs';

const headers = { 'Cache-Control': 'private, no-store' };

export async function feedbackInboxRequest(req: Request, venue: string, reference?: string) {
  try {
    const cookie = (await cookies()).get(sessionCookie)?.value;
    if (!cookie) throw new FeedbackInboxError(401, 'Sign in to continue.');
    const config = settings();
    const identity = await readIdentity(config, cookie);
    if (!identity) throw new FeedbackInboxError(401, 'Sign in to continue.');
    const scope = req.headers.get('X-Staff-Scope');
    if (scope !== null && scope !== staffScope(identity, venue)) {
      return Response.json({ code: 'staff_scope_changed', message: 'The staff session changed.' },
        { status: 409, headers: { ...headers, 'X-Staff-Scope-Changed': '1' } });
    }
    if (reference === undefined) {
      const params = new URL(req.url).searchParams;
      const search = params.get('reference') ?? '';
      const view = params.get('view') ?? '';
      const cursor = params.get('cursor') ?? '';
      return Response.json(await readFeedbackInbox(await staffDatabase(), identity, venue, search, { view, cursor }), { headers });
    }
    if (req.headers.get('origin') !== config.origin)
      throw new FeedbackInboxError(403, 'A same-origin request is required.');
    return Response.json(await retryFeedbackNotification(await staffDatabase(), identity, venue, reference,
      req.headers.get('Idempotency-Key')), { status: 202, headers });
  } catch (error) {
    const known = error instanceof FeedbackInboxError;
    return Response.json({ message: known ? error.message : 'The feedback inbox is temporarily unavailable.' },
      { status: known ? error.status : 503, headers });
  }
}
