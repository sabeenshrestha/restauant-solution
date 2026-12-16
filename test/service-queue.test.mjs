import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import { parseServiceAction, readServiceQueue, applyServiceAction, reportStationHeartbeat, readExpediterOrder } from '../src/server/service-queue.mjs';
import { updateRunnerAssignment } from '../src/server/runner-assignments.mjs';

const payload = (ticket, kind, expectedVersion, quantity, extra = {}) => ({
  actionId: randomUUID(), ticketId: ticket.toHexString(), kind, expectedVersion, quantity, ...extra,
});

test('validates exact bounded action shapes, quantity, revision and runner destination', () => {
  const a = payload(new ObjectId(), 'start', 1, 2);
  assert.deepEqual(parseServiceAction(a), a);
  for (const patch of [{ quantity: 0 }, { quantity: 1.1 }, { quantity: 10000 }, { expectedVersion: -1 },
    { actionId: 'not-an-action' }, { ticketId: 'not-a-ticket' }, { kind: 'serve' }, { unknown: 'field' }, { kind: 'cancel' }]) {
    assert.throws(() => parseServiceAction({ ...a, ...patch }), { status: 400 });
  }
  assert.throws(() => parseServiceAction(null), { status: 400 });
  const valid = { ...a, kind: 'serve', tableId: 't12', assignmentVersion: 0 };
  assert.deepEqual(parseServiceAction(valid), valid);
});

