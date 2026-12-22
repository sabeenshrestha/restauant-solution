import { recordSecurityEvent } from './security-monitor.mjs';
import { setTimeout as sleep } from 'node:timers/promises';
import { timingSafeEqual } from 'node:crypto';
import { staffDatabase } from './staff-db.mjs';
import { notificationConfig, notificationKind, processFeedbackNotification, resendFeedback } from './feedback-notifications.mjs';

const headers = { 'Cache-Control': 'no-store' };
const batchLimit = 20;
const pauseBetweenJobsMs = 300;
const alertAgeMs = 10 * 60_000;
// Leave time for the current provider request and database finalization.
const startBudgetMs = 35_000;

function validSecret(secret) {
  return typeof secret === 'string' && /^[!-~]{32,}$/.test(secret);
}

function rejectRequest(request, secret) {
  if (request.method !== 'GET') return new Response(null, { status: 405, headers: { ...headers, Allow: 'GET' } });
  const actual = request.headers.get('authorization');
  if (!validSecret(secret) || !actual) return new Response(null, { status: 404, headers });
  const expected = Buffer.from(`Bearer ${secret}`);
  const supplied = Buffer.from(actual);
  if (supplied.length !== expected.length || !timingSafeEqual(expected, supplied))
    return new Response(null, { status: 404, headers });
  return null;
}

export async function runFeedbackCron(request, {
  env = process.env, database = staffDatabase, sender = resendFeedback, clock = () => performance.now(), pause = sleep,
} = {}) {
  const rejected = rejectRequest(request, env.CRON_SECRET);
  if (rejected) {
    recordSecurityEvent('feedback_scheduler_denied', 'feedback_scheduler');
    return rejected;
  }

  try {
    const config = notificationConfig(env);
    if (!config) return new Response(null, { status: 204, headers });
    const started = clock();
    const db = await database();
    const send = sender(config.apiKey);
    let throttled = false;
    const delivery = { ...config, send: async (message, key) => {
      const outcome = await send(message, key);
      throttled = outcome?.code === 'provider_rate_limited';
      return outcome;
    } };
    let processed = 0;
    while (processed < batchLimit && clock() - started < startBudgetMs) {
      if (!await processFeedbackNotification(db, delivery)) break;
      processed++;
      if (throttled) break;
      if (processed < batchLimit && clock() - started + pauseBetweenJobsMs < startBudgetMs)
        await pause(pauseBetweenJobsMs);
      else break;
    }
    return Response.json({ processed }, { headers });
  } catch {
    // No credentials, message bodies, destinations or provider errors in the response.
    recordSecurityEvent('feedback_scheduler_failure', 'feedback_scheduler');
    return new Response(null, { status: 503, headers });
  }
}


// Independent monitoring can still see old jobs when the drain itself stops running.
export async function readFeedbackQueueHealth(request, {
  env = process.env, database = staffDatabase, now = () => new Date(),
} = {}) {
  const rejected = rejectRequest(request, env.FEEDBACK_QUEUE_HEALTH_SECRET);
  if (rejected) {
    recordSecurityEvent('feedback_scheduler_denied', 'feedback_health');
    return rejected;
  }
  if (env.FEEDBACK_EMAIL_ENABLED !== 'true') {
    recordSecurityEvent('feedback_queue_disabled', 'feedback_health');
    return new Response(null, { status: 204, headers });
  }
  try {
    if (!validSecret(env.CRON_SECRET)) {
      recordSecurityEvent('feedback_scheduler_failure', 'feedback_health');
      return Response.json({ status: 'unavailable' }, { status: 503, headers });
    }
    notificationConfig(env);
    const at = now();
    const stale = new Date(at.getTime() - alertAgeMs);
    const jobs = (await database()).collection('jobs');
    const options = { projection: { _id: 1 }, maxTimeMS: 2000 };
    const [queued, abandoned] = await Promise.all([
      jobs.findOne({ kind: notificationKind, state: 'queued', dueAt: { $lte: stale } }, options),
      jobs.findOne({ kind: notificationKind, state: 'leased', leaseUntil: { $lte: stale } }, options),
    ]);
    if (queued || abandoned) {
      recordSecurityEvent('feedback_queue_backlog', 'feedback_health');
      return Response.json({ status: 'backlog' }, { status: 503, headers });
    }
    recordSecurityEvent('feedback_queue_healthy', 'feedback_health');
    return Response.json({ status: 'ok' }, { headers });
  } catch {
    recordSecurityEvent('feedback_scheduler_failure', 'feedback_health');
    return Response.json({ status: 'unavailable' }, { status: 503, headers });
  }
}
