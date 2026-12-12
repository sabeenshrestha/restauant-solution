import { timingSafeEqual } from 'node:crypto';
import { staffDatabase } from './staff-db.mjs';
import { notificationConfig, processFeedbackNotification, resendFeedback } from './feedback-notifications.mjs';

const headers = { 'Cache-Control': 'no-store' };
const batchLimit = 3;
// Leave time for the current provider request and database finalization.
const startBudgetMs = 20_000;

export async function runFeedbackCron(request, {
  env = process.env, database = staffDatabase, sender = resendFeedback, clock = () => performance.now(),
} = {}) {
  if (request.method !== 'GET') return new Response(null, { status: 405, headers: { ...headers, Allow: 'GET' } });
  const secret = env.CRON_SECRET;
  const actual = request.headers.get('authorization');
  if (!secret || secret.length < 32 || !actual) return new Response(null, { status: 404, headers });
  const expected = Buffer.from(`Bearer ${secret}`);
  const supplied = Buffer.from(actual);
  if (supplied.length !== expected.length || !timingSafeEqual(expected, supplied))
    return new Response(null, { status: 404, headers });

  try {
    const config = notificationConfig(env);
    if (!config) return new Response(null, { status: 204, headers });
    const started = clock();
    const db = await database();
    const delivery = { ...config, send: sender(config.apiKey) };
    let processed = 0;
    while (processed < batchLimit && clock() - started < startBudgetMs) {
      if (!await processFeedbackNotification(db, delivery)) break;
      processed++;
    }
    return Response.json({ processed }, { headers });
  } catch {
    // No credentials, message bodies, destinations or provider errors in the response.
    return new Response(null, { status: 503, headers });
  }
}
