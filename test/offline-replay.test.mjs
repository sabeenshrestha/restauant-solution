import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import { replayOfflineActions, parseReplay } from '../src/server/offline-replay.mjs';
import { applyServiceAction } from '../src/server/service-queue.mjs';
import { cancelUnserved } from '../src/server/order-cancellation.mjs';

const now = new Date('2026-12-16T02:10:00.000Z');
const envelope = (ticket, kind, expectedVersion, quantity, prev, location = {}) => ({
  body: { actionId: randomUUID(), ticketId: ticket.toHexString(), kind, expectedVersion, quantity, ...location },
  occurredAt: new Date(now.getTime()-120000).toISOString(), ...(prev && { dependsOn: prev.body.actionId }),
});
const batch = (...actions) => ({ deviceId: randomUUID(), actions });
test('rejects batches that cannot be scoped, deduplicated, or replayed within the supported age', () => {
  const ready = envelope(new ObjectId(), 'ready', 3, 1);
  assert.deepEqual(parseReplay(batch(ready), now).map(x => x.body), [ready.body]);
  for (const input of [batch(), batch(ready, ready), { ...batch(ready), deviceId: 'bad' },
    batch({ ...ready, occurredAt: 'bad' }), batch({ ...ready, occurredAt: '2026-12-01T00:00:00.000Z' }),
    batch({ ...ready, dependsOn: ready.body.actionId }), batch({ ...ready, kind: 'refund' })])
    assert.throws(() => parseReplay(input, now), { status: 400 });
});

test('replays original staff actions once and records blocked dependencies beside a real cancellation', {
  skip: !process.env.STAFF_TEST_MONGO_URI,
}, async () => {
  const c = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = c.db(`s24_${new ObjectId()}`);
  const venue = new ObjectId(), foreign = new ObjectId(), table = new ObjectId(), order = new ObjectId();
  const cookTicket = new ObjectId(), deliveredTicket = new ObjectId(), cancelledTicket = new ObjectId();
  const actors = {};
  try {
    await db.collection('venues').insertMany([{ _id: venue, publicId: 'qa', floors: [{ id: 'up', name: 'Upstairs' }],
      stations: [{ id: 'grill', name: 'Grill' }] }, { _id: foreign, publicId: 'other' }]);
    await db.collection('diningTables').insertOne({ _id: table, venueId: venue, publicId: 't12', floorId: 'up', label: 'Table 12' });
    await db.collection('orders').insertOne({ _id: order, venueId: venue, tableId: table, paidAt: now,
      paymentState: 'paid', reference: 'ORD-OFFLINE', publicId: 'order' });
    for (const [subject,role,venueId] of [['cook','cook',venue], ['otherCook','cook',venue], ['runner','runner',venue],
      ['outsider','runner',foreign], ['manager','manager',venue]]) {
      const { insertedId: staffId } = await db.collection('staffIdentities').insertOne({ identityIssuer: 'qa', identitySubject: subject });
      await db.collection('memberships').insertOne({ venueId, staffId, role, active: true });
      actors[subject] = { issuer: 'qa', subject, staffId };
    }
    const base = { venueId: venue, orderId: order, stationId: 'grill', lineId: 'momo', componentId: 'momo', version: 0, purchasedQty: 2 };
    await db.collection('tickets').insertMany([
      { ...base, _id: cookTicket, stages: { sent: 2 } }, { ...base, _id: deliveredTicket, stages: { ready: 2 } },
      { ...base, _id: cancelledTicket, purchasedQty: 1, stages: { ready: 1 } },
    ]);
    const submit = (actor, reports) => replayOfflineActions(db, actors[actor], 'qa', reports, now);
    const a = envelope(cookTicket, 'acknowledge', 0, 0), b = envelope(cookTicket, 'start', 1, 2, a);
    const r = envelope(cookTicket, 'ready', 2, 1, b);
    const cookBatch = batch(a,b,r);
    assert.deepEqual((await submit('cook', cookBatch)).results.map(x => x.status), ['applied','applied','applied']);
    assert.deepEqual(await submit('cook', cookBatch), await submit('cook', cookBatch));
    assert.equal(await db.collection('serviceActions').countDocuments({ ticketId: cookTicket }), 3);
    assert.deepEqual((await submit('otherCook', cookBatch)).results.map(x => x.status), ['blocked','blocked','blocked']);

    const location = { tableId: 't12', assignmentVersion: 0 };
    const offlineServe = envelope(cancelledTicket, 'serve', 0, 1, undefined, location);
    const follow = envelope(cancelledTicket, 'serve', 1, 1, offlineServe, location);
    const unrelated = envelope(deliveredTicket, 'serve', 0, 1, undefined, location);
    await cancelUnserved(db, actors.manager, 'qa', order.toHexString(), randomUUID(), {
      ticketId: cancelledTicket.toHexString(), expectedVersion: 0, quantity: 1, sourceStage: 'ready', reason: 'guest',
    }, now);
    const runnerBatch = batch(offlineServe, follow, unrelated);
    assert.deepEqual((await submit('outsider', runnerBatch)).results.map(x => x.status), ['blocked','blocked','blocked']);
    const result = await submit('runner', runnerBatch);
    assert.deepEqual(result.results.map(x => x.status), ['conflict','blocked','applied']);
    assert.deepEqual(await submit('runner', runnerBatch), result);
    const conflict = await db.collection('syncConflicts').findOne({ _id: result.results[0].conflictId });
    const check = { deviceId: runnerBatch.deviceId, conflictIds: [conflict._id, result.results[1].conflictId] };
    assert.deepEqual((await submit('runner', check)).resolvedIds, []);
    await db.collection('syncConflicts').updateOne({ _id: conflict._id }, { $set: { state: 'resolved' } });
    assert.deepEqual((await submit('runner', check)).resolvedIds, [conflict._id]);
    assert.deepEqual((await submit('runner', { ...check, deviceId: randomUUID() })).resolvedIds, []);
    assert.deepEqual((await submit('cook', check)).resolvedIds, []);
    await assert.rejects(submit('outsider', check), { status: 403 });
    await assert.rejects(submit('runner', { ...check, conflictIds: Array(81).fill(conflict._id) }), { status: 400 });
    assert.ok(conflict.originalActorId.equals(actors.runner.staffId));
    assert.equal(conflict.reportedFacts.quantity, 1);
    assert.equal(conflict.observedFacts.quantities.cancelled, 1);
    assert.equal(conflict.observedFacts.quantities.served, 0);
    assert.equal(await db.collection('syncConflicts').countDocuments({ venueId: venue }), 2);
    assert.equal((await db.collection('tickets').findOne({ _id: deliveredTicket })).stages.served, 1);
    await assert.rejects(applyServiceAction(db, actors.runner, 'qa', offlineServe.body, now), { status: 409 });
    await db.collection('memberships').updateOne({ staffId: actors.runner.staffId }, { $set: { active: false } });
    assert.equal((await submit('runner', batch(envelope(deliveredTicket, 'serve', 1, 1, undefined, location)))).results[0].status, 'blocked');
  } finally { try { await db.dropDatabase(); } finally { await c.close(); } }
});
