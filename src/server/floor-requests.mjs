import { listPage } from './list-page.mjs';
import { createHash } from 'node:crypto';
import { activeVenue, staffVenueAccess } from './staff-access.mjs';
import { resolveTableQrInSnapshot, runSnapshot } from './table-qr.mjs';

const digest = input => createHash('sha256').update(input).digest('hex');
const keyShape = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const openStates = ['open', 'claimed'];
const kinds = ['water', 'clearing', 'other_help'];
const cap = 900; // Up to 300 active tables, with one outstanding request per kind.
const eligible = { active: true, pending: { $ne: true }, unclaimed: { $ne: true } };
const same = (a, b) => Boolean(a && b && a.equals(b));
export class FloorRequestError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const denied = () => new FloorRequestError(403, 'access_denied', 'You do not have access to these floor requests.');
const unavailable = () => new FloorRequestError(404, 'table_unavailable', 'Scan the current table code or ask a staff member in person.');
const changed = () => new FloorRequestError(409, 'request_changed', 'Another staff member updated this request. The queue has been refreshed.');

export function parseTableHelpRequest(body, key) {
  if (!body || !kinds.includes(body.kind) || Object.keys(body).length !== 1 ||
      typeof key !== 'string' || !keyShape.test(key))
    throw new FloorRequestError(400, 'invalid_request', 'Choose water, clearing or other help and send a valid retry key.');
  return { kind: body.kind, key: key.toLowerCase() };
}

export async function requestTableHelp(db, token, body, key, now = new Date()) {
  const { kind, key: requestKey } = parseTableHelpRequest(body, key);
  return runSnapshot(db, async session => {
    const resolved = await resolveTableQrInSnapshot(db, token, session);
    if (!resolved) throw unavailable();
    const { venue, table } = resolved;
    // Keep the acceptance point ordered with QR replacement, table edits and venue deactivation.
    const v = await db.collection('venues').updateOne({ _id: venue._id, active: activeVenue },
      { $inc: { floorRequestSequence: 1 } }, { session });
    if (!v.matchedCount) throw unavailable();
    const qr = digest(token);
    const tables = db.collection('diningTables');
    const row = await tables.findOne({ venueId: venue._id, orderingTokenDigest: qr, active: activeVenue },
      { session, projection: { _id: 1 } });
    if (!row) throw unavailable();
    const t = await tables.updateOne({ _id: row._id, orderingTokenDigest: qr, active: activeVenue },
      { $inc: { floorRequestSequence: 1 } }, { session });
    if (!t.matchedCount) throw unavailable();
    const requests = db.collection('serviceRequests');
    const _id = digest(JSON.stringify([String(venue._id), String(row._id), requestKey]));
    // Keep the existing water key format so submissions queued before deploy still replay.
    const prior = await requests.findOne({ _id }, { session, projection: { kind: 1 } });
    if (prior) {
      if (prior.kind !== kind) throw new FloorRequestError(409, 'request_key_conflict', 'This retry key is already used for a different request.');
      return { received: true };
    }
    if (await requests.findOne({ venueId: venue._id, tableId: row._id, kind, state: { $in: openStates } },
      { session, projection: { _id: 1 } }))
      throw new FloorRequestError(409, 'already_requested', 'A request of this type is already open for this table.');
    if (await requests.findOne({ venueId: venue._id, tableId: row._id, kind, state: 'completed',
      completedAt: { $gt: new Date(now.getTime() - 30_000) } }, { session, projection: { _id: 1 } }))
      throw new FloorRequestError(429, 'wait_before_requesting', 'This request type was just marked complete. Wait a moment or ask staff in person.');
    await requests.insertOne({ _id, venueId: venue._id, tableId: row._id, tableLabel: table.tableLabel,
      floorName: table.floorName, kind, state: 'open', createdAt: now }, { session });
    return { received: true };
  });
}

