import { createHash, randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';

export class DirectoryError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
    this.returningMembers = undefined;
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

function entry(row) {
  return {
    staffId: row.publicId ?? row.staffId.toHexString(),
    venueStaffRef: row._id.toHexString(),
    role: row.role,
    active: row.active,
    ...(row.pending && row.returningStaffId ? { reviewEmail: row.inviteEmail } : {}),
    status: row.pending ? 'Invited' : row.active ? 'Active' : 'Inactive',
    name: row.label?.trim() || row.inviteEmail || `Venue staff ref ${row._id.toHexString()}`,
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

async function authority(db, identity, publicId, session) {
  const options = { session };
  const venue = await db
    .collection('venues')
    .findOne({ publicId }, { ...options, projection: { _id: 1 } });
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
  if (!actor) fail(403, 'Venue administration access required.');
  return actor;
}

function directoryRows(db, match, session) {
  return db.collection('memberships').aggregate([
    { $match: match },
    { $lookup: {
      from: 'staffIdentities', localField: 'staffId', foreignField: '_id', as: 'staff',
      pipeline: [{ $project: { displayName: 1 } }],
    } },
    { $set: { label: { $arrayElemAt: ['$staff.displayName', 0] } } },
    { $sort: { label: 1, inviteEmail: 1, _id: 1 } },
  ], { session });
}

export async function listDirectory(db, identity, venue) {
  const actor = await authority(db, identity, venue);
  const rows = await directoryRows(db, { venueId: actor.venueId }).toArray();
  return rows.map(entry);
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

export async function inviteMember(db, identity, venue, body, key) {
  validate(body, ['email', 'role', 'replacement']);
  if (body.replacement !== undefined && body.replacement !== true) fail(400, 'Invalid replacement choice.');
  const email =
    typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    fail(400, 'Enter a valid email address.');
  if (!key || key.length > 256) fail(400, 'An idempotency key is required.');
  return db.client.withSession((session) =>
    session.withTransaction(async () => {
      const actor = await authority(db, identity, venue, session);
      checkRole(actor, body.role);
      const operation = 'inviteStaff';
      const scope = [actor.venueId, actor.staffId, operation, key];
      const hash = (data) =>
        createHash('sha256').update(JSON.stringify(data)).digest('hex');
      const _id = hash(scope),
        requestDigest = hash(body.replacement ? [email, body.role, 'replacement'] : [email, body.role]);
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
      const pending = await members.findOne({ ...address, pending: true }, { session });
      const matches = [{ ...address }];
      if (pending?.returningStaffId) matches.push({ staffId: pending.returningStaffId });
      const previous = await directoryRows(db, {
        venueId: actor.venueId, active: false, pending: { $ne: true },
        unclaimed: { $ne: true }, $or: matches,
      }, session).toArray();
      if (previous.length && !body.replacement) {
        const error = new DirectoryError(409, 'This address belongs to a previous venue membership. Choose how to proceed.');
        error.returningMembers = previous.filter(row => assignableRoles(actor.role).includes(row.role)).map(entry);
        throw error;
      }
      if (pending && !(body.replacement && !pending.replacement && previous.length))
        fail(409, 'This email already has a pending invitation.');
      if (pending) checkRole(actor, pending.role);
      const row = pending ? { ...pending, role: body.role, replacement: true, version: pending.version + 1 } : {
        ...address,
        _id: new ObjectId(),
        publicId: randomUUID(),
        staffId: new ObjectId(),
        role: body.role,
        active: false,
        pending: true,
        replacement: body.replacement === true,
        version: 1,
      };
      delete row.returningStaffId;
      try {
        if (pending) {
          await members.updateOne({ _id: pending._id }, {
            $set: { replacement: true, role: row.role, version: row.version },
            $unset: { returningStaffId: '' },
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
}

export async function changeMember(
  db,
  identity,
  venue,
  publicStaffId,
  body,
  version,
) {
  validate(body, ['active', 'role']);
  if (typeof body.active !== 'boolean')
    fail(400, 'An active status is required.');
  return db.client.withSession((session) =>
    session.withTransaction(async () => {
      const actor = await authority(db, identity, venue, session);
      const members = db.collection('memberships');
      const target = /^[a-f0-9]{24}$/.test(publicStaffId)
        ? { staffId: new ObjectId(publicStaffId), publicId: { $exists: false } }
        : { publicId: publicStaffId };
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
      if (version !== null && version !== (row.version ?? 0))
        fail(409, 'This entry changed. Refresh and review it again.');
      // Unclaimed accounts can only return to the invitation state.
      const pending = row.unclaimed === true || row.pending === true;
      const next = {
        role,
        active: body.active && !pending,
        pending: body.active && pending,
        unclaimed: pending,
      };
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
          role: { $in: assignableRoles(actor.role) }, $or: linked,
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
        if (!row || row.returningStaffId) return;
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
