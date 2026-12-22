import { recordStaffRejection } from './security-monitor.mjs';
import { cookies } from 'next/headers';
import { staffDatabase } from './staff-db.mjs';
import { readIdentity, sessionCookie, settings } from './staff-session.mjs';
import { staffScope } from './staff-scope.mjs';
import { FeedbackInboxError, readFeedbackInbox, retryFeedbackNotification, sendPreviewFeedbackNotification } from './feedback-inbox.mjs';
import { revealFeedbackContact, updateFeedbackCase } from './feedback-case-workflow.mjs';
import { feedbackClosureConfigured, writeFeedbackErasure } from './feedback-erasure-ledger.mjs';
import { notificationConfig, previewFeedbackRecipient, resendFeedback } from './feedback-notifications.mjs';

const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' };

async function readCaseUpdate(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) throw new FeedbackInboxError(400, 'Send a JSON case update.');
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 8192) {
        await reader.cancel().catch(() => {});
        throw new FeedbackInboxError(413, 'Case update is too large.');
      }
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch (error) {
    if (error instanceof FeedbackInboxError) throw error;
    throw new FeedbackInboxError(400, 'Send valid JSON.');
  } finally { reader.releaseLock(); }
}

export async function feedbackInboxRequest(req: Request, venue: string, reference?: string, operation?: 'preview-send' | 'contact') {
  try {
    const cookie = (await cookies()).get(sessionCookie)?.value;
    if (!cookie) throw new FeedbackInboxError(401, 'Sign in to continue.');
    const config = settings();
    const identity = await readIdentity(config, cookie);
    if (!identity) throw new FeedbackInboxError(401, 'Sign in to continue.');
    const scope = req.headers.get('X-Staff-Scope');
    if ((scope !== null || req.method === 'PATCH' || operation === 'contact') && scope !== staffScope(identity, venue)) {
      return Response.json({ code: 'staff_scope_changed', message: 'The staff session changed.' },
        { status: 409, headers: { ...headers, 'X-Staff-Scope-Changed': '1' } });
    }
    if (reference === undefined) {
      const params = new URL(req.url).searchParams;
      const search = params.get('reference') ?? '';
      const view = params.get('view') ?? '';
      const cursor = params.get('cursor') ?? '';
      const state = params.get('state') ?? '';
      return Response.json(await readFeedbackInbox(await staffDatabase(), identity, venue, search, { view, cursor, ...(state && { state }), ...(search && { closureEnabled: feedbackClosureConfigured() }), ...(previewFeedbackRecipient() && { previewSend: true }) }), { headers });
    }
    if (req.headers.get('origin') !== config.origin)
      throw new FeedbackInboxError(403, 'A same-origin request is required.');
    if (operation === 'contact') {
      const match = req.headers.get('if-match');
      if (!match || !/^"\d+"$/.test(match)) throw new FeedbackInboxError(400, 'Send the current quoted case revision.');
      return Response.json(await revealFeedbackContact(await staffDatabase(), identity, venue, reference,
        Number(match.slice(1, -1))), { headers });
    }
    if (req.method === 'PATCH') {
      const match = req.headers.get('if-match');
      if (!match || !/^"\d+"$/.test(match)) throw new FeedbackInboxError(400, 'Send the current quoted case revision.');
      if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
        throw new FeedbackInboxError(400, 'Send a JSON case update.');
      const input = await readCaseUpdate(req);
      const db = await staffDatabase();
      const ledger = feedbackClosureConfigured() ? (marker: Parameters<typeof writeFeedbackErasure>[1]) => writeFeedbackErasure(db, marker) : undefined;
      return Response.json(await updateFeedbackCase(db, identity, venue, reference, Number(match.slice(1, -1)), input, ledger), { headers });
    }
    if (operation === 'preview-send') {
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
    recordStaffRejection(known ? error.status : 503, 'staff_feedback');
    return Response.json({ message: known ? error.message : 'The feedback inbox is temporarily unavailable.' },
      { status: known ? error.status : 503, headers });
  }
}
