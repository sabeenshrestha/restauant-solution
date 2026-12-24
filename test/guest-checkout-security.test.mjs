import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import { admitAssistedCheckoutClaim, admitCheckout, authorizedCheckout, checkoutSource, claimAssistedCheckout } from '../src/server/guest-checkout-security.mjs';
import { receiptDeviceHash, sandboxBillId } from '../src/server/guest-sandbox-receipt.mjs';

const key = 'a'.repeat(64), device = 'b'.repeat(64), other = 'c'.repeat(64), channel = 'T'.repeat(43);
const scope = { venueId: 'restaurant', tableId: 't1' };
const now = new Date();

test('only Vercel-owned source IP in a Preview deployment is trusted', () => {
  const req = new Request('https://example.invalid', { headers: { 'x-forwarded-for': '192.0.2.1', 'x-vercel-forwarded-for': '192.0.2.2' } });
  assert.equal(checkoutSource(req, { VERCEL_ENV: 'preview' }), '192.0.2.2');
  assert.equal(checkoutSource(req, {}), 'shared');
  const spoof = new Request('https://example.invalid', { headers: { 'x-forwarded-for': '192.0.2.1', 'x-vercel-forwarded-for': 'garbage' } });
  assert.equal(checkoutSource(spoof, { VERCEL_ENV: 'preview' }), 'shared');
  assert.equal(checkoutSource(new Request('https://example.invalid'), { VERCEL_ENV: 'preview' }), 'shared');
});

test('bill ownership and single assisted transfer reject copied links, including concurrent claims', { skip: !process.env.STAFF_TEST_MONGO_URI }, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`rs_checkout_access_${randomBytes(5).toString('hex')}`);
  try {
    const rows = db.collection('guestCheckoutTests');
    await rows.insertOne({ _id: sandboxBillId(channel, key), table: scope, receiptDeviceHash: receiptDeviceHash(device) });
    assert.equal(await authorizedCheckout(db, channel, key, undefined), null);
    assert.equal(await authorizedCheckout(db, channel, key, other), null);
    assert.equal(await authorizedCheckout(db, channel, key, device).then(row => row.table.tableId), 't1');
    assert.equal(await claimAssistedCheckout(db, channel, key, other), false);
    const assisted = 'staff-assisted';
    await rows.insertOne({ _id: sandboxBillId(assisted, key), assistedBy: new ObjectId(), table: scope, createdAt: now });
    assert.equal(await authorizedCheckout(db, assisted, key, device), null);
    const claims = await Promise.all([claimAssistedCheckout(db, assisted, key, device, now), claimAssistedCheckout(db, assisted, key, other, now)]);
    assert.equal(claims.filter(Boolean).length, 1);
    const winner = claims[0] ? device : other;
    const loser = claims[0] ? other : device;
    assert.equal(await claimAssistedCheckout(db, assisted, key, winner, now), true);
    assert.equal(await claimAssistedCheckout(db, assisted, key, loser, now), false);
    assert.ok(await authorizedCheckout(db, assisted, key, winner));
    assert.equal(await authorizedCheckout(db, assisted, key, loser), null);
    for (const [otherKey, fields] of [['d'.repeat(64), { startedAt: now }], ['e'.repeat(64), { cancelledAt: now }], ['f'.repeat(64), { createdAt: new Date(now.getTime() - 16*60_000) }]]) {
      await rows.insertOne({ _id: sandboxBillId(assisted, otherKey), assistedBy: new ObjectId(), table: scope, createdAt: now, ...fields });
      assert.equal(await claimAssistedCheckout(db, assisted, otherKey, device, now), false);
    }
  } finally { await db.dropDatabase(); await client.close(); }
});

