import { createHash } from 'node:crypto';
import { activeVenue, staffVenueAccess } from './staff-access.mjs';
import { newFeedbackJob, notificationId, processFeedbackNotification } from './feedback-notifications.mjs';
import { feedbackContactQaEnabled, feedbackFollowUpOutcome, consentedContact } from './feedback-contact-qa.mjs';

export class FeedbackInboxError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const refPattern = /^FB-[0-9A-F]{24}$/;
const run = (db, action) => db.client.withSession(session =>
  session.withTransaction(() => action(session), { readConcern: { level: 'snapshot' } }));

export async function feedbackGrant(db, identity, publicId, session) {
  const venue = await db.collection('venues').findOne({ publicId, active: activeVenue },
    { session, projection: { name: 1, timeZone: 1 } });
  const grant = venue && await staffVenueAccess(db, identity, venue._id, session);
  const member = grant && ['manager', 'super_admin'].includes(grant.role) && await db.collection('memberships').findOne({
    venueId: venue._id, staffId: grant.staffId, role: grant.role, active: true, pending: { $ne: true }, unclaimed: { $ne: true },
  }, { session, projection: { _id: 1 } });
  if (!member) {
    throw new FeedbackInboxError(403, 'You do not have access to this feedback inbox.');
  }
  return { venue, grant, member };
}

export async function assertFeedbackInboxAccess(db, identity, publicId) {
  return run(db, async session => (await feedbackGrant(db, identity, publicId, session)).venue.name);
}

export function feedbackReference(value) {
  if (!value) return '';
  const reference = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (!refPattern.test(reference)) throw new FeedbackInboxError(400, 'Enter a complete feedback reference.');
  return reference;
}

