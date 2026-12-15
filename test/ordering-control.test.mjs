import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import { guestServiceStatus, orderingAvailability, readOrderingControl, serviceAvailability,
  updateOrderingControl } from '../src/server/ordering-control.mjs';
import { readVenueAudit } from '../src/server/venue-audit.mjs';

test('venue-local ordering opens and closes precisely, accounting for split shifts, overnight service and DST', () => {
  const hours = [
    { day: 6, opensAt: '22:00', closesAt: '02:00' },
    { day: 0, opensAt: '11:00', closesAt: '15:00' },
    { day: 0, opensAt: '17:00', closesAt: '22:00' },
  ];
  const zone = 'Australia/Sydney';
  const status = time => serviceAvailability(hours, zone, new Date(time));
  assert.equal(status('2026-12-13T14:59:00Z'), 'open');          // Monday 01:59, overnight
  assert.equal(status('2026-12-13T15:00:00Z'), 'outside_hours'); // Monday 02:00
  assert.equal(status('2026-12-13T23:59:00Z'), 'outside_hours');
  assert.equal(status('2026-12-14T00:00:00Z'), 'open');          // Monday 11:00 AEDT
  assert.equal(status('2026-12-14T04:00:00Z'), 'outside_hours');
  assert.equal(status('2026-12-14T06:00:00Z'), 'open');
  assert.equal(status('2026-07-13T01:00:00Z'), 'open');          // Monday 11:00 AEST
  const now = new Date('2026-12-14T00:00:00Z');
  assert.equal(serviceAvailability(hours, 'UTC', now), 'open'); // UTC Sunday shift spillover
  assert.equal(serviceAvailability(hours, 'not-a-time-zone', now), 'hours_unavailable');
  assert.equal(serviceAvailability([{ day: 1, opensAt: 'bad', closesAt: '17:00' }], zone, now), 'hours_unavailable');
  assert.equal(orderingAvailability({}, now).acceptingNewOrders, false);
  assert.equal(orderingAvailability({ timeZone: zone, serviceHours: hours }, now).acceptingNewOrders, true);
  assert.deepEqual(orderingAvailability({ timeZone: zone, serviceHours: hours, orderingPaused: true,
    orderingPauseVersion: 1 }, now), { paused: true, timeZone: zone, service: 'open', acceptingNewOrders: false, version: 1 });
});

test('guest service status shows only the next scheduled venue-local window when closed', () => {
  const venue = { timeZone: 'Australia/Sydney', serviceHours: [
    { day: 0, opensAt: '11:30', closesAt: '14:30' },
    { day: 0, opensAt: '19:30', closesAt: '00:30' },
  ] };
  assert.deepEqual(guestServiceStatus(venue, new Date('2026-12-14T04:00:00Z')), {
    ordering: 'outside_hours', nextService: { day: 'Mon', opensAt: '19:30', closesAt: '00:30', timeZone: 'Australia/Sydney' },
  });
  assert.deepEqual(guestServiceStatus(venue, new Date('2026-12-14T13:10:00Z')), { ordering: 'open' });
  assert.deepEqual(guestServiceStatus(venue, new Date('2026-12-14T14:00:00Z')), {
    ordering: 'outside_hours', nextService: { day: 'Mon', opensAt: '11:30', closesAt: '14:30', timeZone: 'Australia/Sydney' },
  });
  assert.deepEqual(guestServiceStatus({ ...venue, orderingPaused: true }, new Date('2026-12-14T04:00:00Z')), { ordering: 'paused' });
});

