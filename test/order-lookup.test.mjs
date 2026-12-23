import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import { parseLookup, readOrderLookup } from '../src/server/order-lookup.mjs';

const now = new Date('2026-12-16T01:00:00.000Z');
const from = '2026-12-16T00:00:00.000Z', to = now.toISOString();
const params = value => new URLSearchParams(value);
test('lookup rejects broad, ambiguous, malformed and oversized searches', () => {
  const table = new ObjectId().toHexString();
  assert.equal(parseLookup(params({}), now), null);
  assert.deepEqual(parseLookup(params({ reference: 'ABC-1' }), now), { reference: 'ABC-1' });
  assert.equal(parseLookup(params({ table, from, to }), now).table.toHexString(), table);
  for (const query of [{ reference: '.*' }, { reference: 'ABC', table }, { table, from, to: from },
    { table, from: '2026-12-15T18:00:00.000Z', to }, { table: 'wrong', from, to },
    { table, from, to: '2026-12-16T01:10:00.000Z' }, { table, from: '2026-12-16', to },
    { table, from: '2026-02-30T00:00:00.000Z', to }, { table, from: '2026-01-01T00:00:00.000Z', to: '2026-01-01T01:00:00.000Z' }])
    assert.throws(() => parseLookup(params(query), now), { status: 400 });
  assert.throws(() => parseLookup(params('reference=A&reference=B'), now), { status: 400 });
});

test('looks up existing rounds without crossing venue or exposing payment and guest details', {
  skip: !process.env.STAFF_TEST_MONGO_URI,
}, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`s28_${new ObjectId()}`);
  const venue = new ObjectId(), other = new ObjectId(), table = new ObjectId(), foreign = new ObjectId();
  const createdAt = new Date('2026-12-16T00:35:00.000Z');
  try {
    await db.collection('venues').insertMany([{ _id: venue, publicId: 'bistro', floors: [{ id: 'up', name: 'Upstairs' }] },
      { _id: other, publicId: 'other' }]);
    await db.collection('diningTables').insertMany([
      { _id: table, venueId: venue, floorId: 'up', label: 'Table 12' },
      { _id: foreign, venueId: other, label: 'Private' },
    ]);
    for (const [subject, role, venueId, pending] of [['manager','manager',venue,false], ['admin','super_admin',venue,false],
      ['runner','runner',venue,false], ['cook','cook',venue,false], ['outsider','manager',other,false], ['pending','manager',venue,true]]) {
      const { insertedId: staffId } = await db.collection('staffIdentities').insertOne({ identityIssuer: 'qa', identitySubject: subject });
      await db.collection('memberships').insertOne({ staffId, venueId, role, active: true, pending });
    }
    const row = { venueId: venue, tableId: table, reference: 'ORD-1', createdAt, paidAt: createdAt, paymentState: 'paid',
      currency: 'AUD', totalCents: 1800, subtotalCents: 1636, taxCents: 164, roundNumber: 1,
      providerReference: 'PRIVATE', guestEmail: 'secret@example.test',
      lines: [{ name: 'Momo', quantity: 2, totalCents: 1800, note: 'private order note' }] };
    await db.collection('orders').insertMany([row,
      { ...row, _id: new ObjectId(), reference: 'ORD-2', paymentState: 'pending', paidAt: null, taxCents: 999 },
      { ...row, _id: new ObjectId(), reference: 'LEGACY', createdAt: null },
      { ...row, _id: new ObjectId(), venueId: other, tableId: foreign, reference: 'ORD-1' },
      { ...row, _id: new ObjectId(), venueId: other, tableId: foreign, reference: 'OUTSIDE' },
      { ...row, _id: new ObjectId(), reference: 'OLD', createdAt: new Date('2026-12-15') },
      { ...row, _id: new ObjectId(), reference: 'UNVERIFIED', paidAt: null, currency: 'USD' },
    ]);
    const read = (subject, input) => readOrderLookup(db, { issuer: 'qa', subject }, 'bistro', params(input), now);
    for (const actor of ['cook','runner','outsider','pending'])
      await assert.rejects(read(actor, { reference: 'ORD-1' }), { status: 403 });
    assert.deepEqual((await read('admin', {})).tables.map(t => t.label), ['Table 12']);
    const result = await read('manager', { reference: 'ORD-1' });
    assert.equal(result.rows.length, 1);
    const round = result.rows[0];
    assert.equal(round.state, 'paid');
    assert.equal(round.table.floor, 'Upstairs');
    assert.equal(round.totalCents, 1800);
    assert.deepEqual(round.breakdown, { subtotal: 1636, tax: 164 });
    assert.deepEqual(round.items, [{ slot: 0, name: 'Momo', quantity: 2, totalCents: 1800 }]);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE|secret@example|private order note/);
    assert.deepEqual((await read('manager', { reference: 'OUTSIDE' })).rows, []);
    assert.deepEqual((await read('manager', { table: foreign, from, to })).rows, []);
    const rounds = (await read('manager', { table, from, to })).rows;
    assert.deepEqual(rounds.map(r => r.reference).sort(), ['LEGACY', 'ORD-1', 'ORD-2', 'UNVERIFIED']);
    const page = offset => read('manager', { table, from, to, sort: '-createdAt', limit: 2, offset });
    const first = await page(0), second = await page(first.nextOffset);
    assert.equal(first.nextOffset, 2);
    assert.equal(second.truncated, false);
    assert.deepEqual([...first.rows, ...second.rows], [...rounds].reverse());
    await assert.rejects(read('manager', { table, from, to, limit: 31 }), { status: 400 });
    await assert.rejects(read('manager', { table, from, to, sort: 'guestEmail' }), { status: 400 });
    assert.equal(rounds.find(r => r.reference === 'ORD-2').breakdown, null);
    assert.equal(rounds.find(r => r.reference === 'UNVERIFIED').state, 'uncertain');
    assert.equal(rounds.find(r => r.reference === 'UNVERIFIED').totalCents, null);
    await db.collection('orders').insertOne({ ...row, _id: new ObjectId() });
    await assert.rejects(read('manager', { reference: 'ORD-1' }), { status: 409 });
    await db.collection('venues').updateOne({ _id: venue }, { $set: { active: false } });
    await assert.rejects(read('manager', {}), { status: 403 });
  } finally { try { await db.dropDatabase(); } finally { await client.close(); } }
});