export async function readFeedbackInbox(db, identity, publicId, reference = '', { view = '', cursor = '', previewSend = false, state = '', closureEnabled = false, env = process.env } = {}) {
  const ref = feedbackReference(reference);
  if ((state && !['new', 'assigned', 'resolved'].includes(state)) || (state && (ref || view)) || (view && view !== 'attention') || (ref && view) || (cursor && view !== 'attention'))
    throw new FeedbackInboxError(400, 'Choose a feedback view or search by reference.');
  let boundary = {};
  if (cursor) {
    const [stamp, tail, extra] = cursor.split('|');
    const at = new Date(stamp);
    if (extra !== undefined || !refPattern.test(tail ?? '') || !Number.isFinite(at.getTime()) || at.toISOString() !== stamp)
      throw new FeedbackInboxError(400, 'Refresh the notification list to start again.');
    boundary = { $or: [{ receivedAt: { $lt: at } }, { receivedAt: at, reference: { $lt: tail } }] };
  }
  const attention = view === 'attention';
  const contactQa = Boolean(ref && feedbackContactQaEnabled(publicId, env));
  return run(db, async session => {
    const { venue, grant } = await feedbackGrant(db, identity, publicId, session);
    const cases = await db.collection('feedbackCases').find({ venueId: venue._id, ...(ref && { reference: ref }),
      ...(state && { state }), ...(attention && { state: { $nin: ['resolved', 'closing'] }, emailState: { $in: ['failed', 'needs_review'] } }), ...boundary },
      {
        session,
        projection: { _id: 0, reference: 1, category: 1, state: 1, receivedAt: 1, emailState: 1,
          assigneeId: 1,
          // Only fetch the address for an authorised exact-reference QA detail. Never return it here.
          ...(contactQa && { 'sensitive.contactConsent': 1, 'sensitive.contactEmail': 1, 'sensitive.latestFollowUp': 1 }),
          ...(ref && { 'sensitive.message': 1, 'sensitive.tableLabel': 1, 'sensitive.orderReference': 1, summary: 1, caseVersion: 1, resolvedAt: 1, resolvedBy: 1 }) },
      })
      .sort({ receivedAt: -1, reference: -1 }).limit(51).toArray();
    const ids = cases.flatMap(row => [row.assigneeId, row.resolvedBy].filter(x => x?._bsontype === 'ObjectId'));
    const managers = ref ? await db.collection('memberships').find(
      { venueId: venue._id, role: { $in: ['manager', 'super_admin'] }, active: true,
        pending: { $ne: true }, unclaimed: { $ne: true } },
      { session, projection: { staffId: 1, role: 1, version: 1 } }).limit(100).toArray() : [];
    const historic = ids.length ? await db.collection('memberships').find({ venueId: venue._id, staffId: { $in: ids } },
      { session, projection: { staffId: 1 } }).toArray() : [];
    const known = [...historic, ...managers].map(row => row.staffId).filter(x => x?._bsontype === 'ObjectId');
    const identities = known.length ? await db.collection('staffIdentities').find({ _id: { $in: known } },
      { session, projection: { displayName: 1 } }).toArray() : [];
    const names = new Map(identities.map(row => [String(row._id),
      typeof row.displayName === 'string' ? row.displayName.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 100) : '']));
    const label = id => names.get(String(id)) || 'Venue staff member';
    const hasMore = cases.length > 50;
    const last = cases[49];
    return { venueName: venue.name, ...(venue.timeZone && { timeZone: venue.timeZone }), hasMore,
      ...(previewSend && grant.role === 'super_admin' && { previewSend: true }),
      ...(ref && cases.length && { closureEnabled, assignees: managers.filter(row => names.has(String(row.staffId))).map(row => ({
        id: row._id.toHexString(), version: row.version ?? 0,
        name: label(row.staffId), role: row.role === 'super_admin' ? 'Super Admin' : 'Manager',
      })).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)) }),
      ...(attention && { nextCursor: hasMore ? `${last.receivedAt.toISOString()}|${last.reference}` : null }),
      cases: cases.slice(0, 50).map(row => {
        const assigned = ref && row.assigneeId && managers.find(member => member.staffId?.equals(row.assigneeId));
        return {
          reference: row.reference, category: row.category, state: row.state,
          receivedAt: row.receivedAt.toISOString(), emailState: row.emailState ?? 'not_queued',
          ...(row.assigneeId && { assignee: label(row.assigneeId) }),
          ...(ref && { caseVersion: row.caseVersion ?? 0,
            ...(assigned && { assigneeId: assigned._id.toHexString(), assigneeVersion: assigned.version ?? 0 }),
            ...(row.state === 'resolved' ? { message: row.summary ?? '',
              ...(row.resolvedAt instanceof Date && { resolvedAt: row.resolvedAt.toISOString() }),
              ...(row.resolvedBy && { resolvedBy: label(row.resolvedBy) }) }
              : row.state === 'closing' ? {} : {
                message: row.sensitive?.message ?? '', tableLabel: row.sensitive?.tableLabel ?? '',
                orderReference: row.sensitive?.orderReference ?? '',
                ...(contactQa && ['new', 'assigned'].includes(row.state) && consentedContact(row) && {
                  contactAvailable: true,
                  ...(feedbackFollowUpOutcome(row.sensitive.latestFollowUp?.outcome) && row.sensitive.latestFollowUp.at instanceof Date && {
                    latestFollowUp: { outcome: row.sensitive.latestFollowUp.outcome, at: row.sensitive.latestFollowUp.at.toISOString() },
                  }),
                }),
              }) }),
        };
      }) };
  });
}

export async function sendPreviewFeedbackNotification(db, identity, publicId, reference, delivery, now = new Date()) {
  const ref = feedbackReference(reference);
  if (!ref) throw new FeedbackInboxError(400, 'Enter a complete feedback reference.');
  if (!delivery.allowedRecipient) throw new FeedbackInboxError(503, 'Preview test recipient is not configured.');
  const processed = await processFeedbackNotification(db, delivery, now, async session => {
    const { venue, grant } = await feedbackGrant(db, identity, publicId, session);
    if (grant.role !== 'super_admin') throw new FeedbackInboxError(403, 'Only a Super Admin can send a test email.');
    const record = await db.collection('feedbackCases').findOne({ venueId: venue._id, reference: ref },
      { session, projection: { emailState: 1, state: 1 } });
    if (!record) throw new FeedbackInboxError(404, 'Feedback case not found.');
    if (['resolved', 'closing'].includes(record.state) || record.emailState !== 'queued') {
      throw new FeedbackInboxError(409, 'This notification is no longer queued. Refresh the inbox.');
    }
    // Serialize the claim with venue deactivation, membership changes and recipient edits.
    const member = await db.collection('memberships').updateOne({
      venueId: venue._id, staffId: grant.staffId, role: 'super_admin', active: true,
    }, { $inc: { administrationSequence: 1 } }, { session });
    if (!member.matchedCount) throw new FeedbackInboxError(403, 'Your venue access changed.');
    const locked = await db.collection('venues').updateOne({
      _id: venue._id, active: activeVenue, feedbackRecipient: delivery.allowedRecipient,
    }, { $inc: { feedbackManualSendSequence: 1 } }, { session });
    if (!locked.matchedCount) throw new FeedbackInboxError(409, 'Set the venue feedback email to the approved Preview test inbox.');
    return { _id: notificationId(record._id), venueId: venue._id, resourceId: record._id };
  });
  if (!processed) throw new FeedbackInboxError(409, 'This notification is already being processed or is no longer queued.');
  return { processed: true };
}

