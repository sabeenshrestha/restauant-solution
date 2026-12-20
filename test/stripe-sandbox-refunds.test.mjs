import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import { resolveSandboxRefund, sandboxRefundConfig } from '../src/server/stripe-sandbox-refunds.mjs';
import { actOnRefundDecision, readRefundDecisions } from '../src/server/refund-decisions.mjs';
import { readSandboxReceipt, receiptDeviceHash, sandboxBillId } from '../src/server/guest-sandbox-receipt.mjs';

const origin = 'https://preview.example';
const now = new Date('2026-12-20T11:00:00.000Z');
const env = { VERCEL_ENV: 'preview', STAFF_APP_URL: origin, GUEST_CHECKOUT_TEST_ENABLED: 'true',
  SANDBOX_KITCHEN_DISPATCH_VENUE: 'shrestha-family-test', STRIPE_SANDBOX_REFUNDS_ENABLED: 'true', STRIPE_CHECKOUT_TEST_KEY: 'sk_test_Fixture' };
const config = sandboxRefundConfig(origin, env);
const payment = { mode: 'stripe-sandbox', paymentIntentId: 'pi_SandboxFixture', amountCents: 3000, currency: 'AUD' };
const approved = { _id: 'a'.repeat(64), requestedCents: 2000, createdAt: now };
const intent = { id: payment.paymentIntentId, status: 'succeeded', livemode: false,
  currency: 'aud', amount_received: payment.amountCents };
const providerResult = (operation, changes = {}) => ({ id: 're_SandboxFixture', object: 'refund',
  payment_intent: payment.paymentIntentId, amount: 2000, currency: 'aud',
  metadata: { refund_operation: operation }, status: 'succeeded', ...changes });

test('refund integration is off by default and cannot run with production, a live key, or another venue', () => {
  assert.ok(config);
  for (const altered of [{ VERCEL_ENV: 'production' }, { VERCEL_ENV: undefined }, { STRIPE_SANDBOX_REFUNDS_ENABLED: undefined },
    { GUEST_CHECKOUT_TEST_ENABLED: 'false' }, { STRIPE_CHECKOUT_TEST_KEY: 'sk_live_Fixture' },
    { SANDBOX_KITCHEN_DISPATCH_VENUE: 'another' }, { STAFF_APP_URL: 'https://elsewhere.example' },
    { STAFF_APP_URL: 'https://user@preview.example' }]) assert.equal(sandboxRefundConfig(origin, { ...env, ...altered }), null);
});

test('provider verifies the canonical test payment and refund, and never re-POSTs after the idempotency window', async () => {
  let posts = 0;
  const send = async (url, init) => {
    assert.equal(new URL(url).origin, 'https://api.stripe.com');
    if (url.includes('/payment_intents/')) return Response.json(intent);
    if (init.method === 'POST') {
      posts++;
      assert.equal(init.headers['Idempotency-Key'], `s31-sandbox-${approved._id}`);
      assert.equal(init.body.get('payment_intent'), payment.paymentIntentId);
      assert.equal(init.body.get('amount'), '2000');
      return Response.json(providerResult(approved._id));
    }
    assert.equal(new URL(url).searchParams.get('payment_intent'), payment.paymentIntentId);
    return Response.json({ data: [providerResult('wrong'), providerResult(approved._id)], has_more: false });
  };
  assert.deepEqual(await resolveSandboxRefund(config, approved, payment, now, send), { id: 're_SandboxFixture', status: 'completed' });
  const later = new Date(now.getTime() + 24 * 60 * 60_000);
  assert.deepEqual(await resolveSandboxRefund(config, approved, payment, later, send), { id: 're_SandboxFixture', status: 'completed' });
  assert.equal(posts, 1);
  for (const change of [{ amount: 1999 }, { currency: 'usd' }, { livemode: true }, { metadata: {} }, { status: 'unknown' }]) {
    assert.equal(await resolveSandboxRefund(config, approved, payment, now, async url => Response.json(
      url.includes('/payment_intents/') ? intent : providerResult(approved._id, change))), null);
  }
  let requests = 0;
  assert.equal(await resolveSandboxRefund(config, approved, payment, now, async () => {
    requests++; return Response.json({ ...intent, livemode: true });
  }), null);
  assert.equal(requests, 1);
});

