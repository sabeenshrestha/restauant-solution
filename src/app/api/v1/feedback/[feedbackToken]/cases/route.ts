import { staffDatabase } from '../../../../../../server/staff-db.mjs';
import { FeedbackError, feedbackEnabled, isFeedbackToken, submitFeedback } from '../../../../../../server/feedback.mjs';

const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' };

async function feedbackBody(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) throw new FeedbackError(400, 'Send JSON feedback.');
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 16 * 1024) {
        await reader.cancel().catch(() => {});
        throw new FeedbackError(413, 'Feedback is too large.');
      }
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch (error) {
    if (error instanceof FeedbackError) throw error;
    throw new FeedbackError(400, 'Send valid JSON feedback.');
  } finally {
    reader.releaseLock();
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ feedbackToken: string }> }) {
  try {
    const { feedbackToken } = await params;
    if (!feedbackEnabled() || !isFeedbackToken(feedbackToken)) throw new FeedbackError(404, 'Ask a staff member for the current feedback code.');
    const configured = process.env.STAFF_APP_URL;
    if (!configured) throw new Error('Feedback origin not configured');
    if (req.headers.get('origin') !== new URL(configured).origin) throw new FeedbackError(403, 'Open the feedback form to submit.');
    if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      throw new FeedbackError(400, 'Send JSON feedback.');
    }
    const body = await feedbackBody(req);
    const result = await submitFeedback(await staffDatabase(), feedbackToken, req.headers.get('Idempotency-Key'), body);
    return Response.json(result, { status: 201, headers });
  } catch (error) {
    const known = error instanceof FeedbackError;
    const status = known ? error.status : 503;
    return Response.json({ message: known ? error.message : 'Feedback is temporarily unavailable. Please try again.' },
      { status, headers: status === 429 ? { ...headers, 'Retry-After': '60' } : headers });
  }
}
