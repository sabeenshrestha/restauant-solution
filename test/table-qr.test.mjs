import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { MongoClient, ObjectId } from 'mongodb';
import { issueTableQr, listTableQr, readTableQr, resolveTableQr } from '../src/server/table-qr.mjs';
import { ensureTableQrIndex } from '../scripts/table-qr-index.mjs';
import { readVenueAudit } from '../src/server/venue-audit.mjs';

test('table QR resolution rejects a missing or malformed token without reading the database', async () => {
  for (const token of [null, '', 'table-id', 'a'.repeat(42), '/'.repeat(43)]) {
    assert.equal(await resolveTableQr(null, token), null);
  }
  await assert.rejects(issueTableQr(null, null, 'venue', 'table', -1, 'https://venue.test'), { status: 400 });
});

test('the table QR identifies only an active table, rotates atomically, and leaks no credentials or token into the audit record', {
  skip: !process.env.STAFF_TEST_MONGO_URI,
}, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`table_qr_test_${new ObjectId().toHexString()}`);
  const first = new ObjectId(), second = new ObjectId(), id = new ObjectId(), legacy = new ObjectId();
  const origin = 'https://restaurant.example.test';
  const key = randomBytes(32);
  const getToken = url => new URL(url).pathname.split('/').at(-1);
  async function staff(subject, role, venueId) {
    const staffId = new ObjectId();
    await db.collection('staffIdentities').insertOne({ _id: staffId, identityIssuer: 'test', identitySubject: subject });
    await db.collection('memberships').insertOne({ staffId, venueId, role, active: true });
    return { issuer: 'test', subject };
  }
  try {
    await ensureTableQrIndex(db);
    await db.collection('venues').insertMany([
      { _id: first, publicId: 'pilot', name: 'Test Restaurant', feedbackRecipient: 'private@example.test',
        floors: [{ id: 'upper', name: 'Upstairs' }, { id: 'lower', name: 'Downstairs' }] },
      { _id: second, publicId: 'other', name: 'Another Venue', floors: [{ id: 'upper', name: 'Other Floor' }] },
    ]);
    await db.collection('diningTables').insertMany([
      { _id: id, venueId: first, publicId: 'table12', label: 'Table 12', floorId: 'upper', active: true, version: 1 },
      { _id: legacy, venueId: first, label: 'Legacy', floorId: 'lower' },
      { venueId: second, publicId: 'otherTable', label: 'Other Table', floorId: 'upper' },
      { venueId: first, publicId: 'retired', label: 'Retired', floorId: 'upper', active: false },
    ]);
    const admin = await staff('admin', 'super_admin', first);
    const manager = await staff('manager', 'manager', first);
    const otherAdmin = await staff('outsider', 'super_admin', second);
    assert.equal((await listTableQr(db, admin, 'pilot')).length, 2);
    assert.equal((await listTableQr(db, admin, 'pilot'))[0].id, legacy.toHexString());
    await assert.rejects(listTableQr(db, manager, 'pilot'), { status: 403 });
    await assert.rejects(issueTableQr(db, manager, 'pilot', 'table12', 0, origin), { status: 403 });
    await assert.rejects(issueTableQr(db, otherAdmin, 'pilot', 'table12', 0, origin), { status: 403 });
    await assert.rejects(issueTableQr(db, admin, 'pilot', 'otherTable', 0, origin), { status: 404 });
    await assert.rejects(issueTableQr(db, admin, 'pilot', 'retired', 0, origin), { status: 404 });
    assert.equal(await resolveTableQr(db, randomBytes(32).toString('base64url')), null);

    const attempts = await Promise.allSettled([
      issueTableQr(db, admin, 'pilot', 'table12', 0, origin),
      issueTableQr(db, admin, 'pilot', 'table12', 0, origin),
    ]);
    const positive = attempts.filter(x => x.status === 'fulfilled');
    const negative = attempts.filter(x => x.status === 'rejected');
    assert.equal(positive.length, 1);
    assert.equal(negative[0].reason.status, 409);
    const issued = positive[0].value;
    assert.equal(issued.version, 1);
    assert.equal(new URL(issued.url).origin, origin);
    assert.match(issued.image, /^data:image\/png;base64,iVBOR/);
    const token = getToken(issued.url);
    assert.deepEqual(await resolveTableQr(db, token), {
      venueId: 'pilot', venueName: 'Test Restaurant', tableId: 'table12', floorName: 'Upstairs', tableLabel: 'Table 12',
    });
    const stored = await db.collection('diningTables').findOne({ _id: id });
    assert.match(stored.orderingTokenDigest, /^[0-9a-f]{64}$/);
    assert.equal(stored.version, 1, 'QR version must not interfere with table edits');
    assert.ok(!JSON.stringify(stored).includes(token));
    assert.deepEqual(await readTableQr(db, admin, 'pilot', 'table12', origin, key), { version: 1, code: null });
    await assert.rejects(issueTableQr(db, admin, 'pilot', 'table12', 1, origin, key, randomBytes(32).toString('base64url')), { status: 422 });
    const restored = await issueTableQr(db, admin, 'pilot', 'table12', 1, origin, key, token);
    assert.deepEqual(restored, issued);
    const restoredRow = await db.collection('diningTables').findOne({ _id: id });
    assert.equal(restoredRow.orderingQrVersion, 1);
    assert.equal(restoredRow.orderingTokenDigest, stored.orderingTokenDigest);
    assert.ok(!JSON.stringify(restoredRow).includes(token));
    assert.deepEqual(await readTableQr(db, admin, 'pilot', 'table12', origin, key), { version: 1, code: issued });
    assert.deepEqual(await readTableQr(db, admin, 'pilot', 'table12', origin, randomBytes(32)), { version: 1, code: null });
    assert.equal(await db.collection('auditEvents').countDocuments({ venueId: first }), 1);
    await assert.rejects(readTableQr(db, manager, 'pilot', 'table12', origin, key), { status: 403 });
    await assert.rejects(readTableQr(db, otherAdmin, 'pilot', 'table12', origin, key), { status: 403 });
    await assert.rejects(readTableQr(db, admin, 'pilot', 'otherTable', origin, key), { status: 404 });
    const rotated = await issueTableQr(db, admin, 'pilot', 'table12', 1, origin, key);
    assert.deepEqual(await readTableQr(db, admin, 'pilot', 'table12', origin, key), { version: 2, code: rotated });
    await assert.rejects(issueTableQr(db, admin, 'pilot', 'table12', 2, origin, key, token), { status: 422 });
    assert.equal(await resolveTableQr(db, token), null);
    const current = getToken(rotated.url);
    assert.equal((await resolveTableQr(db, current)).floorName, 'Upstairs');
    await db.collection('diningTables').updateOne({ _id: id }, { $set: { floorId: 'lower', label: 'Table 14' } });
    assert.equal((await resolveTableQr(db, current)).floorName, 'Downstairs');
    assert.equal((await resolveTableQr(db, current)).tableLabel, 'Table 14');
    const venues = db.collection('venues');
    const tables = db.collection('diningTables');
    const storedBeforeDeactivation = await tables.findOne({ _id: id });
    assert.equal((await venues.findOne({ _id: first })).tableOrderingQrSequence, 3,
      'only successful issuance, restoration and replacement write the venue');
    await venues.updateOne({ _id: first }, { $set: { active: false } });
    await assert.rejects(readTableQr(db, admin, 'pilot', 'table12', origin, key), { status: 403 });
    await assert.rejects(issueTableQr(db, admin, 'pilot', 'table12', 2, origin), { status: 403 });
    await assert.rejects(issueTableQr(db, admin, 'pilot', legacy.toHexString(), 0, origin), { status: 403 });
    assert.deepEqual(await tables.findOne({ _id: id }), storedBeforeDeactivation);
    assert.equal(await db.collection('auditEvents').countDocuments({ venueId: first }), 2);
    assert.equal((await venues.findOne({ _id: first })).tableOrderingQrSequence, 3);
    assert.equal(await resolveTableQr(db, current), null);
    await db.collection('venues').updateOne({ _id: first }, { $set: { active: true } });
    await db.collection('diningTables').updateOne({ _id: id }, { $set: { active: false } });
    assert.equal(await resolveTableQr(db, current), null);
    await assert.rejects(readTableQr(db, admin, 'pilot', 'table12', origin, key), { status: 404 });
    await assert.rejects(issueTableQr(db, admin, 'pilot', 'table12', 2, origin), { status: 404 });

    const audits = await db.collection('auditEvents').find({ venueId: first }).toArray();
    assert.equal(audits.length, 2);
    assert.ok(audits.every(row => row.action === 'table-ordering-qr-issued' && row.roleAtAction === 'super_admin'));
    assert.ok(!JSON.stringify(audits).includes(token) && !JSON.stringify(audits).includes(current));
    const history = await readVenueAudit(db, manager, 'pilot', { category: 'qr' });
    assert.deepEqual(history.events.map(({ action, role, changes }) => ({ action, role, changes })), [
      { action: 'Table ordering QR replaced', role: 'Super Admin', changes: [
        { label: 'Table', after: 'Table 12' },
        { label: 'Floor', after: 'Upstairs' },
        { label: 'QR version', before: '1', after: '2' },
      ] },
      { action: 'Table ordering QR issued', role: 'Super Admin', changes: [
        { label: 'Table', after: 'Table 12' },
        { label: 'Floor', after: 'Upstairs' },
        { label: 'QR version', before: '0', after: '1' },
      ] },
    ]);
    assert.equal((await readVenueAudit(db, manager, 'pilot')).events.length, 2);
    await assert.rejects(readVenueAudit(db, otherAdmin, 'pilot', { category: 'qr' }), { status: 403 });
    const shown = JSON.stringify(history);
    assert.ok(![token, current, stored.orderingTokenDigest, issued.url, rotated.url, issued.image, rotated.image]
      .some(value => shown.includes(value)));
    assert.ok(!shown.includes(id.toHexString()), 'internal table ID is not exposed');

    // Older events have revision numbers but no stored table label.
    await db.collection('auditEvents').updateOne({ venueId: first, 'safeChange.version': 1 },
      { $unset: { 'safeChange.tableLabel': '', 'safeChange.tableFloorName': '', 'safeChange.tableFloorNumber': '' } });
    const legacyHistory = await readVenueAudit(db, manager, 'pilot', { category: 'qr' });
    assert.equal(legacyHistory.events[1].action, 'Table ordering QR issued');
    const legacyChanges = legacyHistory.events[1].changes;
    assert.equal(legacyChanges[0].label, 'Table reference');
    assert.match(legacyChanges[0].after, /^[a-f0-9]{16}$/);
    assert.deepEqual(legacyChanges.slice(1), [{ label: 'QR version', before: '0', after: '1' }]);
    // Two tables may legitimately share their label on different floors.
    await tables.insertOne({ venueId: first, publicId: 'table12-lower', label: 'Table 12', floorId: 'lower' });
    await issueTableQr(db, admin, 'pilot', 'table12-lower', 0, origin);
    const twins = (await readVenueAudit(db, manager, 'pilot', { category: 'qr' })).events
      .filter(event => event.changes.some(change => change.label === 'Table' && change.after === 'Table 12'));
    assert.deepEqual(twins.map(event => event.changes.find(change => change.label === 'Floor')?.after),
      ['Downstairs', 'Upstairs']);


  } finally {
    await db.dropDatabase();
    await client.close();
  }
});
