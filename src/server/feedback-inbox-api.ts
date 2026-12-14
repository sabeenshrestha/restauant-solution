import { cookies } from 'next/headers';
import { staffDatabase } from './staff-db.mjs';
import { readIdentity, sessionCookie, settings } from './staff-session.mjs';
import { staffScope } from './staff-scope.mjs';
import { FeedbackInboxError, readFeedbackInbox, retryFeedbackNotification, sendPreviewFeedbackNotification } from './feedback-inbox.mjs';
import { notificationConfig, previewFeedbackRecipient, resendFeedback } from './feedback-notifications.mjs';

const headers = { 'Cache-Control': 'private, no-store' };

export async function feedbackInboxRequest(req: Request, venue: string, reference?: string, sendInPreview = false) {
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
      return Response.json(await readFeedbackInbox(await staffDatabase(), identity, venue, search, { view, cursor, ...(previewFeedbackRecipient() && { previewSend: true }) }), { headers });
    }
    if (req.headers.get('origin') !== config.origin)
      throw new FeedbackInboxError(403, 'A same-origin request is required.');
    if (sendInPreview) {
      const allowedRecipient = previewFeedbackRecipient();
      if (!allowedRecipient) throw new FeedbackInboxError(404, 'Preview test sending is not available.');
      let delivery: ReturnType<typeof notificationConfig>;
      try {
        // Manual Preview testing does not enable the scheduler or the standalone worker.
        delivery = notificationConfig({ ...process.env, FEEDBACK_EMAIL_ENABLED: 'true' });
      } catch {
        throw new FeedbackInboxError(503, 'Set the Preview-only Resend API key and sender first.');
      }
      if (!delivery) throw new FeedbackInboxError(503, 'Preview email is not configured.');
      return Response.json(await sendPreviewFeedbackNotification(await staffDatabase(), identity, venue, reference,
        { ...delivery, allowedRecipient, send: resendFeedback(delivery.apiKey) }), { headers });
    }
    return Response.json(await retryFeedbackNotification(await staffDatabase(), identity, venue, reference,
      req.headers.get('Idempotency-Key')), { status: 202, headers });
  } catch (error) {
    const known = error instanceof FeedbackInboxError;
    return Response.json({ message: known ? error.message : 'The feedback inbox is temporarily unavailable.' },
      { status: known ? error.status : 503, headers });
  }
}
