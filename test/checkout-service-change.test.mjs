import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import {
  assistedCheckoutChannel, guestCheckoutSummary, linkStripeSession, prepareGuestCheckout,
  reconcileSandboxCheckoutCompletion, recoverGuestCheckout, startGuestCheckout, submitAssistedSandboxBill,
} from '../src/server/guest-checkout.mjs';
import { changeMenuAvailability, publicView } from '../src/server/menu.mjs';
import { updateOrderingControl } from '../src/server/ordering-control.mjs';
import { readRefundDecisions } from '../src/server/refund-decisions.mjs';
import { readServiceQueue } from '../src/server/service-queue.mjs';

const now = new Date('2026-12-17T03:00:00Z');
const config = { origin: 'https://preview.example', key: 'sk_test_Synthetic', dispatchVenue: 'shrestha-family-test' };
const token = 'a'.repeat(43);
const manager = { issuer: 'test', subject: 'manager' };
const runner = { issuer: 'test', subject: 'runner' };
const refs = { guest: '1'.repeat(64), staff: '2'.repeat(64), unopened: '3'.repeat(64), staffUnopened: '4'.repeat(64) };

test('ORD-04 preserves paid guest and assisted orders and reviews only unavailable quantities',
  { skip: !process.env.STAFF_TEST_MONGO_URI }, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`service_changes_${randomBytes(6).toString('hex')}`);
  const venueId = new ObjectId(), tableId = new ObjectId(), zone = 'Australia/Sydney';
  const stations = [{ id: 'kitchen', name: 'Kitchen', type: 'kitchen' }, { id: 'bar', name: 'Bar', type: 'bar' }];
  const dish = (id, name, priceCents, stationId, extra = {}) => ({ id, name, priceCents, stationId, categoryId: 'mains', allergens: [], dietary: [], ...extra });
  const items = [
    dish('momo', 'Momo', 1300, 'kitchen'), dish('tea', 'Tea', 300, 'bar'), dish('rice', 'Rice', 600, 'kitchen'),
    dish('chaat', 'Chaat', 800, 'kitchen', { choices: [{ id: 'dip', name: 'Dip', kind: 'extras',
      options: [{ id: 'hot', name: 'Hot', priceCents: 100 }, { id: 'mild', name: 'Mild', priceCents: 100 }] }] }),
    { id: 'bundle', name: 'Momo and tea', priceCents: 1500, categoryId: 'mains', allergens: [], dietary: [],
      dealComponents: [{ itemId: 'momo', stationId: 'kitchen', quantity: 1, shareCents: 1200 },
        { itemId: 'tea', stationId: 'bar', quantity: 1, shareCents: 300 }] },
  ];
  const menu = { _id: venueId, venueId, revision: 1, categories: [{ id: 'mains', name: 'Mains', windows: [] }], items };
  const dealKey = publicView(menu, zone, now).items.find(x => x.id === 'bundle').dealKey;
  const cart = { revision: 1, totalCents: 4500, lines: [
    { id: 'bundle', dealKey, unitPriceCents: 1500, quantity: 2 },
    { id: 'chaat', optionIds: ['hot'], unitPriceCents: 900, quantity: 1 },
    { id: 'rice', unitPriceCents: 600, quantity: 1 },
  ] };
  const assisted = key => submitAssistedSandboxBill(db, runner, config.dispatchVenue, 'table', key, cart, now);
  const start = (channel, key) => startGuestCheckout(db, channel, key, now, config);
  try {
    await db.collection('venues').insertOne({ _id: venueId, publicId: config.dispatchVenue, name: 'Test venue',
      timeZone: zone, floors: [{ id: 'up', name: 'Upstairs' }], stations,
      serviceHours: [{ day: 3, opensAt: '00:00', closesAt: '23:59' }] });
    await db.collection('diningTables').insertOne({ _id: tableId, venueId, publicId: 'table', floorId: 'up', label: 'Table 12',
      orderingTokenDigest: createHash('sha256').update(token).digest('hex') });
    for (const [identity, role] of [[manager, 'manager'], [runner, 'runner']]) {
      const staffId = new ObjectId();
      await db.collection('staffIdentities').insertOne({ _id: staffId, identityIssuer: identity.issuer, identitySubject: identity.subject });
      await db.collection('memberships').insertOne({ staffId, venueId, role, active: true });
    }
    await db.collection('menus').insertOne(menu);
    for (const key of [refs.guest, refs.unopened]) assert.equal((await prepareGuestCheckout(db, token, key, cart, now)).kind, 'prepared');
    for (const key of [refs.staff, refs.staffUnopened]) assert.equal((await assisted(key)).kind, 'prepared');
    const bills = [];
    for (const [channel, key, origin, stripe] of [
      [token, refs.guest, 'guest', 'cs_test_ServiceChangedGuest'],
      [assistedCheckoutChannel, refs.staff, 'staff', 'cs_test_ServiceChangedStaff'],
    ]) {
      const { row } = await start(channel, key);
      assert.equal(await linkStripeSession(db, row, stripe), true);
      const path = `/t/${channel}/pay?attempt=${key}`;
      const send = async () => Response.json({ id: stripe, livemode: false, mode: 'payment', status: 'complete',
        payment_status: 'paid', payment_intent: 'pi_ServiceChanged', client_reference_id: row.reference,
        currency: 'aud', amount_total: 4500, success_url: `${config.origin}${path}&stripe=returned` });
      bills.push({ channel, key, origin, stripe, row, path, send });
    }

    await updateOrderingControl(db, manager, config.dispatchVenue, { paused: true }, 0);
    assert.equal((await start(token, refs.unopened)).failure.kind, 'blocked');
    assert.equal((await start(assistedCheckoutChannel, refs.staffUnopened)).failure.kind, 'blocked');
    await changeMenuAvailability(db, manager, config.dispatchVenue, 'tea', { soldOut: true }, 1);
    await changeMenuAvailability(db, manager, config.dispatchVenue, 'chaat', { optionId: 'hot', soldOut: true }, 2);
    await db.collection('menus').updateOne({ _id: venueId }, { $set: { 'items.2.priceCents': 1100, revision: 4 } });
    for (const { channel, key, origin, stripe, row, path, send } of bills) {
      const result = { kind: 'paid', dispatch: 'review' };
      assert.deepEqual(await Promise.all([
        reconcileSandboxCheckoutCompletion(db, config, stripe, send),
        recoverGuestCheckout(db, channel, key, config, path, send),
        recoverGuestCheckout(db, channel, key, config, path, send),
      ]), ['acknowledged', result, result]);
      assert.equal((await guestCheckoutSummary(db, channel, key, now)).dispatch, 'review');
      const order = await db.collection('orders').findOne({ _id: row.dispatchSnapshot.orderId });
      assert.deepEqual([order.origin, order.paymentState, order.totalCents, order.lines[2].unitPriceCents],
        [origin, 'paid', 4500, 600]);
      const ledger = await db.collection('paymentAttempts').findOne({ venueId, orderId: order._id });
      assert.deepEqual([ledger.mode, ledger.paymentIntentId, ledger.amountCents, ledger.refundableReservedCents, ledger.refundedCents],
        ['stripe-sandbox', 'pi_ServiceChanged', 4500, 0, 0]);
      const tickets = await db.collection('tickets').find({ orderId: order._id }).sort({ lineId: 1, componentId: 1 }).toArray();
      assert.deepEqual(tickets.map(t => [t.lineId, t.componentId, t.stages]), [
        ['line-0', 'component-0', { sent: 2 }], ['line-0', 'component-1', { cancelled: 2 }],
        ['line-1', 'dish', { cancelled: 1 }], ['line-2', 'dish', { sent: 1 }],
      ]);
      const decisions = await db.collection('refundDecisions').find({ orderId: order._id }).sort({ suggestedCents: 1 }).toArray();
      assert.deepEqual(decisions.map(d => [d.state, d.suggestedCents]), [['awaiting_decision', 600], ['awaiting_decision', 900]]);
      const review = await readRefundDecisions(db, manager, config.dispatchVenue, new URLSearchParams({ selected: decisions[0]._id }));
      assert.equal(review.detail.item, 'Tea');
      assert.equal(review.detail.cancelled, 2);
      assert.equal(review.detail.maximumCents, 0);
      assert.equal(await db.collection('auditEvents').countDocuments({ resourceId: order._id,
        action: 'unserved-quantity-cancelled', roleAtAction: 'system' }), 2);
      await assert.rejects(readRefundDecisions(db, runner, config.dispatchVenue, new URLSearchParams()), { status: 403 });
    }
    assert.equal(await db.collection('orders').countDocuments(), 2);
    const active = await readServiceQueue(db, manager, config.dispatchVenue, now);
    assert.deepEqual(active.rows.map(row => row.name).sort(), ['Momo', 'Momo', 'Rice', 'Rice']);
    assert.equal(await db.collection('cancellations').countDocuments({ sourceStage: 'before_dispatch' }), 4);
    assert.equal(await db.collection('refunds').countDocuments(), 0);
    await updateOrderingControl(db, manager, config.dispatchVenue, { paused: false }, 1);
    assert.equal((await start(token, refs.unopened)).failure.kind, 'changed');
    assert.equal((await start(assistedCheckoutChannel, refs.staffUnopened)).failure.kind, 'changed');
    const current = { revision: 4, totalCents: 1100, lines: [{ id: 'rice', unitPriceCents: 1100, quantity: 1 }] };
    assert.equal((await prepareGuestCheckout(db, token, '5'.repeat(64), current, now)).kind, 'prepared');
    assert.ok((await start(token, '5'.repeat(64))).row?.startedAt);
  } finally { await db.dropDatabase(); await client.close(); }
});
