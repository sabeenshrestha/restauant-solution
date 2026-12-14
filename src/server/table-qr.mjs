import { createHash, hkdfSync, randomBytes } from 'node:crypto';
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

const printKey = key => Buffer.from(hkdfSync('sha256', key, '', 'table-qr-print-v1', 32));
const printContext = (table, version) => `${table._id.toHexString()}:${version}`;

async function encryptPrintToken(key, token, table, version) {
  const { CompactEncrypt } = await import('jose');
  return new CompactEncrypt(Buffer.from(token, 'ascii'))
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM', ctx: printContext(table, version) })
    .encrypt(printKey(key));
}

async function renderCode(token, origin, version) {
  const url = new URL(`/t/${token}`, origin).href;
  const image = await QRCode.toDataURL(url, { errorCorrectionLevel: 'M', margin: 4, width: 384 });
  return { url, image, version };
}

async function findTable(db, venue, publicTableId, session) {
  // Resolve public IDs within the venue, retaining the existing ObjectId fallback.
  const rows = await db.collection('diningTables').find({ venueId: venue._id, active },
    { session, projection: { publicId: 1, floorId: 1, label: 1, orderingQrVersion: 1 } }).toArray();
  const row = rows.find(table => tableId(table) === publicTableId);
  if (!row || !floorName(venue, row.floorId)) throw new TableQrError(404, 'Table unavailable.');
  return row;
}

/** @returns {Promise<{version: number, code: {url: string, image: string, version: number} | null}>} */
export async function readTableQr(db, identity, venuePublicId, publicTableId, origin, key) {
  const { token, version } = await runSnapshot(db, async session => {
    const { venue } = await venueGrant(db, identity, venuePublicId, session);
    const row = await findTable(db, venue, publicTableId, session);
    const table = await db.collection('diningTables').findOne({ _id: row._id },
      { session, projection: { orderingTokenDigest: 1, orderingQrPrint: 1 } });
    const version = row.orderingQrVersion ?? 0;
    if (!table?.orderingQrPrint) return { token: null, version };
    try {
      const { compactDecrypt } = await import('jose');
      const { plaintext, protectedHeader } = await compactDecrypt(table.orderingQrPrint, printKey(key),
        { keyManagementAlgorithms: ['dir'], contentEncryptionAlgorithms: ['A256GCM'] });
      const token = Buffer.from(plaintext).toString('utf8');
      if (protectedHeader.ctx === printContext(row, version) &&
          isTableQrToken(token) && digest(token) === table.orderingTokenDigest) return { token, version };
    } catch {
      // A changed key or damaged record never changes or invalidates the underlying guest code.
    }
    return { token: null, version };
  });
  return { version, code: token ? await renderCode(token, origin, version) : null };
}

/** @param {Buffer} [key] @param {string} [recoveryToken] */
export async function issueTableQr(db, identity, venuePublicId, publicTableId, expectedRevision, origin, key = undefined, recoveryToken = undefined) {
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || expectedRevision === Number.MAX_SAFE_INTEGER)
    throw new TableQrError(400, 'A quoted QR version is required.');
  const recovering = recoveryToken !== undefined;
  if (recovering && (!key || expectedRevision === 0 || !isTableQrToken(recoveryToken)))
    throw new TableQrError(400, 'Paste the existing guest table link.');
  const token = recovering ? recoveryToken : randomBytes(32).toString('base64url');
  return runSnapshot(db, async session => {
    const { venue, grant } = await venueGrant(db, identity, venuePublicId, session);
    const membership = await db.collection('memberships').updateOne({
      venueId: venue._id, staffId: grant.staffId, role: 'super_admin', active: true,
    }, { $inc: { administrationSequence: 1 } }, { session });
    if (!membership.matchedCount) throw new TableQrError(403, 'Super Admin access is required.');
    const table = await findTable(db, venue, publicTableId, session);
    if ((table.orderingQrVersion ?? 0) !== expectedRevision)
      throw new TableQrError(409, 'This code changed. Reload the page before issuing another code.');
    const version = recovering ? expectedRevision : expectedRevision + 1;
    const code = await renderCode(token, origin, version);
    const orderingQrPrint = key ? await encryptPrintToken(key, token, table, version) : undefined;
    const now = new Date();
    // Write the same document that deactivation changes, so the QR update
    // cannot commit using an active venue from an earlier snapshot.
    const locked = await db.collection('venues').updateOne(
      { _id: venue._id, active: activeVenue, 'floors.id': table.floorId },
      { $inc: { tableOrderingQrSequence: 1 } },
      { session },
    );
    if (!locked.matchedCount) throw new TableQrError(403, 'This venue is no longer available for table QR codes.');
    if (recovering) {
      const restored = await db.collection('diningTables').updateOne(
        { _id: table._id, venueId: venue._id, active, orderingTokenDigest: digest(token) },
        { $set: { orderingQrPrint } }, { session },
      );
      if (!restored.matchedCount) throw new TableQrError(422, 'That link is not the current code for this table.');
      return code;
    }
    const saved = await db.collection('diningTables').updateOne(
      { _id: table._id, venueId: venue._id, active },
      { $set: { orderingTokenDigest: digest(token), orderingQrVersion: version, updatedAt: now,
        ...(orderingQrPrint ? { orderingQrPrint } : {}) },
      ...(!orderingQrPrint ? { $unset: { orderingQrPrint: '' } } : {}) },
      { session },
    );
    if (!saved.matchedCount) throw new TableQrError(404, 'Table unavailable.');
    await db.collection('auditEvents').insertOne({
      venueId: venue._id, actorId: grant.staffId, roleAtAction: grant.role,
      resourceType: 'table', resourceId: table._id, action: 'table-ordering-qr-issued', at: now,
      safeChange: { previousVersion: expectedRevision, version, ...tableAuditLocation(venue, table) },
    }, { session });
    return code;
  });
}
