import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import { readSandboxFoodProgress, summarizeFoodProgress } from '../src/server/guest-food-progress.mjs';
import { sandboxBillId } from '../src/server/guest-sandbox-receipt.mjs';
import { applyServiceAction } from '../src/server/service-queue.mjs';

const portion = (stages, purchasedQty = 1) => ({ stages, purchasedQty });

test('food progress requires the whole order, excludes cancelled portions, and fails closed on bad data', () => {
  assert.equal(summarizeFoodProgress([portion({ sent: 1 })]), 'sent');
  assert.equal(summarizeFoodProgress([portion({ sent: 1 }), portion({ ready: 1 })]), 'preparing');
  assert.equal(summarizeFoodProgress([portion({ preparing: 1 }), portion({ ready: 1 })]), 'preparing');
  assert.equal(summarizeFoodProgress([portion({ cancelled: 1 }), portion({ served: 1 })]), 'ready');
  assert.equal(summarizeFoodProgress([portion({ ready: 1 }), portion({ awaitingDispatch: 1 })]), null);
  assert.equal(summarizeFoodProgress([portion({ cancelled: 1 })]), 'cancelled');
  assert.equal(summarizeFoodProgress([portion({ ready: 1 }, 2)]), null);
  assert.equal(summarizeFoodProgress([portion({ ready: 2, sent: -1 })]), null);
  assert.equal(summarizeFoodProgress([]), null);
});

test('paid guest and assisted bills follow the real Cook actions without exposing another order',
  { skip: !process.env.STAFF_TEST_MONGO_URI }, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`guest_progress_${randomBytes(6).toString('hex')}`);
  const venueId = new ObjectId(), orderId = new ObjectId(), tableId = new ObjectId(), cookId = new ObjectId();
  const token = 'A'.repeat(43), key = 'b'.repeat(64), assisted = 'staff-assisted', venue = 'test-venue';
  const now = new Date(), reference = 'ORD-FOOD1234', identity = { issuer: 'qa', subject: 'cook' };
  const lines = [{ id: 'line-0', name: 'Plain Naan', quantity: 1, components: [{ id: 'dish', name: 'Plain Naan', stationId: 'kitchen', quantity: 1 }] }];
  try {
    await db.collection('venues').insertOne({ _id: venueId, publicId: venue, active: true, name: 'Test',
      floors: [{ id: 'floor', name: 'Ground' }], stations: [{ id: 'kitchen', type: 'kitchen' }] });
    await db.collection('diningTables').insertOne({ _id: tableId, venueId, publicId: 'table', label: 'Lhotse', floorId: 'floor' });
    await db.collection('staffIdentities').insertOne({ _id: cookId, identityIssuer: identity.issuer, identitySubject: identity.subject });
    await db.collection('memberships').insertOne({ venueId, staffId: cookId, active: true, role: 'cook', version: 1 });
    const baseBill = { reference, paidConfirmedAt: now, dispatchState: 'sent',
      dispatchSnapshot: { orderId, venueId, venuePublicId: venue, lines } };
    await db.collection('guestCheckoutTests').insertMany([token, assisted].map(channel => ({
      ...baseBill, _id: sandboxBillId(channel, key),
    })));
    await db.collection('orders').insertOne({ _id: orderId, venueId, reference, tableId, sandboxTest: true,
      paymentState: 'paid', paidAt: now, lines });
    const { insertedId: ticketId } = await db.collection('tickets').insertOne({ venueId, orderId,
      lineId: 'line-0', componentId: 'dish', stationId: 'kitchen', purchasedQty: 1, version: 0, stages: { sent: 1 } });
    // A different order at the same table must not make this order Ready.
    await db.collection('tickets').insertOne({ venueId, orderId: new ObjectId(), purchasedQty: 1, stages: { ready: 1 } });
    const read = channel => readSandboxFoodProgress(db, channel, key, venue);
    const action = (kind, expectedVersion, quantity) => applyServiceAction(db, identity, venue,
      { ticketId: ticketId.toHexString(), actionId: randomUUID(), kind, expectedVersion, quantity }, now);
    assert.equal(await read(token), 'sent');
    assert.equal(await read(assisted), 'sent');
    assert.equal(await read('C'.repeat(43)), null);
    assert.equal(await readSandboxFoodProgress(db, token, 'd'.repeat(64), venue), null);
    assert.equal(await readSandboxFoodProgress(db, token, key, 'other-venue'), null);
    assert.equal((await action('acknowledge', 0, 0)).version, 1);
    assert.equal(await read(token), 'sent');
    assert.equal((await action('start', 1, 1)).version, 2);
    assert.equal(await read(token), 'preparing');
    assert.equal((await action('ready', 2, 1)).version, 3);
    assert.equal(await read(token), 'ready');
    assert.equal(await read(assisted), 'ready');
    await db.collection('guestCheckoutTests').updateOne({ _id: sandboxBillId(token, key) }, { $unset: { paidConfirmedAt: 1 } });
    assert.equal(await read(token), null);
    await db.collection('orders').updateOne({ _id: orderId }, { $set: { sandboxTest: false } });
    assert.equal(await read(assisted), null);
  } finally {
    await db.dropDatabase();
    await client.close();
  }
});