test('a lost response and concurrent checks reserve and settle exactly once; S15 reflects only the scoped ledger', {
  skip: !process.env.STAFF_TEST_MONGO_URI,
}, async () => {
  const c = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = c.db(`stripe_refunds_${randomBytes(5).toString('hex')}`);
  const venueId = new ObjectId(), orderId = new ObjectId(), staffId = new ObjectId(), runnerId = new ObjectId();
  const tableId = new ObjectId(), ticketId = new ObjectId(), otherVenue = new ObjectId();
  const otherManager = new ObjectId(), otherOrderId = new ObjectId();
  const key = 'b'.repeat(64), token = 'A'.repeat(43), device = 'c'.repeat(64);
  const d1 = '1'.repeat(64), d2 = '2'.repeat(64), d3 = '3'.repeat(64);
  const manager = { issuer: 'fixture', subject: 'manager' }, runner = { issuer: 'fixture', subject: 'runner' };
  const outside = { issuer: 'fixture', subject: 'elsewhere' };
  const prior = Object.fromEntries(Object.keys(env).map(name => [name, process.env[name]]));
  Object.assign(process.env, env);
  let calls = 0;
  let nextOutcome = 'pending';
  const creations = new Map();
  const bodyByKey = new Map();
  const send = async (url, init) => {
    calls++;
    if (url.includes('/payment_intents/')) return Response.json(intent);
    if (init.method === 'POST') {
      const idempotency = init.headers['Idempotency-Key'];
      const operation = init.body.get('metadata[refund_operation]');
      const fields = { amount: Number(init.body.get('amount')) };
      if (bodyByKey.has(idempotency)) assert.equal(bodyByKey.get(idempotency), init.body.toString());
      if (!creations.has(idempotency)) {
        bodyByKey.set(idempotency, init.body.toString());
        creations.set(idempotency, { id: `re_TestRefund${creations.size + 1}`, operation, ...fields });
        if (creations.size === 1) throw Error('Provider committed but response was lost');
      }
      return Response.json(providerResult(operation, { ...fields, id: creations.get(idempotency).id, status: nextOutcome }));
    }
    const row = [...creations.values()].find(r => url.endsWith(r.id) && !url.includes('?'));
    assert.ok(row);
    return Response.json(providerResult(row.operation, { id: row.id, amount: row.amount, status: nextOutcome }));
  };
  try {
    await db.collection('venues').insertMany([{ _id: venueId, publicId: config.venue, floors: [{ id: 'up', name: 'Upstairs' }] },
      { _id: otherVenue, publicId: 'foreign' }]);
    await db.collection('staffIdentities').insertMany([[staffId, manager], [runnerId, runner], [otherManager, outside]]
      .map(([_id, x]) => ({ _id, identityIssuer: x.issuer, identitySubject: x.subject })));
    await db.collection('memberships').insertMany([
      { venueId, staffId, role: 'manager', active: true }, { venueId, staffId: runnerId, role: 'runner', active: true },
      { venueId: otherVenue, staffId: otherManager, role: 'manager', active: true },
    ]);
    const order = { _id: orderId, venueId, tableId, sandboxTest: true, paymentState: 'paid', paidAt: now, currency: 'AUD',
      totalCents: 3000, reference: 'ORD-TEST-REFUND', lines: [{ id: 'line', name: 'Momo', components: [{ id: 'dish', name: 'Momo' }] }] };
    await db.collection('orders').insertMany([order, { ...order, _id: otherOrderId, venueId: otherVenue }]);
    await db.collection('diningTables').insertOne({ _id: tableId, venueId, label: 'Table 12', floorId: 'up' });
    await db.collection('tickets').insertOne({ _id: ticketId, venueId, orderId, lineId: 'line', componentId: 'dish', version: 3, stages: { served: 2 } });
    await db.collection('paymentAttempts').insertOne({ _id: orderId, orderId, venueId, status: 'succeeded', ...payment,
      refundableReservedCents: 0, refundedCents: 0 });
    const decision = { venueId, orderId, state: 'awaiting_decision', version: 0, createdAt: now, suggestedCents: 2000,
      serviceTicketId: ticketId };
    await db.collection('refundDecisions').insertMany([{ ...decision, _id: d1 }, { ...decision, _id: d2 },
      { ...decision, _id: d3, venueId: otherVenue, orderId: otherOrderId }]);
    await db.collection('guestCheckoutTests').insertOne({ _id: sandboxBillId(token, key), receiptDeviceHash: receiptDeviceHash(device),
      reference: order.reference, totalCents: 3000, paidConfirmedAt: now, dispatchSnapshot: { venueId, orderId },
      table: { venueName: 'Bistro', floorName: 'Upstairs', tableLabel: 'Table 12' },
      lines: [{ id: 'momo', name: 'Momo', choices: [], quantity: 2, unitCents: 1500 }] });
    const act = (id, input, op = randomUUID(), actor = manager) =>
      actOnRefundDecision(db, actor, config.venue, id, op, input, origin, now, send);
    const read = selected => readRefundDecisions(db, manager, config.venue, new URLSearchParams({ selected }), origin);
    const receipt = () => readSandboxReceipt(db, token, key, device);
    const ask = { action: 'confirm', version: 0, amountCents: 2000 };
    const op = randomUUID();
    await assert.rejects(act(d1, ask, randomUUID(), runner), { status: 403 });
    await assert.rejects(act(d1, ask, randomUUID(), outside), { status: 403 });
    await assert.rejects(act(d3, ask), { status: 404 });
    assert.equal(calls, 0);
    assert.equal((await read(d1)).detail.maximumCents, 2000);
    assert.deepEqual((await receipt()).refunds, { pendingCents: 0, refundedCents: 0, needsFollowUp: false });
    assert.equal((await act(d1, ask, op)).state, 'pending');
    assert.equal((await receipt()).refunds.pendingCents, 2000);
    assert.equal((await act(d1, ask, op)).state, 'pending');
    assert.equal(creations.size, 1);
    assert.equal((await read(d1)).detail.canCheck, true);
    await assert.rejects(act(d1, ask), { status: 409 });
    await assert.rejects(act(d2, ask), { status: 422 });
    nextOutcome = 'succeeded';
    const checks = await Promise.allSettled([act(d1, { action: 'check', version: 1 }), act(d1, { action: 'check', version: 1 })]);
    assert.ok(checks.some(result => result.status === 'fulfilled' && result.value.state === 'completed'));
    assert.ok(checks.every(result => result.status === 'fulfilled' || result.reason.status === 409));
    assert.equal((await read(d1)).detail.state, 'completed');
    assert.equal((await act(d1, ask, op)).state, 'completed');
    assert.equal(creations.size, 1);
    assert.equal((await receipt()).totalCents, 3000);
    assert.deepEqual((await receipt()).refunds, { pendingCents: 0, refundedCents: 2000, needsFollowUp: false });
    assert.equal(await readSandboxReceipt(db, token, key, 'd'.repeat(64)), null);
    assert.doesNotMatch(JSON.stringify(await receipt()), /pi_Sandbox|re_Test|confirmedBy/);
    assert.doesNotMatch(JSON.stringify(await read(d1)), /pi_Sandbox|re_Test/);
    nextOutcome = 'failed';
    assert.equal((await act(d2, { ...ask, amountCents: 1000 })).state, 'follow_up');
    assert.equal((await receipt()).refunds.needsFollowUp, true);
    assert.equal((await read(d2)).detail.remainingCents, 1000);
    assert.equal((await read(d2)).detail.served, 2);
    assert.equal((await db.collection('tickets').findOne({ _id: ticketId })).version, 3);
    assert.equal(await db.collection('refunds').countDocuments(), 2);
    assert.equal(await db.collection('auditEvents').countDocuments({ 'safeChange.refundDecisionState': 'completed' }), 1);
  } finally {
    for (const [name, value] of Object.entries(prior)) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
    try { await db.dropDatabase(); } finally { await c.close(); }
  }
});
