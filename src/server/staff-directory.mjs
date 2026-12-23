import { createHash, randomUUID } from 'node:crypto';
import { listPage } from './list-page.mjs';
import { ObjectId } from 'mongodb';
import { directoryAuditTitles } from './venue-audit.mjs';
import { activeVenue } from './staff-access.mjs';
import { invitationEmailPayload, invitationEmailPlan } from './staff-invitation-email.mjs';

export class DirectoryError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
    this.returningMembers = undefined;
    this.review = undefined;
  }
}
const fail = (status, message) => {
  throw new DirectoryError(status, message);
};

export function assignableRoles(actorRole) {
  if (actorRole === 'super_admin') return ['cook', 'runner', 'manager'];
  return actorRole === 'manager' ? ['cook', 'runner'] : [];
}

function checkRole(actor, role) {
  if (!assignableRoles(actor.role).includes(role))
    fail(403, 'This role is outside your venue permissions.');
}

function validate(body, allowed) {
  if (
    !body ||
    typeof body !== 'object' ||
    Array.isArray(body) ||
    Object.keys(body).some((key) => !allowed.includes(key))
  )
    fail(400, 'Invalid membership details.');
}

function formerStaffIds(row) {
  return row.replacementForStaffIds ?? (row.replacementForStaffId ? [row.replacementForStaffId] : []);
}

function invitationAddress(row) {
  return { venueId: row.venueId, inviteIssuer: row.inviteIssuer, inviteEmail: row.inviteEmail };
}

// Claims made before supersession was recorded still have an acceptance audit event.
async function historicalReplacementId(db, row, session) {
  const events = db.collection('auditEvents');
  const cancellation = await events.findOne({
    venueId: row.venueId, resourceId: row._id, action: 'membership-updated',
    'safeChange.after.unclaimed': true, 'safeChange.after.pending': false,
  }, { session, sort: { at: 1 }, projection: { at: 1 } });
  if (!cancellation) return null;
  const claimed = await db.collection('memberships').distinct('_id', {
    ...invitationAddress(row), replacement: true, pending: false, unclaimed: false,
  }, { session });
  const acceptance = await events.findOne({
    venueId: row.venueId, resourceId: { $in: claimed }, action: 'invitation-accepted',
    at: { $gte: cancellation.at },
  }, { session, sort: { at: 1, _id: 1 }, projection: { resourceId: 1 } });
  return acceptance?.resourceId ?? null;
}

async function closeHistoricalInvitation(db, row, session) {
  if (!row?.unclaimed) return false;
  const supersededBy = row.supersededBy ?? await historicalReplacementId(db, row, session);
  if (!supersededBy) return false;
  const result = await db.collection('memberships').updateOne({
    _id: row._id, unclaimed: true, version: row.version ?? { $exists: false },
    $or: [{ pending: true }, { supersededBy: null }],
  }, { $set: { pending: false, supersededBy }, $inc: { version: 1 } }, { session });
  return result.modifiedCount === 1;
}

export async function backfillSupersededInvitations(db, scope = {}) {
  const candidates = db.collection('memberships').find({
    ...scope, unclaimed: true, $or: [{ pending: true }, { supersededBy: null }],
  }, { projection: { _id: 1 } });
  for await (const { _id } of candidates) {
    await db.client.withSession(session => session.withTransaction(async () => {
      const row = await db.collection('memberships').findOne({ _id, ...scope }, { session });
      if (row && (row.pending || !row.supersededBy)) await closeHistoricalInvitation(db, row, session);
    }));
  }
}

function membershipTarget(publicId) {
  return /^[a-f0-9]{24}$/.test(publicId)
    ? { staffId: new ObjectId(publicId), publicId: { $exists: false } } : { publicId };
}

// Updating the former memberships serializes this decision with concurrent reactivation.
async function lockInactiveFormerStaff(members, venueId, ids, session) {
  const result = await members.updateMany({
    venueId, staffId: { $in: ids }, active: false, pending: { $ne: true }, unclaimed: { $ne: true },
  }, { $inc: { administrationSequence: 1 } }, { session });
  if (result.matchedCount !== ids.length) fail(409, 'The former employee must be inactive before the replacement invitation can be opened.');
}