test('paid venue tickets advance partial quantities once and follow the current runner and table', {
  skip: !process.env.STAFF_TEST_MONGO_URI,
}, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`paid_queue_${new ObjectId().toHexString()}`);
  const venue = new ObjectId(), outside = new ObjectId(), table = new ObjectId(), otherTable = new ObjectId();
  const order = new ObjectId(), unpaid = new ObjectId(), outsideOrder = new ObjectId();
  const t = new ObjectId(), unpaidTicket = new ObjectId();
  const now = new Date('2026-12-15T02:00:00Z');
  const paidAt = new Date(now.getTime() - 185000);
  async function identity(subject, role, venueId = venue) {
    const { insertedId: staffId } = await db.collection('staffIdentities').insertOne({ identityIssuer: 'qa', identitySubject: subject });
    const { insertedId: memberId } = await db.collection('memberships').insertOne({ staffId, venueId, role, active: true, version: 1 });
    return { caller: { issuer: 'qa', subject }, memberId };
  }
  try {
    const floors = [{ id: 'up', name: 'Upstairs' }];
    const stations = [{ id: 'grill', name: 'Grill' }];
    await db.collection('venues').insertMany([{ _id: venue, publicId: 'bistro', floors, stations },
      { _id: outside, publicId: 'other', floors, stations }]);
    await db.collection('diningTables').insertMany([{ _id: table, venueId: venue, publicId: 't12', floorId: 'up', label: 'Table 12' },
      { _id: otherTable, venueId: venue, publicId: 't13', floorId: 'up', label: 'Table 13' }]);
    await db.collection('orders').insertMany([
      { _id: order, venueId: venue, publicId: 'o1', reference: 'ORD-QA', paidAt, paymentState: 'paid', tableId: table,
        lines: [{ id: 'line', name: 'Meal deal', note: 'No chilli', modifiers: ['Mild'],
          components: [{ id: 'momo', name: 'Momo' }] }] },
      { _id: unpaid, venueId: venue, paidAt, paymentState: 'pending', tableId: table },
      { _id: outsideOrder, venueId: outside, paidAt, paymentState: 'paid', tableId: table },
    ]);
    const ticket = { venueId: venue, lineId: 'line', componentId: 'momo', stationId: 'grill', purchasedQty: 3,
      version: 0, stages: { sent: 3 } };
    await db.collection('tickets').insertMany([{ ...ticket, _id: t, orderId: order },
      { ...ticket, _id: unpaidTicket, orderId: unpaid }, { ...ticket, orderId: outsideOrder }]);
    const { caller: cook } = await identity('cook', 'cook');
    const { caller: manager } = await identity('manager', 'manager');
    const { caller: runner, memberId } = await identity('runner', 'runner');
    const { caller: otherRunner } = await identity('other-runner', 'runner');
    const { caller: foreign } = await identity('foreign', 'manager', outside);
    const read = actor => readServiceQueue(db, actor, 'bistro', now);
    const write = (actor, data) => applyServiceAction(db, actor, 'bistro', data, now);
    const select = { runnerId: memberId.toHexString(), runnerVersion: 1 };

    await assert.rejects(read(foreign), { status: 403 });
    const initial = await read(cook);
    const view = actor => readExpediterOrder(db, actor, 'bistro', 'ORD-QA', now);
    for (const actor of [cook, runner, foreign]) await assert.rejects(view(actor), { status: 403 });
    await assert.rejects(readExpediterOrder(db, manager, 'bistro', 'not a ref', now), { status: 400 });
    await assert.rejects(readExpediterOrder(db, manager, 'bistro', 'MISSING', now), { status: 404 });
    const otherDish = await db.collection('tickets').insertOne({ ...ticket, orderId: order,
      stationId: 'bar', version: 1, purchasedQty: 1, stages: { served: 1 } });
    const wrongVenueDish = await db.collection('tickets').insertOne({ ...ticket, venueId: outside, orderId: order });
    const exp = await view(manager);
    assert.deepEqual(exp.destination, { floor: 'Upstairs', label: 'Table 12' });
    assert.deepEqual(exp.rows.map(x => [x.stationId, x.quantities.sent, x.quantities.served]), [['bar', 0, 1], ['grill', 3, 0]]);
    assert.equal(exp.rows.some(row => 'note' in row || 'tableId' in row), false);
    await db.collection('tickets').deleteMany({ _id: { $in: [otherDish.insertedId, wrongVenueDish.insertedId] } });
    const clash = await db.collection('orders').insertOne({ venueId: venue, reference: 'ORD-QA', paidAt, paymentState: 'paid' });
    await assert.rejects(view(manager), { status: 409 });
    await db.collection('orders').deleteOne({ _id: clash.insertedId });
    assert.equal(initial.rows.length, 1);
    assert.equal(initial.stations[0].lastSeenAt, undefined);
    assert.equal((await read(manager)).stations[0].lastSeenAt, null);
    const beat = (actor, station = 'grill', time = now) => reportStationHeartbeat(db, actor, 'bistro', station, time);
    for (const actor of [runner, manager, foreign]) await assert.rejects(beat(actor), { status: 403 });
    await assert.rejects(beat(cook, 'other-station'), { status: 404 });
    await assert.rejects(beat(cook, 'bad station'), { status: 400 });
    assert.deepEqual(await beat(cook), { lastSeenAt: now.toISOString() });
    assert.deepEqual(await beat(cook, 'grill', paidAt), { lastSeenAt: now.toISOString() });
    assert.equal(await db.collection('stationPresence').countDocuments({ venueId: venue }), 1);
    assert.equal((await read(manager)).stations[0].lastSeenAt, now.toISOString());
    assert.equal((await read(runner)).stations[0].lastSeenAt, undefined);
    assert.equal((await read(cook)).rows[0].acknowledged, false);
    assert.equal((await read(cook)).rows[0].version, 0);
    assert.deepEqual(initial.rows[0].destination, { id: 't12', floor: 'Upstairs', label: 'Table 12', assignmentVersion: 0 });
    assert.equal(initial.rows[0].name, 'Momo');
    assert.deepEqual(initial.rows[0].modifiers, ['Mild']);
    assert.equal(initial.rows[0].note, 'No chilli');
    assert.equal(initial.rows[0].overdue, true);
    assert.equal(initial.acknowledgementWarningMinutes, 2);
    const readAt = milliseconds => readServiceQueue(db, manager, 'bistro', new Date(paidAt.getTime() + milliseconds));
    assert.equal((await readAt(119999)).rows[0].overdue, false);
    assert.equal((await readAt(120000)).rows[0].overdue, true);
    await db.collection('venues').updateOne({ _id: venue }, { $set: { acknowledgementWarningMinutes: 5 } });
    assert.equal((await readAt(299999)).rows[0].overdue, false);
    const five = await readAt(300000);
    assert.equal(five.acknowledgementWarningMinutes, 5);
    assert.equal(five.rows[0].overdue, true);
    await assert.rejects(write(cook, payload(unpaidTicket, 'acknowledge', 0, 0)), { status: 409 });
    await assert.rejects(write(manager, payload(t, 'acknowledge', 0, 0)), { status: 403 });
    await assert.rejects(write(cook, payload(t, 'start', 0, 1)), { status: 409 });

    const ack = payload(t, 'acknowledge', 0, 0);
    assert.deepEqual(await write(cook, ack), { version: 1, replayed: false });
    assert.deepEqual(await write(cook, ack), { version: 1, replayed: true });
    await assert.rejects(write(cook, { ...ack, expectedVersion: 1 }), { status: 409 });
    assert.equal((await readAt(400000)).rows[0].overdue, false);
    assert.equal((await readAt(400000)).rows[0].acknowledgedAt, now.toISOString());
    assert.equal((await write(cook, payload(t, 'start', 1, 3))).version, 2);

    const ready = await Promise.allSettled([write(cook, payload(t, 'ready', 2, 1)), write(cook, payload(t, 'ready', 2, 1))]);
    assert.equal(ready.filter(x => x.status === 'fulfilled').length, 1);
    assert.equal(ready.find(x => x.status === 'rejected').reason.status, 409);
    let row = (await read(runner)).rows[0];
    assert.equal(row.assignment, 'unassigned');
    assert.ok(Number.isSafeInteger(row.ticketNumber) && row.ticketNumber > 0);
    assert.deepEqual(await db.collection('serviceActions').distinct('ticketNumber', { ticketId: t }), [row.ticketNumber]);
    assert.deepEqual(row.modifiers, []);
    assert.equal(row.note, '');
    assert.deepEqual(row.quantities, { awaitingDispatch: 0, sent: 0, preparing: 2, ready: 1, served: 0, cancelled: 0 });

    await updateRunnerAssignment(db, manager, 'bistro', 't12', select, 0);
    assert.equal((await read(runner)).rows[0].assignment, 'mine');
    assert.equal((await read(otherRunner)).rows[0].assignment, 'assigned');
    const delivery = payload(t, 'serve', 3, 1, { tableId: 't12', assignmentVersion: 1 });
    await assert.rejects(write(otherRunner, delivery), { status: 403 });
    await assert.rejects(write(runner, { ...delivery, assignmentVersion: 0 }), { status: 409 });
    await db.collection('orders').updateOne({ _id: order }, { $set: { tableId: otherTable } });
    await assert.rejects(write(runner, delivery), { status: 409 });
    const updated = payload(t, 'serve', 3, 1, { tableId: 't13', assignmentVersion: 0 });
    assert.equal((await write(runner, updated)).version, 4);
    row = (await read(runner)).rows[0];
    assert.equal(row.destination.label, 'Table 13');
    assert.equal(row.quantities.served, 1);
    assert.equal(row.quantities.preparing, 2);
    assert.equal(await db.collection('serviceActions').countDocuments(), 4);

    // Exactly 240 active tickets share a timestamp. The only ready dish is next.
    const batch = Array.from({ length: 240 }, (_, i) => ({ ...ticket, _id: new ObjectId(),
      orderId: order, stages: i === 239 ? { ready: 3 } : { sent: 3 } }));
    await db.collection('tickets').insertMany(batch);
    const pages = [];
    for (const actor of [runner, manager, cook]) {
      const page = await read(actor);
      assert.equal(page.rows.length, 240);
      assert.equal(page.truncated, true);
      assert.ok(page.nextCursor);
      assert.ok(page.rows.every(item => !item.quantities.ready));
      pages.push([actor, page.nextCursor]);
    }
    // Removing an earlier row must not shift the ready ticket past the cursor.
    await db.collection('tickets').deleteOne({ _id: batch[0]._id });
    for (const [actor, cursor] of pages) {
      const page = await readServiceQueue(db, actor, 'bistro', now, cursor);
      assert.equal(page.truncated, false);
      assert.equal(page.nextCursor, undefined);
      assert.equal(page.rows.length, 1);
      assert.equal(page.rows[0].ticketId, batch[239]._id.toHexString());
      assert.equal(page.rows[0].quantities.ready, 3);
    }
    await assert.rejects(readServiceQueue(db, foreign, 'bistro', now, pages[0][1]), { status: 403 });
    await assert.rejects(readServiceQueue(db, runner, 'bistro', now, 'invalid'), { status: 400 });
    assert.equal((await read(runner)).truncated, false);
    await db.collection('venues').updateOne({ _id: venue }, { $set: { active: false } });
    await assert.rejects(read(cook), { status: 403 });
    await assert.rejects(write(cook, payload(t, 'ready', 4, 1)), { status: 403 });
  } finally {
    try { await db.dropDatabase(); } finally { await client.close(); }
  }
});