async function grant(db, identity, publicId, session) {
  const venue = await db.collection('venues').findOne({ publicId, active: activeVenue }, { session, projection: { _id: 1 } });
  const access = venue && await staffVenueAccess(db, identity, venue._id, session);
  if (!access) throw denied();
  const member = await db.collection('memberships').findOne({ venueId: venue._id, staffId: access.staffId,
    role: access.role, ...eligible }, { session, projection: { _id: 1 } });
  if (!member) throw denied();
  return { venue, access, member };
}

/** @param {URLSearchParams} [params] */
export async function readFloorRequests(db, identity, publicId, params = undefined) {
  const page = params?.size ? listPage(params, { sort: 'createdAt', fields: { kind: kinds, state: openStates },
    invalid: () => new FloorRequestError(400, 'invalid_request', 'Choose a valid request filter, sort or page.') }) : null;
  return runSnapshot(db, async session => {
    const { venue, access } = await grant(db, identity, publicId, session);
    const requests = db.collection('serviceRequests');
    const filter = { venueId: venue._id, kind: { $in: kinds }, state: { $in: openStates } };
    const open = await requests.countDocuments({ ...filter, state: 'open' }, { session });
    const claimed = await requests.countDocuments({ ...filter, state: 'claimed' }, { session });
    const { direction = 1, limit = cap, offset = 0, filters = {} } = page ?? {};
    const rows = await requests.find({ ...filter, ...filters }, { session })
      .sort({ createdAt: direction, _id: direction }).skip(offset).limit(limit + 1).toArray();
    return { open, claimed, canManage: access.canIssueRefund,
      ...(page && { nextOffset: rows.length > limit ? offset + limit : null }), rows: rows.slice(0, limit).map(row => ({
      id: row._id, kind: row.kind, tableLabel: row.tableLabel, floorName: row.floorName, createdAt: row.createdAt.toISOString(),
      state: row.state, mine: same(row.claimedBy, access.staffId),
    })) };
  });
}

export async function advanceFloorRequest(db, identity, publicId, id, body, now = new Date()) {
  if (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id) || !body ||
      !['claim', 'complete'].includes(body.action) || Object.keys(body).length !== 1)
    throw new FloorRequestError(400, 'invalid_request', 'Choose a valid floor request action.');
  return runSnapshot(db, async session => {
    const { venue, access, member } = await grant(db, identity, publicId, session);
    const v = await db.collection('venues').updateOne({ _id: venue._id, active: activeVenue },
      { $inc: { floorRequestSequence: 1 } }, { session });
    const m = await db.collection('memberships').updateOne({ _id: member._id, role: access.role, ...eligible },
      { $inc: { administrationSequence: 1 } }, { session });
    if (!v.matchedCount || !m.matchedCount) throw denied();
    const requests = db.collection('serviceRequests');
    const filter = { _id: id, venueId: venue._id, kind: { $in: kinds } };
    const row = await requests.findOne(filter, { session });
    if (!row) throw new FloorRequestError(404, 'request_not_found', 'This floor request was not found.');
    if (body.action === 'claim') {
      if (row.state === 'claimed' && same(row.claimedBy, access.staffId)) return { state: 'claimed' };
      const result = await requests.updateOne({ ...filter, state: 'open' },
        { $set: { state: 'claimed', claimedAt: now, claimedBy: access.staffId } }, { session });
      if (!result.matchedCount) throw changed();
      return { state: 'claimed' };
    }
    if (row.state === 'completed' && same(row.completedBy, access.staffId)) return { state: 'completed' };
    if (!access.canIssueRefund && !same(row.claimedBy, access.staffId)) throw changed();
    const result = await requests.updateOne({ ...filter, state: 'claimed' },
      { $set: { state: 'completed', completedAt: now, completedBy: access.staffId } }, { session });
    if (!result.matchedCount) throw changed();
    return { state: 'completed' };
  });
}