function directoryName(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 80 || /[\p{Cc}\p{Cf}]/u.test(value))
    fail(400, 'Enter a venue staff name of 1 to 80 characters.');
  return value.trim().replace(/\s+/gu, ' ');
}

function entry(row) {
  return {
    staffId: row.publicId ?? row.staffId.toHexString(),
    venueStaffRef: row._id.toHexString(),
    role: row.role,
    active: row.active,
    ...(row.supersededBy ? { superseded: true } : {}),
    ...(!row.supersededBy && row.replacement && (row.pending || row.unclaimed) && !formerStaffIds(row).length ? { needsReconciliation: true } : {}),
    ...(!row.active && !row.pending && !row.unclaimed ? { formerEmployee: true } : {}),
    ...(row.pending && row.replacement ? { pendingReplacement: true } : {}),
    ...(row.pending && row.returningStaffId ? { reviewEmail: row.inviteEmail } : {}),
    status: row.pending ? 'Invited' : row.active ? 'Active' : 'Inactive',
    ...(row.nameVersion && { nameVersion: row.nameVersion }),
    ...(row.inviteEmail && (row.pending || row.unclaimed) && { invitationAddress: row.inviteEmail }),
    name: row.directoryName || row.label?.trim() || row.inviteEmail || `Venue staff ref ${row._id.toHexString()}`,
    version: row.version ?? 0,
  };
}

