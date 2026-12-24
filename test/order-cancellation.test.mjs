import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import { cancelUnserved, parseCancellation, readOrderCancellation } from '../src/server/order-cancellation.mjs';
import { applyServiceAction, readServiceQueue } from '../src/server/service-queue.mjs';
import { readVenueAudit } from '../src/server/venue-audit.mjs';

test('rejects served or cancelled stages, invalid quantities, unknown reasons and malformed keys', () => {
  const order = new ObjectId().toHexString(), key = randomUUID();
  const input = { ticketId: new ObjectId().toHexString(), sourceStage: 'ready', quantity: 1, expectedVersion: 0, reason: 'guest' };
  assert.equal(parseCancellation(order, key, { ...input, note: ' trim ' }).note, 'trim');
  for (const patch of [{ sourceStage: 'served' }, { sourceStage: 'cancelled' }, { quantity: 0 }, { quantity: 2.5 },
    { expectedVersion: -1 }, { reason: '__proto__' }, { note: 'a'.repeat(251) }, { note: 'a\nb' }, { refundAmount: 900 }])
    assert.throws(() => parseCancellation(order, key, { ...input, ...patch }), { status: 400 });
  assert.throws(() => parseCancellation(order, 'bad', input), { status: 400 });
});

test('commits only the chosen paid quantity, creates no refund, and serializes delivery and stale cancellation', {
  skip: !process.env.STAFF_TEST_MONGO_URI,
}, async () => {
  const c = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = c.db(`s30_${new ObjectId()}`);
  const venue = new ObjectId(), outside = new ObjectId(), table = new ObjectId();
  const deal = new ObjectId(), bar = new ObjectId(), grill = new ObjectId();
  const plain = new ObjectId(), race = new ObjectId(), missing = new ObjectId(), missingTicket = new ObjectId();
  const now = new Date('2026-12-16T01:50:00Z');
  const actors = {};
  try {
    await db.collection('venues').insertMany([{ _id: venue, publicId: 'bistro', floors: [{ id: 'up', name: 'Upstairs' }],
      stations: [{ id: 'grill', name: 'Grill' }, { id: 'bar', name: 'Bar' }] }, { _id: outside, publicId: 'outside' }]);
    await db.collection('diningTables').insertOne({ _id: table, venueId: venue, publicId: 'table-12', floorId: 'up', label: 'Table 12' });
    for (const [subject, role, venueId] of [['manager','manager',venue], ['admin','super_admin',venue],
      ['cook','cook',venue], ['runner','runner',venue], ['outsider','manager',outside]]) {
      const { insertedId: staffId } = await db.collection('staffIdentities').insertOne({ identityIssuer: 'qa', identitySubject: subject });
      await db.collection('memberships').insertOne({ staffId, venueId, role, active: true });
      actors[subject] = { issuer: 'qa', subject };
    }
    const order = { venueId: venue, tableId: table, paymentState: 'paid', paidAt: now, currency: 'AUD' };
    await db.collection('orders').insertMany([
      { ...order, _id: deal, reference: 'QA-DEAL', totalCents: 5000, lines: [{ id: 'meal', kind: 'deal',
        name: 'Burger & Drink Deal', quantity: 2, unitPriceCents: 2500, totalCents: 5000, components: [
          { id: 'burger', name: 'Burger', quantity: 1, shareCents: 2000 },
          { id: 'lager', name: 'Lager', quantity: 1, shareCents: 500 },
        ] }] },
      { ...order, _id: plain, reference: 'QA-RACE', totalCents: 1800, lines: [{ id: 'meal', name: 'Momo',
        quantity: 1, unitPriceCents: 1800, totalCents: 1800, components: [{ id: 'burger', name: 'Momo' }] }] },
      { ...order, _id: missing, reference: 'QA-UNKNOWN', lines: [] },
    ]);
    const t = { venueId: venue, lineId: 'meal', componentId: 'burger', stationId: 'grill', purchasedQty: 1, version: 0, stages: { ready: 1 } };
    await db.collection('tickets').insertMany([
      { ...t, _id: grill, orderId: deal, purchasedQty: 2, stages: { preparing: 2 } },
      { ...t, _id: bar, orderId: deal, componentId: 'lager', stationId: 'bar', purchasedQty: 2, stages: { ready: 1, served: 1 } },
      { ...t, _id: race, orderId: plain }, { ...t, _id: missingTicket, orderId: missing },
    ]);
    const read = (actor, ref = 'QA-DEAL') => readOrderCancellation(db, actors[actor], 'bistro', ref);
    const input = { ticketId: bar.toHexString(), expectedVersion: 0, quantity: 1, sourceStage: 'ready', reason: 'guest', note: 'Kitchen context' };
    const key = randomUUID();
    const write = (actor, options = input, token = key, oid = deal) =>
      cancelUnserved(db, actors[actor], 'bistro', oid.toHexString(), token, options, now);
    for (const actor of ['cook','runner','outsider']) {
      await assert.rejects(read(actor), { status: 403 });
      await assert.rejects(write(actor), { status: 403 });
    }
    const before = await read('manager');
    assert.equal(before.items.find(item => item.id === input.ticketId).unitCents, 500);
    assert.equal(before.items.find(item => item.id === input.ticketId).deal, 'Burger & Drink Deal');
    await assert.rejects(write('manager', { ...input, quantity: 2 }, randomUUID()), { status: 409 });
    const done = await write('manager');
    assert.equal(done.suggestedCents, 500);
    assert.equal(done.refundState, 'awaiting_decision');
    assert.deepEqual(await write('manager'), { ...done, replayed: true });
    await assert.rejects(write('manager', { ...input, reason: 'delay' }), { status: 409 });
    await assert.rejects(write('admin'), { status: 409 });
    await assert.rejects(write('manager', input, randomUUID()), { status: 409 });
    const after = await read('manager');
    assert.deepEqual(after.items.find(item => item.id === input.ticketId).quantities,
      { awaitingDispatch: 0, sent: 0, preparing: 0, ready: 0, served: 1, cancelled: 1 });
    assert.equal(after.items.find(item => item.id === grill.toHexString()).quantities.preparing, 2);
    assert.ok(!(await readServiceQueue(db, actors.runner, 'bistro', now)).rows.some(row => row.ticketId === input.ticketId));
    assert.equal(await db.collection('refundDecisions').countDocuments({ venueId: venue, state: 'awaiting_decision' }), 1);
    assert.equal(await db.collection('refunds').countDocuments(), 0);
    assert.equal(await db.collection('jobs').countDocuments(), 0);
    const audit = await readVenueAudit(db, actors.manager, 'bistro', { category: 'cancellations' });
    assert.equal(audit.events.length, 1);
    assert.match(JSON.stringify(audit), /Guest changed mind/);
    assert.doesNotMatch(JSON.stringify(audit), /Kitchen context/);

    // QUE-02: awaiting a refund decision must not keep a cancelled main outstanding.
    const mainsOrder = new ObjectId(), mainsTicket = new ObjectId();
    await db.collection('orders').insertOne({ ...order, _id: mainsOrder, reference: 'QA-S26', totalCents: 5400,
      lines: [{ id: 'meal', name: 'Main', quantity: 3, unitPriceCents: 1800, totalCents: 5400,
        components: [{ id: 'burger', name: 'Main' }] }] });
    await db.collection('tickets').insertOne({ ...t, _id: mainsTicket, orderId: mainsOrder,
      purchasedQty: 3, stages: { ready: 2, preparing: 1 } });
    await applyServiceAction(db, actors.runner, 'bistro', {
      actionId: randomUUID(), ticketId: mainsTicket.toHexString(), expectedVersion: 0,
      quantity: 1, kind: 'serve', tableId: 'table-12', assignmentVersion: 0,
    }, now);
    const queued = () => readServiceQueue(db, actors.manager, 'bistro', now).then(queue =>
      queue.rows.filter(row => row.reference === 'QA-S26'));
    assert.deepEqual((await queued()).map(row => row.quantities), [
      { awaitingDispatch: 0, sent: 0, preparing: 1, ready: 1, served: 1, cancelled: 0 },
    ]);
    const cancelledMain = await write('manager', {
      ...input, ticketId: mainsTicket.toHexString(), expectedVersion: 1,
    }, randomUUID(), mainsOrder);
    assert.equal(cancelledMain.refundState, 'awaiting_decision');
    assert.deepEqual((await queued()).map(row => row.quantities), [
      { awaitingDispatch: 0, sent: 0, preparing: 1, ready: 0, served: 1, cancelled: 1 },
    ]);
    assert.equal(await db.collection('refundDecisions').countDocuments({ venueId: venue, orderId: mainsOrder,
      state: 'awaiting_decision' }), 1);
    assert.equal(await db.collection('refunds').countDocuments(), 0);

    const sample = { ...input, ticketId: race.toHexString() };
    const served = { actionId: randomUUID(), ticketId: sample.ticketId, expectedVersion: 0,
      quantity: 1, kind: 'serve', tableId: 'table-12', assignmentVersion: 0 };
    const result = await Promise.allSettled([write('manager', sample, randomUUID(), plain),
      applyServiceAction(db, actors.runner, 'bistro', served, now)]);
    assert.equal(result.filter(row => row.status === 'fulfilled').length, 1);
    assert.equal(result.find(row => row.status === 'rejected').reason.status, 409);
    const raceRow = await db.collection('tickets').findOne({ _id: race });
    assert.equal((raceRow.stages.served ?? 0) + (raceRow.stages.cancelled ?? 0), 1);
    assert.equal(raceRow.stages.ready, 0);
    const unknown = await write('admin', { ...input, ticketId: missingTicket.toHexString() }, randomUUID(), missing);
    assert.equal(unknown.suggestedCents, null);
    await db.collection('venues').updateOne({ _id: venue }, { $set: { active: false } });
    await assert.rejects(write('manager'), { status: 403 });
  } finally { try { await db.dropDatabase(); } finally { await c.close(); } }
});
