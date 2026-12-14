import { createHash, randomBytes } from 'node:crypto';
import QRCode from 'qrcode';
import { activeVenue, staffVenueAccess } from './staff-access.mjs';
import { tableAuditLocation } from './table-audit-location.mjs';

export class TableQrError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const tokenShape = /^[A-Za-z0-9_-]{43}$/;
export const isTableQrToken = token => typeof token === 'string' && tokenShape.test(token);
const digest = value => createHash('sha256').update(value, 'ascii').digest('hex');
const active = { $ne: false };
const tableId = row => row.publicId ?? row._id.toHexString();
export const runSnapshot = (db, work) => db.client.withSession(session =>
  session.withTransaction(() => work(session), { readConcern: { level: 'snapshot' } }));
const floorName = (venue, id) => venue.floors?.find(floor => floor.id === id)?.name;

export async function resolveTableQrInSnapshot(db, token, session, includeOrdering = false) {
  if (!isTableQrToken(token)) return null;
  const table = await db.collection('diningTables').findOne(
    { orderingTokenDigest: digest(token), active },
    { session, projection: { venueId: 1, publicId: 1, floorId: 1, label: 1 } },
  );
  if (!table) return null;
  const venue = await db.collection('venues').findOne({ _id: table.venueId, active },
    { session, projection: { publicId: 1, floors: 1, name: 1, timeZone: 1, ...(includeOrdering && { serviceHours: 1, orderingPaused: 1 }) } });
  const floor = venue && floorName(venue, table.floorId);
  if (!venue?.publicId || !venue.name || !floor || !table.label) return null;
  return { venue, table: { venueId: venue.publicId, venueName: venue.name, floorName: floor,
    tableId: tableId(table), tableLabel: table.label } };
}

export async function resolveTableQr(db, token) {
  if (!isTableQrToken(token)) return null;
  return runSnapshot(db, async session => (await resolveTableQrInSnapshot(db, token, session))?.table ?? null);
}

async function venueGrant(db, identity, venuePublicId, session) {
  const venue = await db.collection('venues').findOne({ publicId: venuePublicId, active },
    { session, projection: { name: 1, floors: 1 } });
  const grant = venue && await staffVenueAccess(db, identity, venue._id, session);
  if (!grant || grant.role !== 'super_admin')
    throw new TableQrError(403, 'Super Admin access is required to manage table QR codes.');
  return { venue, grant };
}

/** @returns {Promise<{ id: string, label: string, floor: string, venueName: string, revision: number }[]>} */
export async function listTableQr(db, identity, venuePublicId) {
  return runSnapshot(db, async session => {
    const { venue } = await venueGrant(db, identity, venuePublicId, session);
    const rows = await db.collection('diningTables').find({ venueId: venue._id, active },
      { session, projection: { publicId: 1, floorId: 1, label: 1, orderingQrVersion: 1 } })
      .sort({ label: 1, _id: 1 }).toArray();
    return rows.flatMap(row => {
      const floor = floorName(venue, row.floorId);
      return floor ? [{ id: tableId(row), floor, venueName: venue.name, label: row.label, revision: row.orderingQrVersion ?? 0 }] : [];
    });
  });
}

export async function issueTableQr(db, identity, venuePublicId, publicTableId, expectedRevision, origin) {
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || expectedRevision === Number.MAX_SAFE_INTEGER)
    throw new TableQrError(400, 'A quoted QR version is required.');
  const token = randomBytes(32).toString('base64url');
  const url = new URL(`/t/${token}`, origin).href;
  return runSnapshot(db, async session => {
    const { venue, grant } = await venueGrant(db, identity, venuePublicId, session);
    const membership = await db.collection('memberships').updateOne({
      venueId: venue._id, staffId: grant.staffId, role: 'super_admin', active: true,
    }, { $inc: { administrationSequence: 1 } }, { session });
    if (!membership.matchedCount) throw new TableQrError(403, 'Super Admin access is required.');
    // Resolve public IDs within this venue and retain the existing legacy ObjectId fallback.
    const rows = await db.collection('diningTables').find({ venueId: venue._id, active },
      { session, projection: { publicId: 1, floorId: 1, label: 1, orderingQrVersion: 1 } }).toArray();
    const table = rows.find(row => tableId(row) === publicTableId);
    if (!table || !floorName(venue, table.floorId)) throw new TableQrError(404, 'Table unavailable.');
    if ((table.orderingQrVersion ?? 0) !== expectedRevision)
      throw new TableQrError(409, 'This code changed. Reload the page before issuing another code.');
    const image = await QRCode.toDataURL(url, { errorCorrectionLevel: 'M', margin: 4, width: 384 });
    const version = expectedRevision + 1;
    const now = new Date();
    // Write the same document that deactivation changes, so the QR update
    // cannot commit using an active venue from an earlier snapshot.
    const locked = await db.collection('venues').updateOne(
      { _id: venue._id, active: activeVenue, 'floors.id': table.floorId },
      { $inc: { tableOrderingQrSequence: 1 } },
      { session },
    );
    if (!locked.matchedCount) throw new TableQrError(403, 'This venue is no longer available for table QR codes.');
    const saved = await db.collection('diningTables').updateOne(
      { _id: table._id, venueId: venue._id, active },
      { $set: { orderingTokenDigest: digest(token), orderingQrVersion: version, updatedAt: now } },
      { session },
    );
    if (!saved.matchedCount) throw new TableQrError(404, 'Table unavailable.');
    await db.collection('auditEvents').insertOne({
      venueId: venue._id, actorId: grant.staffId, roleAtAction: grant.role,
      resourceType: 'table', resourceId: table._id, action: 'table-ordering-qr-issued', at: now,
      safeChange: { previousVersion: expectedRevision, version, ...tableAuditLocation(venue, table) },
    }, { session });
    return { url, image, version };
  });
}