// Apply presentation labels after loading all members of the selected venue.
export function directoryDisplayMembers(members) {
  const counts = new Map();
  const normalise = (name) => name.trim().replace(/\s+/gu, ' ').normalize('NFC').toLowerCase();
  for (const { name } of members) {
    const key = normalise(name);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return members.map((member) => ({
    ...member,
    displayLabel: counts.get(normalise(member.name)) > 1
      ? `${member.name} · Venue staff ref ${member.venueStaffRef}`
      : member.name,
  }));
}

// A transaction must touch the venue itself to serialize staff writes with deactivation.
async function lockActiveVenue(db, venueId, session) {
  const { matchedCount } = await db.collection('venues').updateOne(
    { _id: venueId, active: activeVenue },
    { $inc: { staffAdministrationSequence: 1 } },
    { session },
  );
  return matchedCount === 1;
}

async function authority(db, identity, publicId, session) {
  const options = { session };
  const venue = await db
    .collection('venues')
    .findOne({ publicId, active: activeVenue }, { ...options, projection: { _id: 1 } });
  const staff = await db.collection('staffIdentities').findOne(
    {
      identityIssuer: identity.issuer,
      identitySubject: identity.subject,
    },
    { ...options, projection: { _id: 1 } },
  );
  if (!venue || !staff) fail(403, 'Venue administration access required.');
  const query = {
    venueId: venue._id,
    staffId: staff._id,
    active: true,
    role: { $in: ['manager', 'super_admin'] },
  };
  // Serialize administrative writes against concurrent revocation of the actor.
  const members = db.collection('memberships');
  const actor = session
    ? await members.findOneAndUpdate(
        query,
        { $inc: { administrationSequence: 1 } },
        options,
      )
    : await members.findOne(query, options);
  if (!actor || (session && !(await lockActiveVenue(db, venue._id, session))))
    fail(403, 'Venue administration access required.');
  return actor;
}

function directoryRows(db, match, session, page) {
  const direction = page?.direction ?? 1;
  return db.collection('memberships').aggregate([
    { $match: match },
    { $lookup: {
      from: 'staffIdentities', localField: 'staffId', foreignField: '_id', as: 'staff',
      pipeline: [{ $project: { displayName: 1 } }],
    } },
    { $set: { label: { $ifNull: ['$directoryName', { $arrayElemAt: ['$staff.displayName', 0] }] } } },
    { $sort: { label: direction, inviteEmail: direction, _id: direction } },
    ...(page ? [{ $skip: page.offset }, { $limit: page.limit + 1 }] : []),
  ], { session });
}

const ticketTitles = new Map([
  ['acknowledge', 'Ticket Acknowledged'], ['start', 'Ticket Preparation Started'],
  ['ready', 'Ticket Marked Ready'], ['serve', 'Ticket Served'],
]);

// Bound each source to three entries per actor before combining the timelines.
async function recentActions(db, venueId, actorIds) {
  const history = new Map();
  if (!actorIds.length) return history;
  async function collect(collection, field, date, titles) {
    const groups = await db.collection(collection).aggregate([
      { $match: { venueId, actorId: { $in: actorIds }, [field]: { $in: [...titles.keys()] }, [date]: { $type: 'date' } } },
      { $group: { _id: '$actorId', items: { $topN: {
        n: 3, sortBy: { [date]: -1, _id: -1 }, output: { kind: `$${field}`, at: `$${date}`,
          ticketNumber: '$ticketNumber', ticketId: '$ticketId' },
      } } } },
    ]).toArray();
    // Older events can predate ticket numbering. Resolve only this venue's tickets.
    const legacy = collection === 'serviceActions' ? groups.flatMap(group =>
      group.items.filter(item => !item.ticketNumber && item.ticketId instanceof ObjectId).map(item => item.ticketId)) : [];
    const tickets = legacy.length ? await db.collection('tickets').find({ venueId, _id: { $in: legacy } },
      { projection: { ticketNumber: 1 } }).toArray() : [];
    const numbers = new Map(tickets.map(ticket => [ticket._id.toHexString(), ticket.ticketNumber ??
      createHash('sha256').update(ticket._id.toHexString()).digest('hex').slice(0, 10).toUpperCase()]));
    for (const group of groups) {
      const id = group._id.toHexString();
      const items = history.get(id) ?? [];
      for (const { kind, at, ticketNumber, ticketId } of group.items) {
        const number = Number.isSafeInteger(ticketNumber) && ticketNumber > 0 ? ticketNumber
          : ticketId instanceof ObjectId && numbers.get(ticketId.toHexString());
        const title = number && collection === 'serviceActions'
          ? titles.get(kind).replace('Ticket ', `Ticket #${number} `) : titles.get(kind);
        items.push({ title, at: at.toISOString(),
          icon: kind === 'start' ? 'flame' : ['ready', 'serve'].includes(kind) ? 'check' : 'clock' });
      }
      history.set(id, items.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 3));
    }
  }
  await Promise.all([collect('serviceActions', 'kind', 'receivedAt', ticketTitles),
    collect('auditEvents', 'action', 'at', directoryAuditTitles())]);
  return history;
}

/** @param {URLSearchParams} [params] */
export async function listDirectory(db, identity, venue, params = undefined) {
  const page = params?.size ? listPage(params, { sort: 'name', fields: {
    role: ['manager', 'super_admin', 'cook', 'runner'], status: ['active', 'invited', 'inactive'],
  }, invalid: () => new DirectoryError(400, 'Choose a valid directory filter, sort or page.') }) : null;
  const actor = await authority(db, identity, venue);
  await backfillSupersededInvitations(db, { venueId: actor.venueId, pending: true });
  const { role, status } = page?.filters ?? {};
  const match = { venueId: actor.venueId, ...(role && { role }),
    ...(status === 'invited' ? { pending: true } : status && { pending: { $ne: true }, active: status === 'active' }) };
  const rows = await directoryRows(db, match, undefined, page).toArray();
  const history = await recentActions(db, actor.venueId, rows.filter(row => !row.unclaimed).map(row => row.staffId));
  const entries = rows.map(row => {
    const actions = !row.unclaimed && history.get(row.staffId.toHexString());
    return { ...entry(row), ...(actions && { recentActions: actions }),
      ...(row.staffId.equals(actor.staffId) && { ownMembership: true }) };
  });
  if (!page) return entries;
  // Names can collide across pages, so always include the venue staff reference.
  return { rows: entries.slice(0, page.limit).map(member => ({ ...member,
    displayLabel: `${member.name} · Venue staff ref ${member.venueStaffRef}` })),
    nextOffset: entries.length > page.limit ? page.offset + page.limit : null };
}

