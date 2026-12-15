import { randomUUID } from 'node:crypto';

export const notificationKind = 'feedback-email';
const leaseMs = 60_000;
const safeRetryMs = 23 * 60 * 60 * 1000;
const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const notificationId = caseId => `feedback-email:${caseId.toHexString()}`;

export function newFeedbackJob(venueId, caseId, now) {
  return { _id: notificationId(caseId), kind: notificationKind, businessKey: caseId.toHexString(),
    venueId, resourceId: caseId, state: 'queued', dueAt: now, attempts: 0 };
}

export function notificationConfig(env = process.env) {
  if (env.FEEDBACK_EMAIL_ENABLED !== 'true') return null;
  const { RESEND_API_KEY: apiKey, FEEDBACK_EMAIL_FROM: from, STAFF_APP_URL: app } = env;
  if (!apiKey || !from || !email.test(from) || !app) throw new Error('Missing feedback notification configuration.');
  const origin = new URL(app);
  if (origin.protocol !== 'https:' || origin.username || origin.password)
    throw new Error('Feedback email links require an HTTPS app origin.');
  return { apiKey, from, origin: origin.origin };
}

export function previewFeedbackRecipient(env = process.env) {
  const recipient = env.FEEDBACK_PREVIEW_RECIPIENT?.trim();
  return env.VERCEL_ENV === 'preview' && env.FEEDBACK_PREVIEW_SEND_ENABLED === 'true' &&
    recipient && email.test(recipient) ? recipient : null;
}

export function resendFeedback(apiKey, fetcher = fetch) {
  return async function send(message, idempotencyKey) {
    try {
      const result = await fetcher('https://api.resend.com/emails', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify(message),
      });
      if (result.ok) {
        const body = await result.json();
        return typeof body.id === 'string' && body.id ? { ok: true } : { code: 'provider_unconfirmed', uncertain: true };
      }
      // A 409 could mean a previous send is still in progress; retry using the same payload and key.
      const uncertain = result.status >= 500 || [408, 409].includes(result.status);
      return { uncertain, code: result.status === 429 ? 'provider_rate_limited' : uncertain ? 'provider_unconfirmed' : 'provider_rejected' };
    } catch {
      return { uncertain: true, code: 'provider_unconfirmed' };
    }
  };
}

async function finish(db, job, lease, state, caseState, fields = {}, unset = {}) {
  return db.client.withSession(session => session.withTransaction(async () => {
    const updated = await db.collection('jobs').updateOne({ _id: job._id, lease, state: 'leased' }, {
      $set: { state, ...fields },
      $unset: { lease: '', leaseUntil: '', ...unset },
    }, { session });
    if (updated.modifiedCount)
      await db.collection('feedbackCases').updateOne({ _id: job.resourceId, venueId: job.venueId },
        { $set: { emailState: caseState } }, { session });
  }));
}

export async function processFeedbackNotification(db, config, now = new Date(), select = null) {
  const jobs = db.collection('jobs');
  const lease = randomUUID();
  const claim = (session, scope) => jobs.findOneAndUpdate({ ...scope, kind: notificationKind, $or: [
    { state: 'queued', dueAt: { $lte: now } },
    { state: 'leased', leaseUntil: { $lte: now } },
  ] }, { $set: { state: 'leased', lease, leaseUntil: new Date(now.getTime() + leaseMs) }, $inc: { attempts: 1 } },
  { session, sort: { dueAt: 1, _id: 1 }, returnDocument: 'before' });
  const job = select ? await db.client.withSession(session =>
    session.withTransaction(async () => claim(session, await select(session)),
      { readConcern: { level: 'snapshot' } })) : await claim(undefined, {});
  if (!job) return false;
  const [record, venue] = await Promise.all([
    db.collection('feedbackCases').findOne({ _id: job.resourceId, venueId: job.venueId },
      { projection: { reference: 1, state: 1 } }),
    db.collection('venues').findOne({ _id: job.venueId, active: { $ne: false } },
      { projection: { publicId: 1, feedbackRecipient: 1 } }),
  ]);
  if (!record || ['resolved', 'closing'].includes(record.state) || !venue?.publicId) {
    await finish(db, job, lease, 'needs_review', 'needs_review', { lastErrorCode: 'case_unavailable' },
      { payload: '', firstAttemptAt: '', dispatchKey: '' });
    return true;
  }
  const recipient = venue.feedbackRecipient;
  if (config.allowedRecipient && recipient !== config.allowedRecipient) {
    await finish(db, job, lease, 'needs_review', 'needs_review', { lastErrorCode: 'recipient_changed' },
      { payload: '', firstAttemptAt: '', dispatchKey: '' });
    return true;
  }
  const uncertain = Boolean(job.payload) && (job.uncertain === true || job.state === 'leased');
  if (job.payload && now.getTime() - job.firstAttemptAt.getTime() >= safeRetryMs) {
    // A timed-out or crashed send over a day ago cannot be replayed safely.
    await finish(db, job, lease, 'needs_review', 'needs_review', { lastErrorCode: 'dedupe_window_expired' },
      { payload: '', firstAttemptAt: '', dispatchKey: '' });
    return true;
  }
  if (job.payload && job.payload.to[0] !== recipient) {
    // Never replay an uncertain send to a destination that is no longer configured.
    await finish(db, job, lease, 'needs_review', 'needs_review', { lastErrorCode: 'recipient_changed' },
      { payload: '', firstAttemptAt: '', dispatchKey: '' });
    return true;
  }
  if (typeof recipient !== 'string' || !email.test(recipient)) {
    await finish(db, job, lease, 'failed', 'failed', { lastErrorCode: 'recipient_unconfigured' });
    return true;
  }
  const inbox = new URL(`/staff/venues/${encodeURIComponent(venue.publicId)}/management/feedback`, config.origin);
  inbox.searchParams.set('reference', record.reference);
  const payload = job.payload ?? {
    from: config.from, to: [recipient],
    subject: `New venue feedback: ${record.reference}`,
    text: `Feedback case ${record.reference} was received. Sign in to the venue inbox: ${inbox.href}`,
  };
  const dispatchKey = job.dispatchKey ?? `${notificationId(job.resourceId)}:${randomUUID()}`;
  // Persist the exact message and provider key before the external call; a crashed worker can safely replay them.
  const saved = await jobs.updateOne({ _id: job._id, lease, state: 'leased' },
    { $set: { payload, dispatchKey, firstAttemptAt: job.firstAttemptAt ?? now } });
  if (!saved.matchedCount) return true;
  let outcome;
  try { outcome = await config.send(payload, dispatchKey); }
  catch { outcome = { uncertain: true, code: 'provider_unconfirmed' }; }

  const clear = { payload: '', firstAttemptAt: '', dispatchKey: '', uncertain: '' };
  if (outcome?.ok === true) {
    await finish(db, job, lease, 'sent', 'sent', { sentAt: now }, { ...clear, lastErrorCode: '' });
  } else {
    const preserve = uncertain || outcome?.uncertain !== false;
    const code = ['provider_rejected', 'provider_rate_limited'].includes(outcome?.code) ? outcome.code : 'provider_unconfirmed';
    await finish(db, job, lease, 'failed', 'failed', { lastErrorCode: code, ...(preserve ? { uncertain: true } : {}) },
      preserve ? {} : clear);
  }
  return true;
}
