import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import { readVenueAudit } from '../src/server/venue-audit.mjs';
import { listSyncConflicts, resolveSyncConflict } from '../src/server/sync-conflicts.mjs';

const now = new Date('2026-12-16T02:12:00.000Z');

test('S25 accepts a valid correction once, retains cancelled state, and records a redacted audit history', {
  skip: !process.env.STAFF_TEST_MONGO_URI,
}, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`sync_conflicts_${new ObjectId().toHexString()}`);
  const venueId = new ObjectId(), otherId = new ObjectId(), orderId = new ObjectId(), tableId = new ObjectId();
  const first = new ObjectId(), second = new ObjectId();
  const ids = ['a'.repeat(64), 'b'.repeat(64), 'c'.repeat(64), 'e'.repeat(64)];
  async function staff(subject, role, venue = venueId, displayName = 'QA Manager') {
    const { insertedId: staffId } = await db.collection('staffIdentities')
      .insertOne({ identityIssuer: 'qa', identitySubject: subject, displayName });
    await db.collection('memberships').insertOne({ staffId, venueId: venue, active: true, role });
    return { issuer: 'qa', subject, staffId };
  }
  try {
    await db.collection('venues').insertMany([{ _id: venueId, publicId: 'pilot', timeZone: 'Australia/Sydney',
      floors: [{ id: 'up', name: 'Upstairs' }] }, { _id: otherId, publicId: 'other' }]);
    const manager = await staff('manager', 'manager');
    const admin = await staff('admin', 'super_admin');
    const runner = await staff('runner', 'runner', venueId, 'QA Runner');
    const outsider = await staff('outside', 'manager', otherId);
    await db.collection('diningTables').insertOne({ _id: tableId, publicId: 't12', venueId, floorId: 'up', label: 'Table 12' });
    await db.collection('orders').insertOne({ _id: orderId, venueId, tableId, reference: 'QA-ORDER',
      paymentState: 'paid', paidAt: now, totalCents: 3600, lines: [{ id: 'momo', name: 'Vegetable Momo', note: 'Do not expose this' }] });
    await db.collection('tickets').insertMany([
      { _id: first, venueId, orderId, version: 2, lineId: 'momo', purchasedQty: 3, stages: { ready: 2, served: 1 } },
      { _id: second, venueId, orderId, version: 3, lineId: 'momo', purchasedQty: 3, stages: { cancelled: 2, served: 1 } },
    ]);
    const seed = (id, ticketId, changes = {}) => ({ _id: id, ticketId, venueId, roleAtReport: 'runner',
      originalActorId: runner.staffId, outcome: 'conflict', state: 'open', occurredAt: now, createdAt: now,
      deviceId: 'private test device', reportedFacts: { kind: 'serve', quantity: 1, tableId: 't12', assignmentVersion: 0 },
      ...changes,
    });
    await db.collection('syncConflicts').insertMany([
      seed(ids[0], first), seed(ids[1], second), seed(ids[2], first, { outcome: 'blocked' }),
      seed(ids[3], first, { venueId: otherId }),
    ]);
    await assert.rejects(listSyncConflicts(db, runner, 'pilot'), { status: 403 });
    await assert.rejects(listSyncConflicts(db, outsider, 'pilot'), { status: 403 });
    await assert.rejects(listSyncConflicts(db, manager, 'pilot', { id: ids[3] }), { status: 404 });
    const firstView = await listSyncConflicts(db, manager, 'pilot');
    assert.equal(firstView.rows.length, 3);
    assert.equal(firstView.reviewer, 'QA Manager');
    assert.equal(firstView.selected.reporter, 'QA Runner');
    assert.equal(firstView.selected.canCorrect, true);
    assert.equal(firstView.selected.quantities.ready, 2);
    assert.doesNotMatch(JSON.stringify(firstView), /private test device|Do not expose/);
    const body = { id: ids[0], review: firstView.selected.review, mode: 'correct', reason: 'delivered' };
    await db.collection('tickets').updateOne({ _id: first }, { $inc: { version: 1 } });
    await assert.rejects(resolveSyncConflict(db, manager, 'pilot', body), { status: 409 });
    const refreshed = await listSyncConflicts(db, manager, 'pilot', { id: ids[0] });
    body.review = refreshed.selected.review;
    const concurrent = await Promise.allSettled([
      resolveSyncConflict(db, manager, 'pilot', body, now), resolveSyncConflict(db, admin, 'pilot',
        body, now),
    ]);
    const winner = concurrent.findIndex(result => result.status === 'fulfilled');
    assert.ok(winner !== -1);
    assert.equal(concurrent[1 - winner].reason.status, 409);
    const saved = concurrent[winner].value;
    const retry = await resolveSyncConflict(db, winner ? admin : manager, 'pilot',
      winner ? body : body, now);
    assert.equal(retry.resolution.auditRef, saved.resolution.auditRef);
    assert.equal((await db.collection('tickets').findOne({ _id: first })).stages.served, 2);
    assert.equal(await db.collection('auditEvents').countDocuments({ action: 'offline-conflict-resolved' }), 1);

    const cancelled = (await listSyncConflicts(db, manager, 'pilot', { id: ids[1] })).selected;
    assert.equal(cancelled.canCorrect, false);
    await assert.rejects(resolveSyncConflict(db, manager, 'pilot', { ...body, id: ids[1], review: cancelled.review }), { status: 409 });
    const kept = await resolveSyncConflict(db, manager, 'pilot', {
      id: ids[1], review: cancelled.review, mode: 'retain', reason: 'duplicate',
    }, now);
    assert.equal(kept.resolution.quantities.cancelled, 2);
    const blocked = (await listSyncConflicts(db, manager, 'pilot', { id: ids[2] })).selected;
    assert.equal(blocked.canCorrect, false);
    const history = await readVenueAudit(db, manager, 'pilot', { category: 'orders' });
    assert.equal(history.events.length, 2);
    assert.deepEqual(history.events[0].changes.slice(0, 2), [
      { label: 'Order reference', after: 'QA-ORDER' }, { label: 'Resolution', after: 'Retained current server state' },
    ]);
    assert.equal((await db.collection('orders').findOne({ _id: orderId })).totalCents, 3600);
    assert.equal(await db.collection('refunds').countDocuments(), 0);
  } finally {
    await db.dropDatabase();
    await client.close();
  }
});