async function audit(db, session, actor, row, action, change) {
  await db
    .collection('auditEvents')
    .insertOne(
      {
        venueId: row.venueId,
        actorId: actor.staffId,
        roleAtAction: actor.role,
        resourceType: 'membership',
        resourceId: row._id,
        action,
        safeChange: change,
        at: new Date(),
      },
      { session },
    );
}

const replacementPending = 'A replacement invitation is already pending. Cancel it before reactivating a former employee.';

function validateReview(review) {
  if (!review || typeof review.id !== 'string' || !review.id ||
      !Number.isSafeInteger(review.version) || review.version < 0) fail(400, 'Invalid invitation reference or version.');
}

async function reviewedInvitation(db, actor, issuer, review, session) {
  validateReview(review);
  const row = await db.collection('memberships').findOne({
    venueId: actor.venueId, inviteIssuer: issuer, publicId: review.id, version: review.version,
    pending: true, replacement: { $ne: true },
  }, { session });
  if (!row) fail(409, 'This invitation changed or was cancelled. Refresh the directory.');
  checkRole(actor, row.role);
  return row;
}

function previousMembers(db, address, pending, session) {
  const matches = [address];
  if (pending?.returningStaffId) matches.push({ staffId: pending.returningStaffId });
  return directoryRows(db, {
    venueId: address.venueId, active: false, pending: { $ne: true },
    unclaimed: { $ne: true }, $or: matches,
  }, session).toArray();
}

export async function reviewInvitation(db, identity, venue, review) {
  const actor = await authority(db, identity, venue);
  const row = await reviewedInvitation(db, actor, identity.issuer, review);
  const previous = await previousMembers(db, {
    venueId: actor.venueId, inviteIssuer: row.inviteIssuer, inviteEmail: row.inviteEmail,
  }, row);
  if (!previous.length) fail(409, 'The available choices changed. Refresh the directory.');
  return { review, email: row.inviteEmail, role: row.role,
    returningMembers: previous.filter(member => assignableRoles(actor.role).includes(member.role)).map(entry) };
}

