import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import { applyServiceAction, readOrderTransfer, readServiceQueue, transferOrder } from '../src/server/service-queue.mjs';
import { readVenueAudit } from '../src/server/venue-audit.mjs';
import { updateRunnerAssignment } from '../src/server/runner-assignments.mjs';

test('rejects invalid transfer payloads and same-table movement before DB access', async () => {
  const from = new ObjectId().toHexString(), to = new ObjectId().toHexString();
  const valid = { from, to, version: 0, settingsVersion: 0 };
  for (const body of [null, { ...valid, to: from }, { ...valid, version: -1 }, { ...valid, settingsVersion: '0' },
    { ...valid, from: 'table-12' }, { ...valid, unknown: true }])
    await assert.rejects(transferOrder(null, null, 'qa', from, body), { status: 400 });
  await assert.rejects(transferOrder(null, null, 'qa', 'bad', valid), { status: 400 });
});

test('moves exactly one order and rejects stale confirmation and delivery controls', {
  skip: !process.env.STAFF_TEST_MONGO_URI,
}, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`order_transfer_${new ObjectId()}`);
  const venue = new ObjectId(), other = new ObjectId();
  const from = new ObjectId(), to = new ObjectId(), foreignTable = new ObjectId(), retired = new ObjectId();
  const order = new ObjectId(), sibling = new ObjectId(), pending = new ObjectId(), complete = new ObjectId();
  const ticket = new ObjectId();
  const now = new Date('2026-12-16T01:00:00Z');
  const floors = [{ id: 'up', name: 'Upstairs' }, { id: 'ground', name: 'Ground' }];
  const stations = [{ id: 'kitchen', name: 'Kitchen' }, { id: 'bar', name: 'Bar' }];
  const actors = {};
  try {
    await db.collection('venues').insertMany([{ _id: venue, publicId: 'qa', floors, stations, settingsVersion: 2 },
      { _id: other, publicId: 'outside', floors, stations }]);
    await db.collection('diningTables').insertMany([
      { _id: from, venueId: venue, label: 'Table 12', publicId: 't12', floorId: 'up' },
      { _id: to, venueId: venue, label: 'Table 12', publicId: 't14', floorId: 'ground' },
      { _id: foreignTable, venueId: other, label: 'Other table', floorId: 'ground' },
      { _id: retired, venueId: venue, label: 'Retired', floorId: 'ground', active: false },
    ]);
    for (const [subject, role] of Object.entries({ manager: 'manager', admin: 'super_admin', cook: 'cook',
      runner: 'runner', runnerTwo: 'runner', outsider: 'manager' })) {
      const { insertedId: staffId } = await db.collection('staffIdentities').insertOne({ identityIssuer: 'qa', identitySubject: subject });
      const { insertedId: membership } = await db.collection('memberships').insertOne({
        staffId, venueId: subject === 'outsider' ? other : venue, active: true, role, version: 0,
      });
      actors[subject] = { caller: { issuer: 'qa', subject }, membership };
    }
    const initial = { venueId: venue, tableId: from, paymentState: 'paid', paidAt: now, totalCents: 1800,
      lines: [{ id: 'dish', name: 'Momo', note: 'No chilli', components: [{ id: 'portion', name: 'Vegetable momo' }] }] };
    await db.collection('orders').insertMany([
      { ...initial, _id: order, reference: 'QA-MOVE', publicId: 'move-1' },
      { ...initial, _id: sibling, reference: 'QA-STAYS', publicId: 'stay-1' },
      { ...initial, _id: pending, reference: 'QA-PENDING', paymentState: 'pending' },
      { ...initial, _id: complete, reference: 'QA-DONE' },
    ]);
    const row = { venueId: venue, lineId: 'dish', componentId: 'portion', stationId: 'kitchen',
      version: 0, purchasedQty: 2, stages: { ready: 1, served: 1 } };
    await db.collection('tickets').insertMany([
      { ...row, _id: ticket, orderId: order },
      { ...row, stationId: 'bar', orderId: order, stages: { preparing: 2 } },
      { ...row, orderId: sibling },
      { ...row, orderId: complete, stages: { served: 2 } },
    ]);
    const { manager, admin, cook, runner, runnerTwo, outsider } = actors;
    const read = (actor, reference = 'QA-MOVE') => readOrderTransfer(db, actor.caller, 'qa', reference);
    const write = (actor, body, orderId = order) => transferOrder(db, actor.caller, 'qa', orderId.toHexString(), body, now);
    const queue = actor => readServiceQueue(db, actor.caller, 'qa', now);
    const payload = { from: from.toHexString(), to: to.toHexString(), version: 0, settingsVersion: 2 };

    for (const actor of [cook, runner, outsider]) {
      await assert.rejects(read(actor), { status: 403 });
      await assert.rejects(write(actor, payload), { status: 403 });
    }
    const selected = await read(manager);
    assert.equal(selected.current.floor, 'Upstairs');
    assert.deepEqual([...selected.otherReferences].sort(), ['QA-DONE', 'QA-STAYS']);
    assert.deepEqual(selected.destinations.map(x => x.id), [payload.to]);
    assert.equal(selected.items.length, 2);
    assert.equal(selected.items.some(x => 'note' in x), false);
    await assert.rejects(read(manager, 'QA-PENDING'), { status: 404 });
    await assert.rejects(read(manager, 'QA-DONE'), { status: 409 });
    await assert.rejects(write(manager, payload, pending), { status: 404 });
    await assert.rejects(write(manager, payload, complete), { status: 409 });
    for (const patch of [{ settingsVersion: 1 }, { to: retired.toHexString() }, { to: foreignTable.toHexString() }])
      await assert.rejects(write(manager, { ...payload, ...patch }), { status: 409 });

    await updateRunnerAssignment(db, manager.caller, 'qa', 't12',
      { runnerId: runner.membership.toHexString(), runnerVersion: 0 }, 0);
    await updateRunnerAssignment(db, manager.caller, 'qa', 't14',
      { runnerId: runnerTwo.membership.toHexString(), runnerVersion: 0 }, 0);
    const oldDelivery = { actionId: randomUUID(), ticketId: ticket.toHexString(), kind: 'serve',
      tableId: 't12', assignmentVersion: 1, quantity: 1, expectedVersion: 0 };
    const results = await Promise.allSettled([write(manager, payload), write(admin, payload)]);
    assert.equal(results.filter(x => x.status === 'fulfilled').length, 1);
    assert.equal(results.find(x => x.status === 'rejected').reason.status, 409);
    for (const actor of [manager, cook, runner]) {
      const view = (await queue(actor)).rows;
      assert.ok(view.some(x => x.reference === 'QA-STAYS' && x.destination.id === 't12'));
      const moved = view.filter(x => x.reference === 'QA-MOVE');
      assert.equal(moved.length, 2);
      assert.ok(moved.every(x => x.destination.id === 't14' && x.version === 1));
    }
    assert.equal((await queue(runner)).rows.find(x => x.reference === 'QA-MOVE').assignment, 'assigned');
    assert.equal((await queue(runnerTwo)).rows.find(x => x.reference === 'QA-MOVE').assignment, 'mine');
    await assert.rejects(applyServiceAction(db, runner.caller, 'qa', { ...oldDelivery, expectedVersion: 1 }, now), { status: 409 });
    const updated = await db.collection('orders').findOne({ _id: order });
    assert.ok(updated.originalTableId.equals(from));
    assert.equal(updated.originalTableLocation.floor, 'Upstairs');
    assert.equal(updated.paymentState, 'paid');
    assert.equal(updated.paidAt.getTime(), now.getTime());
    assert.equal(updated.totalCents, 1800);
    assert.deepEqual(updated.lines, initial.lines);
    assert.deepEqual((await db.collection('tickets').findOne({ _id: ticket })).stages, row.stages);
    assert.equal(await db.collection('auditEvents').countDocuments({ action: 'order-transferred' }), 1);
    const audit = await readVenueAudit(db, manager.caller, 'qa', { category: 'orders' });
    assert.equal(audit.events[0].action, 'Order transferred');
    assert.equal(audit.events[0].changes[0].after, 'QA-MOVE');
    assert.match(audit.events[0].changes[1].before, /Upstairs · Table 12/);
    assert.match(audit.events[0].changes[1].after, /Ground · Table 12/);

    // An old action remains stale even after a round trip to the same table.
    await write(admin, { ...payload, from: payload.to, to: payload.from, version: 1 });
    assert.equal((await read(manager)).original.floor, 'Upstairs');
    await assert.rejects(write(manager, payload), { status: 409 });
    await assert.rejects(applyServiceAction(db, runner.caller, 'qa', oldDelivery, now), { status: 409 });
    await db.collection('venues').updateOne({ _id: venue }, { $set: { active: false } });
    await assert.rejects(write(manager, { ...payload, version: 2 }), { status: 403 });
  } finally {
    try { await db.dropDatabase(); } finally { await client.close(); }
  }
});
