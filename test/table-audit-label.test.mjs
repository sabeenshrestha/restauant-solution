import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import { auditChanges, readVenueAudit } from '../src/server/venue-audit.mjs';

test('table audit displays distinct safe punctuation and emoji labels on the same floor', () => {
  for (const tableLabel of ['Table #12 / Patio', 'Table #12: Patio 🪴']) {
    assert.deepEqual(auditChanges('table-ordering-qr-issued', { tableLabel, tableFloorName: 'Downstairs' }), [
      { label: 'Table', after: tableLabel },
      { label: 'Floor', after: 'Downstairs' },
    ]);
  }
  for (const tableLabel of [
    'guest@example.test', 'https://example.test/table', 'www.example.test', '02.1234.5678',
    'QR abcdefghijklmnopqrstuvwxyz0123456789abcdef',
  ]) {
    assert.deepEqual(auditChanges('runner-assignment-changed', { tableLabel }), []);
  }
});

test('hidden table labels use distinct venue-scoped audit references without revealing IDs', {
  skip: !process.env.STAFF_TEST_MONGO_URI,
}, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`audit_table_labels_${new ObjectId().toHexString()}`);
  const home = new ObjectId(), other = new ObjectId(), staffId = new ObjectId();
  const first = new ObjectId(), second = new ObjectId();
  const at = new Date('2026-12-11T06:00:00Z');
  const manager = { issuer: 'test', subject: 'manager' };
  const event = (venueId, resourceId, action, tableLabel) => ({
    venueId, resourceId, action, at, resourceType: 'table', actorId: staffId, roleAtAction: 'manager',
    safeChange: { tableLabel, tableFloorName: 'Downstairs', previousVersion: 0, version: 1 },
  });
  try {
    await db.collection('venues').insertMany([
      { _id: home, publicId: 'pilot', name: 'Pilot' },
      { _id: other, publicId: 'other', name: 'Other' },
    ]);
    await db.collection('staffIdentities').insertOne({
      _id: staffId, identityIssuer: 'test', identitySubject: 'manager', displayName: 'Shift Lead',
    });
    await db.collection('memberships').insertMany([home, other].map(venueId =>
      ({ venueId, staffId, role: 'manager', active: true })));
    await db.collection('auditEvents').insertMany([
      event(home, first, 'table-ordering-qr-issued', 'first@example.test'),
      event(home, second, 'table-ordering-qr-issued', 'second@example.test'),
      event(home, first, 'runner-assignment-changed'),
      event(home, null, 'runner-assignment-changed'),
      event(other, first, 'table-ordering-qr-issued', 'first@example.test'),
    ]);
    const qr = await readVenueAudit(db, manager, 'pilot', { category: 'qr' });
    const assignments = await readVenueAudit(db, manager, 'pilot', { category: 'assignments' });
    const otherQr = await readVenueAudit(db, manager, 'other', { category: 'qr' });
    const tableRef = event => event.changes.find(change => change.label === 'Table reference')?.after;
    const codes = qr.events.map(tableRef);
    assert.equal(codes.length, 2);
    assert.ok(codes.every(code => /^[a-f0-9]{16}$/.test(code)));
    assert.equal(new Set(codes).size, 2);
    assert.equal(tableRef(assignments.events[0]), undefined, 'no table identifier on the legacy record');
    assert.equal(tableRef(assignments.events[1]), codes[1], 'the same table keeps its reference across actions');
    assert.notEqual(tableRef(otherQr.events[0]), codes[1], 'the reference is venue-scoped');
    const exposed = JSON.stringify([qr, assignments, otherQr]);
    for (const value of [first, second, home, other].map(id => id.toHexString())) assert.ok(!exposed.includes(value));
    assert.doesNotMatch(exposed, /first@example\.test|second@example\.test/);
  } finally {
    await db.dropDatabase();
    await client.close();
  }
});