test('fresh bill churn, parallel workers and source rotation cannot exceed persisted quota; recovery has independent quota', { skip: !process.env.STAFF_TEST_MONGO_URI }, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`rs_checkout_rate_${randomBytes(5).toString('hex')}`);
  const second = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db2 = second.db(db.databaseName);
  try {
    const requests = Array.from({ length: 40 }, (_, i) => admitCheckout(i % 2 ? db : db2, scope, `source-${i}`, 'prepare', undefined, now));
    const results = await Promise.all(requests);
    assert.equal(results.filter(Boolean).length, 24);
    assert.equal(await admitCheckout(db, scope, 'new-source', 'prepare', undefined, now), false);
    assert.equal(await admitCheckout(db, { ...scope, tableId: 't2' }, 'new-source', 'prepare', undefined, now), true);
    assert.equal(await admitCheckout(db, scope, 'new-source', 'prepare', undefined, new Date(now.getTime() + 5*60_000)), true);
    assert.equal(await admitCheckout(db, scope, 'source', 'provider', 'original-bill', now), true);
    const checks = await Promise.all(Array.from({length:35}, () => admitCheckout(db, scope, 'source', 'provider', 'original-bill', now)));
    assert.equal(checks.filter(Boolean).length, 29);
    assert.equal(await admitCheckout(db, scope, 'source', 'provider', 'another-bill', now), true);
    const indexes = await db.collection('guestCheckoutRateLimits').indexes();
    assert.equal(indexes.find(index => index.key.expiresAt === 1).expireAfterSeconds, 0);
    assert.equal(await db.collection('guestCheckoutRateLimits').countDocuments({ expiresAt: { $type: 'date' } }), await db.collection('guestCheckoutRateLimits').countDocuments());
  } finally { await db.dropDatabase(); await client.close(); await second.close(); }
});

test('index or database write failure is not treated as admission', async () => {
  await assert.rejects(admitCheckout({collection: () => ({createIndex: async () => { throw Error('index unavailable'); }})}, scope, 'shared', 'prepare'), /index unavailable/);
  await assert.rejects(admitCheckout({collection: () => ({createIndex: async () => 1, updateOne: async () => { throw Error('write unavailable'); }})}, scope, 'shared', 'prepare'), /write unavailable/);
});

test('source cap spans tables, venue cap spans sources, and different venues stay independent', { skip: !process.env.STAFF_TEST_MONGO_URI }, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`rs_checkout_global_${randomBytes(5).toString('hex')}`);
  try {
    const sourceResults = await Promise.all(Array.from({length: 125}, (_, i) => admitCheckout(db,
      { venueId: 'busy', tableId: `table-${i}` }, 'shared-source', 'prepare', undefined, now)));
    assert.equal(sourceResults.filter(Boolean).length, 120);
    const venueResults = await Promise.all(Array.from({length: 130}, (_, i) => admitCheckout(db,
      { venueId: 'busy', tableId: `other-${i}` }, `different-${i}`, 'prepare', undefined, now)));
    assert.equal(venueResults.filter(Boolean).length, 120);
    assert.equal(await admitCheckout(db, { venueId: 'unrelated', tableId: 'table-1' }, 'shared-source', 'prepare', undefined, now), true);
  } finally { await db.dropDatabase(); await client.close(); }
});

test('assisted claims bound unknown and competing attempts without consuming existing owner or paid-read quota', { skip: !process.env.STAFF_TEST_MONGO_URI }, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`rs_assisted_claim_rate_${randomBytes(5).toString('hex')}`);
  const assisted = 'staff-assisted';
  try {
    await db.collection('guestCheckoutTests').insertOne({ _id: sandboxBillId(assisted, key), assistedBy: new ObjectId(), table: scope, createdAt: now });
    assert.equal(await admitAssistedCheckoutClaim(db, assisted, key, device, scope.venueId, 'source', now), 'claimed');
    const attempts = await Promise.all(Array.from({ length: 130 }, (_, i) => admitAssistedCheckoutClaim(db,
      assisted, i % 2 ? key : randomBytes(32).toString('hex'), other, scope.venueId, 'source', now)));
    assert.equal(attempts.filter(x => x === 'unavailable').length, 119);
    assert.equal(attempts.filter(x => x === 'rate_limited').length, 11);
    assert.equal(await admitAssistedCheckoutClaim(db, assisted, key, device, scope.venueId, 'source', now), 'claimed');
    assert.ok(await authorizedCheckout(db, assisted, key, device));
    assert.equal(await authorizedCheckout(db, assisted, key, other), null);
    assert.equal(await admitCheckout(db, scope, 'source', 'provider', 'separate-bill', now), true);
    const fresh = randomBytes(32).toString('hex');
    await db.collection('guestCheckoutTests').insertOne({ _id: sandboxBillId(assisted, fresh), assistedBy: new ObjectId(), table: scope, createdAt: now });
    assert.equal(await admitAssistedCheckoutClaim(db, assisted, fresh, other, scope.venueId, 'other-source', now), 'claimed');
    assert.equal(await admitAssistedCheckoutClaim(db, assisted, key, other, scope.venueId, 'source', new Date(now.getTime() + 5 * 60_000)), 'unavailable');
  } finally { await db.dropDatabase(); await client.close(); }
});
