import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import { actOnRefundDecision, localRefundSimulation, parseRefundAction, readRefundDecisions } from '../src/server/refund-decisions.mjs';

const issuer = 'https://qa-identity.example.invalid';
const origin = 'http://127.0.0.1:35160';
const id = 'a'.repeat(64);
const now = new Date('2026-12-16T02:05:00.000Z');
test('validates exact commands and requires the disposable local simulation boundary', () => {
  const db = { databaseName: 'restaurant_qa' }, actor = { issuer }, env = { STAFF_REFUND_SIMULATION: '1' };
  assert.equal(localRefundSimulation(db, actor, origin, env), true);
  assert.equal(localRefundSimulation(db, actor, origin, { ...env, VERCEL: '1' }), false);
  assert.equal(localRefundSimulation(db, actor, 'https://preview.example', env), false);
  assert.equal(localRefundSimulation({ databaseName: 'restaurant_solution' }, actor, origin, env), false);
  assert.equal(localRefundSimulation(db, { issuer: 'example-production-issuer' }, origin, env), false);
  const key = randomUUID();
  assert.equal(parseRefundAction(id, key, { action: 'close', version: 0, reason: 'satisfied' }).reason, 'satisfied');
  for (const input of [{ action: 'confirm', version: 0, amountCents: -1 },
    { action: 'confirm', version: 0, amountCents: 100, providerId: 'bogus' }, { action: 'close', version: 0, reason: 'unlisted' },
    { action: 'check', version: -1 }, { action: 'complete', version: 0 }, null])
    assert.throws(() => parseRefundAction(id, key, input), { status: 400 });
});