/** @param {import('./staff-invitation-email.mjs').StaffInviteMail | null} [emailConfig] */
export async function inviteMember(db, identity, venue, body, key, emailConfig = null) {
  validate(body, ['email', 'role', 'replacement', 'review', 'directoryName']);
  const name = body.directoryName === undefined ? undefined : directoryName(body.directoryName);
  if (body.review !== undefined) validateReview(body.review);
  if (body.replacement !== undefined && body.replacement !== true) fail(400, 'Invalid replacement choice.');
  const email =
    typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    fail(400, 'Enter a valid email address.');
  if (!key || key.length > 256) fail(400, 'An idempotency key is required.');
  const result = await db.client.withSession((session) =>
    session.withTransaction(async () => {
      const actor = await authority(db, identity, venue, session);
      checkRole(actor, body.role);
      const operation = 'inviteStaff';
      const scope = [actor.venueId, actor.staffId, operation, key];
      const hash = (data) =>
        createHash('sha256').update(JSON.stringify(data)).digest('hex');
      const _id = hash(scope),
        requestDigest = hash([email, body.role, ...(name ? [{ name }] : []), ...(body.replacement ? ['replacement'] : []), ...(body.review ? [body.review.id, body.review.version] : [])]);
      const keys = db.collection('operationKeys');
      const saved = await keys.findOne({ _id }, { session });
      if (saved) {
        if (saved.requestDigest !== requestDigest)
          fail(409, 'This invitation key has already been used.');
        return saved.outcome;
      }
      const members = db.collection('memberships');
      const address = {
        venueId: actor.venueId,
        inviteIssuer: identity.issuer,
        inviteEmail: email,
      };
      let pending = await members.findOne({ ...address, pending: true }, { session });
      if (await closeHistoricalInvitation(db, pending, session)) pending = null;
      if (pending?.replacement) fail(409, replacementPending);
      if (body.review) {
        const reviewed = await reviewedInvitation(db, actor, identity.issuer, body.review, session);
        if (!pending?._id.equals(reviewed._id)) fail(409, 'Invitation details changed. Refresh the directory.');
      }
      const previous = await previousMembers(db, address, pending, session);
      if (previous.length && !body.replacement) {
        const error = new DirectoryError(409, 'This address belongs to a previous venue membership. Choose how to proceed.');
        error.returningMembers = previous.filter(row => assignableRoles(actor.role).includes(row.role)).map(entry);
        if (pending) {
          checkRole(actor, pending.role);
          error.review = { id: pending.publicId, version: pending.version };
        }
        // Commit any historical repair before the caller receives the decision prompt.
        return error;
      }
      if (pending && body.replacement && !body.review) fail(409, 'Refresh and review the pending invitation first.');
      if (pending && !(body.replacement && !pending.replacement && previous.length))
        fail(409, 'This email already has a pending invitation.');
      if (pending) checkRole(actor, pending.role);
      if (pending && name) fail(409, 'Rename the existing invitation separately.');
      if (body.replacement) {
        if (!previous.length) fail(409, 'The former membership changed. Refresh the directory.');
        // A concurrent reactivation must be ordered against the replacement decision.
        await members.updateMany({ _id: { $in: previous.map(row => row._id) } },
          { $inc: { administrationSequence: 1 } }, { session });
      }
      const row = pending ? { ...pending, role: body.role, replacement: true, version: pending.version + 1 } : {
        ...address,
        ...(name && { directoryName: name }),
        _id: new ObjectId(),
        publicId: randomUUID(),
        staffId: new ObjectId(),
        role: body.role,
        active: false,
        pending: true,
        replacement: body.replacement === true,
        version: 1,
      };
      if (body.replacement) row.replacementForStaffIds = previous.map(member => member.staffId);
      delete row.returningStaffId;
      const emailPlan = invitationEmailPlan(emailConfig, email, row.version);
      if (emailPlan) row.invitationEmail = emailPlan;
      else delete row.invitationEmail;
      try {
        if (pending) {
          await members.updateOne({ _id: pending._id }, {
            $set: { replacement: true, role: row.role, version: row.version, replacementForStaffIds: row.replacementForStaffIds,
              ...(emailPlan ? { invitationEmail: emailPlan } : {}) },
            $unset: { returningStaffId: '', ...(!emailPlan ? { invitationEmail: '' } : {}) },
          }, { session });
        } else await members.insertOne(row, { session });
      } catch (error) {
        if (error.code === 11000)
          fail(409, 'This invitation already exists. Refresh the directory.');
        throw error;
      }
      const outcome = entry(row);
      await keys.insertOne(
        {
          _id,
          scope,
          operation,
          key,
          requestDigest,
          resourceId: row._id,
          outcome,
        },
        { session },
      );
      await audit(db, session, actor, row, pending ? 'replacement-confirmed' : 'staff-invited', { role: row.role });
      return outcome;
    }),
  );
  if (result instanceof DirectoryError) throw result;
  return result;
}

/**
 * Claim only the just-saved, still-pending invitation revision. The claim is
 * durable before contacting Resend. Never automatically repeat an ambiguous
 * attempt; existing invite replays can send only while the plan is unclaimed.
 * @param {import('./staff-invitation-email.mjs').StaffInviteMail} config
 * @returns {Promise<'accepted' | 'not_sent' | 'unconfirmed'>}
 */