test('ordering control is venue-scoped, persists only intentional changes, and leaves paid work untouched', {
  skip: !process.env.STAFF_TEST_MONGO_URI,
}, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`ordering_control_test_${new ObjectId().toHexString()}`);
  const venue = new ObjectId(), other = new ObjectId(), paid = new ObjectId();
  async function staff(subject, role, venueId) {
    const { insertedId: staffId } = await db.collection('staffIdentities')
      .insertOne({ identityIssuer: 'test', identitySubject: subject });
    await db.collection('memberships').insertOne({ staffId, venueId, role, active: true });
    return { issuer: 'test', subject };
  }
  try {
    await db.collection('venues').insertMany([
      { _id: venue, publicId: 'pilot', settingsVersion: 4, feedbackRecipient: 'private@example.test', timeZone: 'Australia/Sydney' },
      { _id: other, publicId: 'other', timeZone: 'UTC' },
    ]);
    await db.collection('orders').insertOne({ _id: paid, venueId: venue, paymentState: 'paid' });
    await db.collection('tickets').insertOne({ orderId: paid, venueId: venue, stages: { ready: 1 } });
    await db.collection('guestGrants').insertOne({ orderId: paid, purpose: 'receipt' });
    const auditFreeSnapshot = async () => Promise.all([
      db.collection('orders').findOne({ _id: paid }),
      db.collection('tickets').findOne({ orderId: paid }),
      db.collection('guestGrants').findOne({ orderId: paid }),
    ]);
    const before = await auditFreeSnapshot();
    const manager = await staff('manager', 'manager', venue);
    const admin = await staff('admin', 'super_admin', venue);
    const cook = await staff('cook', 'cook', venue);
    const runner = await staff('runner', 'runner', venue);
    const outsider = await staff('outsider', 'manager', other);
    for (const identity of [cook, runner, outsider, null]) {
      await assert.rejects(readOrderingControl(db, identity, 'pilot'), { status: 403 });
      await assert.rejects(updateOrderingControl(db, identity, 'pilot', { paused: true }, 0), { status: 403 });
    }
    await assert.rejects(updateOrderingControl(db, manager, 'pilot', { paused: 'yes' }, 0), { status: 400 });
    await assert.rejects(updateOrderingControl(db, manager, 'pilot', { paused: true, timeZone: 'UTC' }, 0), { status: 400 });
    await assert.rejects(updateOrderingControl(db, manager, 'pilot', { paused: true }, -1), { status: 400 });
    assert.deepEqual(await readOrderingControl(db, manager, 'pilot'),
      { paused: false, version: 0, service: 'hours_unavailable', acceptingNewOrders: false, timeZone: 'Australia/Sydney' });

    const attempts = await Promise.allSettled([
      updateOrderingControl(db, manager, 'pilot', { paused: true }, 0),
      updateOrderingControl(db, admin, 'pilot', { paused: true }, 0),
    ]);
    assert.equal(attempts.filter(row => row.status === 'fulfilled').length, 1);
    assert.equal(attempts.find(row => row.status === 'rejected').reason.status, 409);
    assert.equal((await updateOrderingControl(db, manager, 'pilot', { paused: true }, 1)).version, 1);
    await assert.rejects(updateOrderingControl(db, manager, 'pilot', { paused: false }, 0), { status: 409 });
    assert.equal((await readOrderingControl(db, manager, 'pilot')).paused, true);
    const resumed = await updateOrderingControl(db, admin, 'pilot', { paused: false }, 1);
    assert.equal(resumed.version, 2);
    assert.equal(resumed.paused, false);
    assert.equal(resumed.acceptingNewOrders, false);
    assert.equal((await readOrderingControl(db, outsider, 'other')).version, 0);

    const events = await db.collection('auditEvents').find({ venueId: venue }).sort({ 'safeChange.version': 1 }).toArray();
    assert.deepEqual(events.map(event => event.action), ['ordering-paused', 'ordering-resumed']);
    assert.equal(events[1].roleAtAction, 'super_admin');
    assert.deepEqual(events[1].safeChange, { before: true, after: false, previousVersion: 1, version: 2 });
    assert.ok(events.every(event => event.actorId && event.at instanceof Date));
    assert.ok(!JSON.stringify(events).includes('private@example.test'));

    // Review the real persisted records through the scoped Manager audit reader.
    for (const identity of [manager, admin]) {
      const history = await readVenueAudit(db, identity, 'pilot', { category: 'ordering' });
      assert.equal(history.events.length, 2);
      const byAction = title => history.events.find(event => event.action === title);
      const pause = byAction('Ordering paused'), resume = byAction('Ordering resumed');
      assert.match(pause.actor, /Staff ref/);
      assert.match(resume.actor, /Staff ref/);
      assert.equal(resume.role, 'Super Admin');
      assert.deepEqual(pause.changes, [
        { label: 'Manual ordering pause', before: 'Not paused', after: 'Paused' },
        { label: 'Ordering version', before: '0', after: '1' },
      ]);
      assert.deepEqual(resume.changes, [
        { label: 'Manual ordering pause', before: 'Paused', after: 'Not paused' },
        { label: 'Ordering version', before: '1', after: '2' },
      ]);
      assert.doesNotMatch(JSON.stringify(history), /private@example\.test|safeChange|actorId/);
    }
    const all = await readVenueAudit(db, manager, 'pilot');
    assert.deepEqual(new Set(all.events.map(event => event.action)), new Set(['Ordering paused', 'Ordering resumed']));
    assert.deepEqual((await readVenueAudit(db, manager, 'pilot', { category: 'settings' })).events, []);
    assert.deepEqual((await readVenueAudit(db, outsider, 'other', { category: 'ordering' })).events, []);
    for (const identity of [cook, runner, outsider]) {
      await assert.rejects(readVenueAudit(db, identity, 'pilot', { category: 'ordering' }), { status: 403 });
    }
    assert.equal((await db.collection('venues').findOne({ _id: venue })).settingsVersion, 4);
    assert.deepEqual(await auditFreeSnapshot(), before);
    await db.collection('venues').updateOne({ _id: venue }, { $set: { active: false } });
    await assert.rejects(readOrderingControl(db, admin, 'pilot'), { status: 403 });
  } finally {
    await db.dropDatabase();
    await client.close();
  }
});
