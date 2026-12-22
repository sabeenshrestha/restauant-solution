import { ObjectId } from 'mongodb';
import { FeedbackInboxError, feedbackGrant, feedbackReference } from './feedback-inbox.mjs';
import { activeVenue } from './staff-access.mjs';
import { feedbackContactQaEnabled, feedbackFollowUpOutcome, syntheticFeedbackContact } from './feedback-contact-qa.mjs';

const run = (db, action) => db.client.withSession(session =>
  session.withTransaction(() => action(session), { readConcern: { level: 'snapshot' } }));
const version = v => Number.isSafeInteger(v) && v >= 0 && v < Number.MAX_SAFE_INTEGER;
const memberId = /^[a-f0-9]{24}$/;
const changed = () => new FeedbackInboxError(409, 'This case or assignee changed. Refresh the case before trying again.');
const unavailable = () => new FeedbackInboxError(503, 'Privacy closure requires a separate, verified erasure ledger.');

function parseUpdate(body) {
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    const length = Object.keys(body).length;
    if (body.kind === 'assign' && length === 3 && (body.assigneeId === null && body.assigneeVersion === null ||
      typeof body.assigneeId === 'string' && memberId.test(body.assigneeId) && version(body.assigneeVersion)))
      return { kind: 'assign', id: body.assigneeId, revision: body.assigneeVersion };
    if (body.kind === 'follow_up' && length === 2 && feedbackFollowUpOutcome(body.outcome))
      return { kind: 'follow_up', outcome: body.outcome };
    if (body.kind === 'resume' && length === 1) return { kind: 'resume' };
    if (body.kind === 'close' && length === 3 && body.confirmed === true && typeof body.summary === 'string') {
      const summary = body.summary.trim();
      // These checks catch common identifiers, not all personal information.
      if (summary.length >= 15 && summary.length <= 1500 &&
          !/@|https?:|www\.|\b(?:table|order|case|receipt)\s*(?:reference|number|no\.?|id)?\s*[#: -]*\d|\b(?:FB|ORD|CHK)-[A-Za-z0-9]+|(?:\d[ .()+-]*){7,}|[\p{Cc}\p{Cf}]/iu.test(summary.replaceAll('\n', ' '))) {
        return { kind: 'close', summary };
      }
      throw new FeedbackInboxError(400, 'Write a reviewed summary of 15–1,500 characters without contact information, links or identifying references.');
    }
  }
  throw new FeedbackInboxError(400, 'Send a valid case assignment, follow-up outcome or confirmed anonymised summary.');
}

async function lockActor(db, venue, grant, member, session) {
  const current = await db.collection('memberships').updateOne({ _id: member._id, staffId: grant.staffId,
    venueId: venue._id, active: true, role: grant.role, pending: { $ne: true }, unclaimed: { $ne: true } },
  { $inc: { administrationSequence: 1 } }, { session });
  const locked = await db.collection('venues').updateOne({ _id: venue._id, active: activeVenue },
    { $inc: { feedbackWorkflowSequence: 1 } }, { session });
  if (!current.matchedCount || !locked.matchedCount) throw new FeedbackInboxError(403, 'Your feedback access changed.');
}

const contactUnavailable = () => new FeedbackInboxError(404, 'Guest contact is unavailable for this case.');

function consentedContact(row) {
  const email = row?.sensitive?.contactEmail;
  return row?.sensitive?.contactConsent === true && typeof email === 'string' &&
    email.length <= 254 && syntheticFeedbackContact.test(email) ? email : undefined;
}

