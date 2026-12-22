import { createHash, randomBytes } from 'node:crypto';
import { ObjectId } from 'mongodb';
import QRCode from 'qrcode';
import { newFeedbackJob } from './feedback-notifications.mjs';
import { staffVenueAccess } from './staff-access.mjs';
import { feedbackContactQaEnabled, syntheticFeedbackContact } from './feedback-contact-qa.mjs';

export class FeedbackError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const active = { $ne: false };
const digest = value => createHash('sha256').update(value, 'ascii').digest('hex');
const run = (db, work) => db.client.withSession(session =>
  session.withTransaction(() => work(session), { readConcern: { level: 'snapshot' } }));
// Live intake is intentionally unavailable until a separately reviewed privacy release.
const productionFeedback = env => env.VERCEL_ENV === 'production' ||
  (!env.VERCEL_ENV && env.NODE_ENV === 'production' && !/^http:\/\/127\.0\.0\.1:[1-9][0-9]{3,4}$/.test(env.STAFF_APP_URL ?? ''));
export const feedbackEnabled = (env = process.env) => env.FEEDBACK_QR_ENABLED === 'true' &&
  !productionFeedback(env) && (env.VERCEL_ENV === 'preview'
    ? Boolean(env.FEEDBACK_QA_VENUE?.trim())
    : !env.VERCEL_ENV || env.VERCEL_ENV === 'development');
const feedbackVenueAllowed = (publicId, env) => !productionFeedback(env) &&
  (env.VERCEL_ENV === 'preview' ? Boolean(publicId && env.FEEDBACK_QA_VENUE === publicId)
    : !env.VERCEL_ENV || env.VERCEL_ENV === 'development');
export const isFeedbackToken = token => typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);
const gone = () => new FeedbackError(404, 'Ask a staff member for the current feedback code.');

async function adminGrant(db, identity, publicId, session) {
  const venue = await db.collection('venues').findOne({ publicId, active },
    { session, projection: { name: 1, feedbackQrVersion: 1 } });
  const grant = venue && await staffVenueAccess(db, identity, venue._id, session);
  if (!grant || grant.role !== 'super_admin') {
    throw new FeedbackError(403, 'Super Admin access is required to manage the feedback QR.');
  }
  return { venue, grant };
}

export async function readFeedbackQr(db, identity, publicId) {
  return run(db, async session => {
    const { venue } = await adminGrant(db, identity, publicId, session);
    return { name: venue.name, version: venue.feedbackQrVersion ?? 0 };
  });
}

export async function issueFeedbackQr(db, identity, publicId, expected, origin) {
  if (!feedbackVenueAllowed(publicId, process.env)) throw new FeedbackError(404, 'Feedback QR isn’t enabled.');
  if (!Number.isSafeInteger(expected) || expected < 0 || expected === Number.MAX_SAFE_INTEGER) {
    throw new FeedbackError(400, 'Send a valid feedback QR version.');
  }
  const token = randomBytes(32).toString('base64url');
  const url = new URL(`/feedback/${token}`, origin).href;
  return run(db, async session => {
    const { venue, grant } = await adminGrant(db, identity, publicId, session);
    const current = venue.feedbackQrVersion ?? 0;
    if (current !== expected) throw new FeedbackError(409, 'The feedback QR changed. Reload this page before issuing a new code.');
    const member = await db.collection('memberships').updateOne({
      venueId: venue._id, staffId: grant.staffId, active: true, role: grant.role,
    }, { $inc: { administrationSequence: 1 } }, { session });
    if (!member.matchedCount) throw new FeedbackError(403, 'Your venue access changed.');
    const version = expected + 1;
    const image = await QRCode.toDataURL(url, { width: 384, margin: 4, errorCorrectionLevel: 'M' });
    const result = await db.collection('venues').updateOne({ _id: venue._id, active,
      feedbackQrVersion: venue.feedbackQrVersion ?? { $exists: false } },
    { $set: { feedbackQrVersion: version, feedbackTokenDigest: digest(token) } }, { session });
    if (!result.matchedCount) throw new FeedbackError(409, 'Reload this page before issuing a new feedback code.');
    await db.collection('auditEvents').insertOne({ venueId: venue._id, actorId: grant.staffId,
      roleAtAction: grant.role, resourceType: 'venue', resourceId: venue._id, action: 'feedback-qr-issued',
      at: new Date(), safeChange: { previousVersion: current, version } }, { session });
    return { url, image, version };
  });
}

const activeFeedbackQr = feedbackTokenDigest => ({ feedbackTokenDigest, active });
const findVenue = (db, tokenDigest, session) => db.collection('venues').findOne(
  activeFeedbackQr(tokenDigest), { session, projection: { name: 1, publicId: 1 } },
);