test('reviews real decisions without paying, and confines reservations, failures and settlement to fake attempts', {
  skip: !process.env.STAFF_TEST_MONGO_URI,
}, async () => {
  const c = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = c.db('restaurant_qa');
  const tag = randomUUID(), venue = new ObjectId(), foreign = new ObjectId();
  const order = new ObjectId(), table = new ObjectId(), ticket = new ObjectId(), payment = new ObjectId();
  const decision = value => createHash('sha256').update(`${tag}:${value}`).digest('hex');
  const [a,b,real,other] = ['a','b','real','other'].map(decision);
  const people = {};
  const before = process.env.STAFF_REFUND_SIMULATION;
  process.env.STAFF_REFUND_SIMULATION = '1';
  try {
    for (const [name, role, venueId] of [['manager','manager',venue], ['admin','super_admin',venue],
      ['runner','runner',venue], ['outside','manager',foreign]]) {
      const subject = `${tag}:${name}`;
      people[name] = { issuer, subject };
      const { insertedId: staffId } = await db.collection('staffIdentities').insertOne({ identityIssuer: issuer, identitySubject: subject });
      await db.collection('memberships').insertOne({ venueId, staffId, role, active: true });
    }
    await db.collection('venues').insertMany([{ _id: venue, publicId: tag, floors: [{ id: 'up', name: 'Upstairs' }] },
      { _id: foreign, publicId: `${tag}-outside` }]);
    await db.collection('diningTables').insertOne({ _id: table, venueId: venue, floorId: 'up', label: 'Table 12' });
    await db.collection('orders').insertOne({ _id: order, venueId: venue, paymentState: 'paid', paidAt: now,
      reference: 'ORD-31', tableId: table, currency: 'AUD', totalCents: 3000,
      lines: [{ id: 'food', name: 'Momo', components: [{ id: 'dish', name: 'Momo' }] }] });
    await db.collection('tickets').insertOne({ _id: ticket, venueId: venue, orderId: order,
      lineId: 'food', componentId: 'dish', stages: { served: 2 }, version: 3 });
    await db.collection('paymentAttempts').insertOne({ _id: payment, venueId: venue, orderId: order,
      status: 'succeeded', mode: 'local-simulation', testOutcome: 'pending', currency: 'AUD', amountCents: 3000,
      refundableReservedCents: 0, refundedCents: 0, paymentIntentId: 'PRIVATE-GATEWAY-DETAIL' });
    const row = { venueId: venue, orderId: order, simulation: true, version: 0, createdAt: now,
      state: 'awaiting_decision', suggestedCents: 2000, serviceTicketId: ticket };
    await db.collection('refundDecisions').insertMany([{ ...row, _id: a }, { ...row, _id: b },
      { ...row, _id: real, simulation: false }, { ...row, _id: other, venueId: foreign }]);
    const read = (actor, query = {}, where = origin) => readRefundDecisions(
      db, people[actor], tag, new URLSearchParams(query), where);
    const act = (actor, rowId, body, key = randomUUID(), where = origin) =>
      actOnRefundDecision(db, people[actor], tag, rowId, key, body, where, now);
    const ask = { action: 'confirm', version: 0, amountCents: 2000 };
    const settle = { action: 'check', version: 1 };
    const close = { action: 'close', version: 0, reason: 'satisfied' };
    const open = await read('manager', { selected: a });
    assert.equal(open.rows.length, 3);
    assert.equal(open.detail.maximumCents, 2000);
    assert.equal(open.detail.served, 2);
    assert.doesNotMatch(JSON.stringify(open), /PRIVATE-GATEWAY/);
    assert.equal((await read('manager', { selected: other })).detail, null);
    assert.equal((await read('manager', { selected: a }, 'https://preview.example')).detail.maximumCents, 0);
    for (const role of ['runner','outside']) {
      await assert.rejects(read(role), { status: 403 });
      await assert.rejects(act(role,a,ask), { status: 403 });
    }
    await assert.rejects(act('manager', real, ask), { status: 403 });
    await assert.rejects(act('manager', a, ask, randomUUID(), 'https://preview.example'), { status: 403 });
    const closeKey = randomUUID();
    assert.equal((await act('manager', real, close, closeKey)).state, 'closed');
    assert.equal((await act('manager', real, close, closeKey)).state, 'closed');
    await assert.rejects(act('admin', real, close), { status: 409 });

    const requests = [[a, randomUUID()], [b, randomUUID()]];
    const concurrent = await Promise.allSettled(requests.map(([id, key]) => act('manager', id, ask, key)));
    assert.equal(concurrent.filter(x => x.status === 'fulfilled').length, 1);
    assert.equal(concurrent.find(x => x.status === 'rejected').reason.status, 422);
    const [winner, winnerKey] = requests[concurrent.findIndex(x => x.status === 'fulfilled')];
    const loser = winner === a ? b : a;
    assert.equal((await act('manager', winner, ask, winnerKey)).state, 'pending');
    await assert.rejects(act('admin', winner, ask), { status: 409 });
    await assert.rejects(act('manager', winner, { ...ask, amountCents: 1500 }, winnerKey), { status: 409 });
    assert.equal((await act('manager', winner, settle)).state, 'pending');
    assert.equal((await read('admin', { selected: winner })).detail.remainingCents, 1000);
    await assert.rejects(act('manager', winner, { ...close, version: 1 }), { status: 409 });

    const p = db.collection('paymentAttempts');
    await p.updateOne({ _id: payment }, { $set: { testOutcome: 'failed' } });
    assert.equal((await act('manager', winner, settle)).state, 'follow_up');
    assert.equal((await read('manager', { selected: winner })).detail.remainingCents, 3000);
    await p.updateOne({ _id: payment }, { $set: { testOutcome: 'completed' } });
    assert.equal((await act('manager', winner, { ...ask, version: 2 })).state, 'pending');
    assert.equal((await act('manager', winner, { ...settle, version: 3 })).state, 'completed');
    const done = (await read('manager', { state: 'completed', selected: winner })).detail;
    assert.equal(done.remainingCents, 1000);
    assert.deepEqual(done.history.map(x => x.state).sort(), ['completed', 'follow_up']);
    assert.equal(done.served, 2);
    assert.equal((await db.collection('tickets').findOne({ _id: ticket })).version, 3);
    assert.equal(await db.collection('refunds').countDocuments({ venueId: venue }), 2);
    assert.equal(await db.collection('jobs').countDocuments({ venueId: venue }), 0);
    await assert.rejects(act('manager', loser, ask), { status: 422 });
  } finally {
    if (before === undefined) delete process.env.STAFF_REFUND_SIMULATION; else process.env.STAFF_REFUND_SIMULATION = before;
    const scope = { venueId: { $in: [venue, foreign] } };
    try {
      for (const name of ['memberships','diningTables','orders','tickets','paymentAttempts','refundDecisions','refundDecisionActions','refunds','auditEvents'])
        await db.collection(name).deleteMany(scope);
      await db.collection('venues').deleteMany({ _id: { $in: [venue, foreign] } });
      await db.collection('staffIdentities').deleteMany({ identityIssuer: issuer,
        identitySubject: { $in: Object.values(people).map(actor => actor.subject) } });
    } finally { await c.close(); }
  }
});