export async function deliverStaffInvitation(db, identity, venue, invitation, config, now = new Date()) {
  if (!/^[a-f0-9]{24}$/i.test(invitation.venueStaffRef ?? '')) return 'not_sent';
  const id = new ObjectId(invitation.venueStaffRef);
  const memberships = db.collection('memberships');
  const delivery = await db.client.withSession(session => session.withTransaction(async () => {
    const actor = await authority(db, identity, venue, session);
    const scope = { _id: id, venueId: actor.venueId, pending: true, active: false,
      version: invitation.version, supersededBy: { $exists: false }, 'invitationEmail.version': invitation.version };
    const row = await memberships.findOne(scope, { session });
    if (!row) return { status: 'not_sent' };
    checkRole(actor, row.role);
    const plan = row.invitationEmail;
    if (plan.state === 'accepted') return { status: 'accepted' };
    if (plan.state === 'rejected') return { status: 'not_sent' };
    if (plan.state !== 'queued') return { status: 'unconfirmed' };
    if (plan.origin !== config.origin || plan.from !== config.from ||
      (config.allowedRecipient && config.allowedRecipient !== row.inviteEmail)) return { status: 'not_sent' };
    const claimed = await memberships.updateOne({ ...scope, 'invitationEmail.state': 'queued' },
      { $set: { 'invitationEmail.state': 'sending', 'invitationEmail.attemptedAt': now } }, { session });
    return claimed.modifiedCount ? { id: row._id, recipient: row.inviteEmail } : { status: 'unconfirmed' };
  }));
  if ('status' in delivery) return delivery.status;
  let result;
  try {
    result = await config.send(invitationEmailPayload(config, delivery.recipient),
      `staff-invite:${delivery.id.toHexString()}:${invitation.version}`);
  } catch {
    result = { uncertain: true };
  }
  const state = result?.ok ? 'accepted' : result?.uncertain === false ? 'rejected' : 'unconfirmed';
  await memberships.updateOne({ _id: delivery.id, 'invitationEmail.version': invitation.version,
    'invitationEmail.state': 'sending' }, { $set: { 'invitationEmail.state': state } });
  return state === 'rejected' ? 'not_sent' : state;
}