export async function revealFeedbackContact(db, identity, venuePublicId, reference, expectedVersion, now = new Date(), env = process.env) {
  const ref = feedbackReference(reference);
  if (!ref || !version(expectedVersion)) throw new FeedbackInboxError(400, 'Send a case reference and current case revision.');
  if (!feedbackContactQaEnabled(venuePublicId, env)) throw contactUnavailable();
  return run(db, async session => {
    const { venue, grant, member } = await feedbackGrant(db, identity, venuePublicId, session);
    const venueId = venue._id;
    const cases = db.collection('feedbackCases');
    const row = await cases.findOne({ venueId, reference: ref, state: { $in: ['new', 'assigned'] } },
      { session, projection: { state: 1, caseVersion: 1, 'sensitive.contactEmail': 1, 'sensitive.contactConsent': 1 } });
    const email = consentedContact(row);
    if (!email) throw contactUnavailable();
    if ((row.caseVersion ?? 0) !== expectedVersion) throw changed();
    await lockActor(db, venue, grant, member, session);
    // Serialize with closure even when another actor starts the change concurrently.
    const scope = { _id: row._id, venueId, state: row.state, caseVersion: row.caseVersion ?? { $exists: false } };
    if (!(await cases.updateOne(scope, { $inc: { 'sensitive.contactRevealCount': 1 } }, { session })).matchedCount) throw changed();
    await db.collection('auditEvents').insertOne({ venueId, actorId: grant.staffId, roleAtAction: grant.role,
      resourceType: 'feedback', resourceId: row._id, action: 'feedback-contact-revealed', at: now,
      safeChange: { version: expectedVersion } }, { session });
    return { email };
  });
}