export async function resolveFeedbackQr(db, token, env = process.env) {
  if (!isFeedbackToken(token) || productionFeedback(env)) return null;
  const venue = await findVenue(db, digest(token));
  return venue?.name && feedbackVenueAllowed(venue.publicId, env) ? { venueName: venue.name, ...(feedbackContactQaEnabled(venue.publicId, env) && { contactQa: true }) } : null;
}

export function validateFeedback(input, contactQa = false) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new FeedbackError(400, 'Invalid feedback.');
  const { category } = input;
  if (!['food_complaint', 'service_complaint', 'suggestion', 'compliment'].includes(category)) {
    throw new FeedbackError(400, 'Choose a feedback category.');
  }
  const field = (value, length, label) => {
    if (value === undefined) return '';
    if (typeof value !== 'string' || value.length > length) {
      throw new FeedbackError(400, `${label} is too long or invalid.`);
    }
    return value.trim();
  };
  const message = field(input.message, 2000, 'Feedback');
  if (!message) throw new FeedbackError(400, 'Enter your feedback.');
  const contactEmail = field(input.contactEmail, 254, 'Email');
  if (contactEmail || input.contactConsent !== undefined) {
    if (!contactQa) throw new FeedbackError(400, 'Guest contact is not enabled for this form.');
    if (!contactEmail || input.contactConsent !== true)
      throw new FeedbackError(400, 'Enter a test email and explicitly agree to follow-up, or leave both blank.');
    if (!syntheticFeedbackContact.test(contactEmail))
      throw new FeedbackError(400, 'Use a synthetic email at example.test or example.invalid.');
  }
  const tableLabel = field(input.tableLabel, 80, 'Table');
  const orderReference = field(input.orderReference, 80, 'Order reference');
  return { category, sensitive: { message, ...(contactEmail ? { contactEmail, contactConsent: true } : {}),
    ...(tableLabel ? { tableLabel } : {}), ...(orderReference ? { orderReference } : {}) } };
}

export async function submitFeedback(db, token, key, input, now = new Date(), env = process.env) {
  if (!isFeedbackToken(token) || productionFeedback(env)) throw gone();
  if (typeof key !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(key)) {
    throw new FeedbackError(400, 'A new feedback submission key is required.');
  }
  // Validate the ordinary fields before opening a transaction; contact must also match the QR venue.
  validateFeedback(input, true);
  const tokenDigest = digest(token);
  for (let attempt = 0; ; attempt++) {
    try {
      return await run(db, async session => {
        const venue = await findVenue(db, tokenDigest, session);
        if (!venue?.name || !feedbackVenueAllowed(venue.publicId, env)) throw gone();
        const payload = validateFeedback(input, feedbackContactQaEnabled(venue.publicId, env));
        const venueId = venue._id;
        const submission = digest(`${venueId.toHexString()}:${key.toLowerCase()}`);
        const id = new ObjectId(submission.slice(0, 24));
        const cases = db.collection('feedbackCases');
        const previous = await cases.findOne({ _id: id, venueId, submission }, { session,
          projection: { category: 1, sensitive: 1, reference: 1 } });
        if (previous) {
          if (previous.sensitive && (previous.category !== payload.category ||
            ['message', 'contactEmail', 'contactConsent', 'tableLabel', 'orderReference'].some(field =>
              previous.sensitive[field] !== payload.sensitive[field]))) {
            throw new FeedbackError(409, 'This submission has already been used for different feedback.');
          }
          return { received: true, reference: previous.reference };
        }
        // A venue-wide intake cap bounds writes without collecting guest IP addresses.
        const minute = Math.floor(now.getTime() / 60000);
        const windowId = `${venueId.toHexString()}:${minute}`;
        const counters = db.collection('feedbackIntakeWindows');
        const current = await counters.findOne({ _id: windowId }, { session });
        if ((current?.count ?? 0) >= 60) throw new FeedbackError(429, 'Please wait a minute and try again.');
        // The transaction must write the same venue document changed by QR
        // replacement and deactivation, not just read its earlier snapshot.
        const admitted = await db.collection('venues').updateOne(
          { _id: venueId, ...activeFeedbackQr(tokenDigest) }, { $inc: { feedbackIntakeSequence: 1 } }, { session });
        if (!admitted.matchedCount) throw gone();
        await counters.updateOne({ _id: windowId },
          { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((minute + 2) * 60000) } },
          { session, upsert: true });
        const reference = `FB-${submission.slice(0, 24).toUpperCase()}`;
        await cases.insertOne({ _id: id, venueId, submission, reference,
          ...payload, state: 'new', receivedAt: now, emailState: 'queued' }, { session });
        await db.collection('jobs').insertOne(newFeedbackJob(venueId, id, now), { session });
        return { received: true, reference };
      });
    } catch (error) {
      // Concurrent first intake in a minute can collide on the counter insert.
      if (error?.code !== 11000 || attempt >= 3) throw error;
    }
  }
}