export async function changeMember(
  db,
  identity,
  venue,
  publicStaffId,
  body,
  version,
) {
  if (body?.directoryName !== undefined) {
    validate(body, ['directoryName', 'nameVersion']);
    const name = directoryName(body.directoryName);
    if (!Number.isSafeInteger(body.nameVersion) || body.nameVersion < 0 || version === null)
      fail(400, 'Both membership and name versions are required.');
    return db.client.withSession(session => session.withTransaction(async () => {
      const actor = await authority(db, identity, venue, session);
      const members = db.collection('memberships');
      const row = await members.findOne({ venueId: actor.venueId, ...membershipTarget(publicStaffId) }, { session });
      if (!row || row.supersededBy) fail(404, 'Staff member not found.');
      if (!actor.staffId.equals(row.staffId)) checkRole(actor, row.role);
      if (version !== (row.version ?? 0) || body.nameVersion !== (row.nameVersion ?? 0))
        fail(409, 'Staff details changed. Refresh and review the name again.');
      await members.updateOne({ _id: row._id }, { $set: { directoryName: name }, $inc: { nameVersion: 1 } }, { session });
      await audit(db, session, actor, row, 'directory-renamed', { role: row.role });
      return entry({ ...row, directoryName: name, nameVersion: body.nameVersion + 1 });
    }));
  }
  validate(body, ['active', 'role', 'review', 'formerStaffId', 'nameVersion']);
  if (body.formerStaffId !== undefined && (typeof body.formerStaffId !== 'string' || !body.formerStaffId)) fail(400, 'Invalid former employee reference.');
  if (body.review !== undefined) validateReview(body.review);
  if (typeof body.active !== 'boolean')
    fail(400, 'An active status is required.');
  return db.client.withSession((session) =>
    session.withTransaction(async () => {
      const actor = await authority(db, identity, venue, session);
      const members = db.collection('memberships');
      const target = membershipTarget(publicStaffId);
      const row = await members.findOne(
        { venueId: actor.venueId, ...target },
        { session },
      );
      if (!row) fail(404, 'Staff member not found.');
      checkRole(actor, row.role);
      const role = body.role === undefined ? row.role : body.role;
      checkRole(actor, role);
      if (row.staffId.equals(actor.staffId))
        fail(403, 'Another administrator must change your access.');
      if ((body.nameVersion ?? 0) !== (row.nameVersion ?? 0))
        fail(409, 'Staff name changed. Review the updated directory before changing access.');
      if (version !== null && version !== (row.version ?? 0))
        fail(409, 'This entry changed. Refresh and review it again.');
      // An ordinary save of unchanged active access must not invalidate version-bound assignments.
      if (row.active === true && row.pending !== true && row.unclaimed !== true &&
        body.active && role === row.role && body.review === undefined && body.formerStaffId === undefined) {
        return entry(await directoryRows(db, { _id: row._id, venueId: actor.venueId }, session).next());
      }
      if (body.review) {
        const reviewed = await reviewedInvitation(db, actor, identity.issuer, body.review, session);
        const linked = reviewed.returningStaffId?.equals(row.staffId) ||
          (row.inviteEmail === reviewed.inviteEmail && row.inviteIssuer === reviewed.inviteIssuer);
        if (!linked || row.active || !body.active || row.pending || row.unclaimed)
          fail(409, 'The reactivation choices changed. Refresh the directory.');
      }
      if (!row.active && body.active && !row.pending && !row.unclaimed) {
        const matches = [{ replacementForStaffId: row.staffId }, { replacementForStaffIds: row.staffId }];
        if (row.inviteEmail) matches.push({ inviteEmail: row.inviteEmail, inviteIssuer: row.inviteIssuer, replacementForStaffIds: { $exists: false } });
        const outstanding = { venueId: actor.venueId, replacement: true, pending: true };
        if (await members.findOne({ ...outstanding, $or: matches }, { session })) fail(409, replacementPending);
        if (await members.findOne({ ...outstanding, inviteIssuer: identity.issuer,
          replacementForStaffId: null, replacementForStaffIds: null }, { session }))
          fail(409, 'Reconcile or cancel the unlinked replacement invitation at this venue before reactivating staff.');
      }
      // Unclaimed accounts can only return to the invitation state.
      const pending = row.unclaimed === true || row.pending === true;
      const next = {
        role,
        active: body.active && !pending,
        pending: body.active && pending,
        unclaimed: pending,
      };
      if (row.active && !next.active) {
        const shift = { version: (row.shift?.version ?? 0) + 1, clockedIn: false };
        await members.updateOne({ _id: row._id }, { $set: { shift } }, { session });
        if (row.shift?.clockedIn) await db.collection('auditEvents').insertOne({
          venueId: row.venueId, resourceType: 'membership', resourceId: row._id, actorId: row.staffId,
          roleAtAction: row.role, at: new Date(), action: 'shift-ended', safeChange: { role: row.role },
        }, { session });
      }
      if (next.pending && (row.supersededBy || (row.unclaimed && await historicalReplacementId(db, row, session))))
        fail(409, 'A replacement has already claimed this address. Create a fresh invitation.');
      if (body.formerStaffId !== undefined && !(row.replacement && next.pending && !formerStaffIds(row).length))
        fail(409, 'Only an unresolved replacement can be linked to a former employee.');
      if (row.replacement && next.pending) {
        let ids = formerStaffIds(row);
        if (!ids.length) {
          if (!body.formerStaffId || version === null) fail(409, 'Select and confirm the former employee or cancel the unlinked replacement.');
          const former = await members.findOne({ venueId: actor.venueId, ...membershipTarget(body.formerStaffId),
            active: false, pending: { $ne: true }, unclaimed: { $ne: true } }, { session });
          if (!former) fail(409, 'Select an inactive employee of this venue.');
          checkRole(actor, former.role);
          ids = [former.staffId];
          next.replacementForStaffIds = ids;
        }
        await lockInactiveFormerStaff(members, actor.venueId, ids, session);
      }
      try {
        await members.updateOne(
          { _id: row._id },
          { $set: next, $inc: { version: 1 } },
          { session },
        );
      } catch (error) {
        if (error.code === 11000 && next.pending) fail(409, 'This email already has a pending invitation.');
        throw error;
      }
      if (!row.active && next.active) {
        const linked = [{ returningStaffId: row.staffId }];
        if (row.inviteEmail) linked.push({ inviteIssuer: row.inviteIssuer, inviteEmail: row.inviteEmail, returningStaffId: { $exists: false } });
        const obsolete = await members.find({
          venueId: row.venueId, pending: true, replacement: { $ne: true },
          role: { $in: assignableRoles(actor.role) },
          ...(body.review ? { publicId: body.review.id } : { $or: linked }),
        }, { session }).toArray();
        for (const invitation of obsolete) {
          await members.deleteOne({ _id: invitation._id }, { session });
          await audit(db, session, actor, invitation, 'invitation-closed-on-reactivation', { role: invitation.role });
        }
      }
      await audit(db, session, actor, row, 'membership-updated', {
        before: {
          role: row.role,
          active: row.active,
          pending: Boolean(row.pending),
        },
        after: next,
      });
      return entry(await directoryRows(db, { _id: row._id, venueId: actor.venueId }, session).next());
    }),
  );
}