export async function retryFeedbackNotification(db, identity, publicId, reference, key, now = new Date()) {
  const ref = feedbackReference(reference);
  if (!ref || typeof key !== 'string' || !uuid.test(key)) {
    throw new FeedbackInboxError(400, 'A case reference and new retry key are required.');
  }
  for (let attempt = 0; ; attempt++) {
    try {
      return await run(db, async session => {
        const { venue, grant } = await feedbackGrant(db, identity, publicId, session);
        const caseFilter = { venueId: venue._id, reference: ref };
        const record = await db.collection('feedbackCases').findOne(caseFilter, { session,
          projection: { state: 1, emailState: 1 } });
        if (!record) throw new FeedbackInboxError(404, 'Feedback case not found.');
        const operations = db.collection('operationKeys');
        const id = `feedback-retry:${createHash('sha256')
          .update(JSON.stringify([venue._id.toHexString(), key.toLowerCase()])).digest('hex')}`;
        const saved = await operations.findOne({ _id: id }, { session, projection: { resourceId: 1 } });
        if (saved) {
          if (!saved.resourceId.equals(record._id)) throw new FeedbackInboxError(409, 'This retry key was used for another case.');
          return { accepted: true };
        }
        if (['resolved', 'closing'].includes(record.state) || record.emailState === 'needs_review')
          throw new FeedbackInboxError(409, 'This notification can’t be retried automatically.');
        const member = await db.collection('memberships').updateOne({
          venueId: venue._id, staffId: grant.staffId, role: grant.role, active: true,
        }, { $inc: { administrationSequence: 1 } }, { session });
        if (!member.matchedCount) throw new FeedbackInboxError(403, 'Your venue access changed.');
        const jobs = db.collection('jobs');
        const job = await jobs.findOne({ _id: notificationId(record._id), venueId: venue._id }, { session, projection: { state: 1 } });
        if (!job && (record.emailState ?? 'not_queued') !== 'not_queued')
          throw new FeedbackInboxError(409, 'The previous notification must be checked before retrying.');
        // A snapshot read alone cannot serialize a retry with deactivation.
        // Write the same venue document before changing the job, case or retry key.
        const locked = await db.collection('venues').updateOne(
          { _id: venue._id, active: activeVenue },
          { $inc: { feedbackRetrySequence: 1 } },
          { session },
        );
        if (!locked.matchedCount) throw new FeedbackInboxError(403, 'You do not have access to this feedback inbox.');
        if (!job) {
          await jobs.insertOne(newFeedbackJob(venue._id, record._id, now), { session });
        } else if (job.state === 'failed') {
          await jobs.updateOne({ _id: job._id, state: 'failed' }, { $set: { state: 'queued', dueAt: now } }, { session });
        }
        if (!job || job.state === 'failed') {
          await db.collection('feedbackCases').updateOne({ _id: record._id, venueId: venue._id },
            { $set: { emailState: 'queued' } }, { session });
        }
        await operations.insertOne({ _id: id, venueId: venue._id, scope: venue._id.toHexString(), operation: 'feedback-retry', key: id,
          resourceId: record._id, actorId: grant.staffId, roleAtAction: grant.role, at: now }, { session });
        return { accepted: true };
      });
    } catch (err) {
      if (err?.code !== 11000 || attempt >= 3) throw err;
    }
  }
}