export async function updateFeedbackCase(db, identity, venuePublicId, reference, expectedVersion, input, recordErasure, now = new Date(), env = process.env) {
  const ref = feedbackReference(reference);
  if (!ref || !version(expectedVersion)) throw new FeedbackInboxError(400, 'Send a case reference and current case revision.');
  const body = parseUpdate(input);
  if ((body.kind === 'close' || body.kind === 'resume') && typeof recordErasure !== 'function') throw unavailable();
  if (body.kind === 'follow_up' && !feedbackContactQaEnabled(venuePublicId, env)) throw contactUnavailable();
  const reservation = await run(db, async session => {
    const { venue, grant, member } = await feedbackGrant(db, identity, venuePublicId, session);
    const venueId = venue._id;
    const cases = db.collection('feedbackCases');
    const row = await cases.findOne({ venueId, reference: ref }, {
      session, projection: { state: 1, caseVersion: 1, pendingClosure: 1, assigneeId: 1,
        ...(body.kind === 'follow_up' && { 'sensitive.contactConsent': 1, 'sensitive.contactEmail': 1 }) },
    });
    if (!row) throw new FeedbackInboxError(404, 'Feedback case not found.');
    if ((row.caseVersion ?? 0) !== expectedVersion || row.state === 'resolved') throw changed();
    const scope = { _id: row._id, venueId, state: row.state, caseVersion: row.caseVersion ?? { $exists: false } };
    await lockActor(db, venue, grant, member, session);
    if (body.kind === 'assign') {
      if (!['new', 'assigned'].includes(row.state)) throw changed();
      let target;
      if (body.id) {
        const members = db.collection('memberships');
        const roster = { _id: new ObjectId(body.id), venueId, active: true,
          role: { $in: ['manager', 'super_admin'] }, pending: { $ne: true }, unclaimed: { $ne: true } };
        target = await members.findOne(roster, { session, projection: { staffId: 1, version: 1 } });
        if (!target || (target.version ?? 0) !== body.revision || !await db.collection('staffIdentities').findOne(
          { _id: target.staffId }, { session, projection: { _id: 1 } })) throw changed();
        const locked = await members.updateOne({ ...roster, version: target.version ?? { $exists: false } },
          { $inc: { administrationSequence: 1 } }, { session });
        if (!locked.matchedCount) throw changed();
      }
      const state = target ? 'assigned' : 'new';
      if (row.state === state && (target ? row.assigneeId?.equals(target.staffId) : !row.assigneeId))
        return { state, caseVersion: expectedVersion };
      const next = expectedVersion + 1;
      const change = target ? { $set: { state, caseVersion: next, assigneeId: target.staffId } }
        : { $set: { state, caseVersion: next }, $unset: { assigneeId: '' } };
      if (!(await cases.updateOne(scope, change, { session })).matchedCount) throw changed();
      await db.collection('auditEvents').insertOne({ venueId, actorId: grant.staffId, roleAtAction: grant.role,
        resourceType: 'feedback', resourceId: row._id, action: 'feedback-case-assigned', at: now,
        safeChange: { previousVersion: expectedVersion, version: next, assigned: state === 'assigned' } }, { session });
      return { state, caseVersion: next };
    }

    if (body.kind === 'follow_up') {
      if (!['new', 'assigned'].includes(row.state) || !consentedContact(row)) throw contactUnavailable();
      const next = expectedVersion + 1;
      const latestFollowUp = { outcome: body.outcome, at: now };
      if (!(await cases.updateOne(scope, { $set: { caseVersion: next, 'sensitive.latestFollowUp': latestFollowUp } }, { session })).matchedCount)
        throw changed();
      await db.collection('auditEvents').insertOne({ venueId, actorId: grant.staffId, roleAtAction: grant.role,
        resourceType: 'feedback', resourceId: row._id, action: 'feedback-follow-up-recorded', at: now,
        safeChange: { previousVersion: expectedVersion, version: next, outcome: body.outcome } }, { session });
      return { state: row.state, caseVersion: next };
    }

    if (row.state === 'closing' && body.kind === 'resume' && row.pendingClosure?.at instanceof Date)
      return { pending: true, venueId, caseId: row._id, at: row.pendingClosure.at, caseVersion: expectedVersion };
    if (body.kind !== 'close' || !['new', 'assigned'].includes(row.state)) throw changed();
    if (row.state !== 'assigned' || !row.assigneeId) throw new FeedbackInboxError(409, 'Assign a responsible manager before closing the case.');
    const owner = await db.collection('memberships').updateOne({ venueId, staffId: row.assigneeId, active: true,
      role: { $in: ['manager', 'super_admin'] }, pending: { $ne: true }, unclaimed: { $ne: true } },
    { $inc: { administrationSequence: 1 } }, { session });
    if (!owner.matchedCount) throw new FeedbackInboxError(409, 'Reassign the case to an active manager before closing it.');
    const next = expectedVersion + 1;
    if (!(await cases.updateOne(scope, { $set: { state: 'closing', caseVersion: next,
      pendingClosure: { summary: body.summary, at: now, requestedBy: grant.staffId } } }, { session })).matchedCount) throw changed();
    return { pending: true, venueId, caseId: row._id, at: now, caseVersion: next };
  });
  if (!('pending' in reservation)) return reservation;

  // Never perform a remote erasure write inside the retryable Mongo transaction.
  // A failed write leaves an explicit recoverable closing state, not a false success.
  try {
    await recordErasure({ venueId: reservation.venueId, caseId: reservation.caseId, resolvedAt: reservation.at });
  } catch {
    throw new FeedbackInboxError(503, 'Closure is paused. The erasure ledger could not be confirmed. Refresh and resume once it is available.');
  }

  return run(db, async session => {
    const { venue, grant, member } = await feedbackGrant(db, identity, venuePublicId, session);
    const venueId = venue._id;
    if (!venueId.equals(reservation.venueId)) throw changed();
    const cases = db.collection('feedbackCases');
    const filter = { _id: reservation.caseId, venueId, reference: ref };
    const row = await cases.findOne(filter, { session, projection: { state: 1, caseVersion: 1, pendingClosure: 1 } });
    if (row?.state === 'resolved' && row.caseVersion === reservation.caseVersion + 1)
      return { state: 'resolved', caseVersion: row.caseVersion };
    if (row?.state !== 'closing' || row.caseVersion !== reservation.caseVersion || typeof row.pendingClosure?.summary !== 'string')
      throw changed();
    await lockActor(db, venue, grant, member, session);
    const next = row.caseVersion + 1;
    const saved = await cases.updateOne({ ...filter, state: 'closing', caseVersion: row.caseVersion }, {
      $set: { state: 'resolved', summary: row.pendingClosure.summary, caseVersion: next, resolvedAt: now, resolvedBy: grant.staffId },
      $unset: { sensitive: '', pendingClosure: '' },
    }, { session });
    if (!saved.matchedCount) throw changed();
    await db.collection('auditEvents').insertOne({ venueId, actorId: grant.staffId, roleAtAction: grant.role,
      resourceType: 'feedback', resourceId: row._id, action: 'feedback-case-closed', at: now,
      safeChange: { previousVersion: row.caseVersion, version: next } }, { session });
    return { state: 'resolved', caseVersion: next };
  });
}