export async function acceptInvitations(db, identity) {
  if (!identity.verifiedEmail) return;
  const members = db.collection('memberships');
  const query = {
    inviteIssuer: identity.issuer,
    inviteEmail: identity.verifiedEmail,
    pending: true,
  };
  const invitations = await members
    .find(query, { projection: { _id: 1 } })
    .toArray();
  for (const { _id } of invitations) {
    await db.client.withSession((session) =>
      session.withTransaction(async () => {
        const row = await members.findOne({ _id, ...query }, { session });
        if (!row || !(await lockActiveVenue(db, row.venueId, session))) return;
        if (await closeHistoricalInvitation(db, row, session)) return;
        if (row.returningStaffId || row.supersededBy) return;
        if (row.replacement) {
          const ids = formerStaffIds(row);
          if (!ids.length) return; // Historical invitations require a manager decision.
          const inactive = await members.countDocuments({
            venueId: row.venueId, staffId: { $in: ids }, active: false, pending: { $ne: true }, unclaimed: { $ne: true },
          }, { session });
          if (inactive !== ids.length) return;
        }
        const staff = await db.collection('staffIdentities').findOneAndUpdate(
          {
            identityIssuer: identity.issuer,
            identitySubject: identity.subject,
          },
          { $setOnInsert: { displayName: identity.verifiedEmail } },
          { upsert: true, returnDocument: 'after', session },
        );
        const existing = await members.findOne(
          { venueId: row.venueId, staffId: staff._id },
          { session },
        );
        // A former employee must not consume an invitation intended for their replacement.
        if (existing && row.replacement) return;
        if (existing && !existing.active) {
          // Older invitations and manually provisioned identities may first match at sign-in.
          await members.updateOne({ _id }, { $set: { returningStaffId: existing.staffId }, $inc: { version: 1 } }, { session });
          return;
        }
        if (existing) {
          // A duplicate invitation never changes a previously provisioned role or restores revoked access.
          await members.deleteOne({ _id }, { session });
        } else {
          await members.updateOne(
            { _id },
            {
              $set: {
                staffId: staff._id,
                active: true,
                pending: false,
                unclaimed: false,
              },
              $inc: { version: 1 },
            },
            { session },
          );
          if (row.replacement) {
            await members.updateMany({
              ...invitationAddress(row), unclaimed: true, pending: false, supersededBy: { $exists: false },
            }, { $set: { supersededBy: row._id }, $inc: { version: 1 } }, { session });
          }
        }
        await audit(
          db,
          session,
          { staffId: staff._id, role: existing?.role ?? row.role },
          row,
          existing ? 'duplicate-invitation-closed' : 'invitation-accepted',
          { role: existing?.role ?? row.role },
        );
      }),
    );
  }
}
