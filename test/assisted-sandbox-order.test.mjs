import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import {
  assistedCheckoutChannel as channel, assistedOrderingWorkspace, cancelAssistedSandboxBill, checkAssistedSandboxBill, guestCheckoutSummary,
  linkStripeSession, reconcileSandboxCheckoutCompletion, recoverGuestCheckout, renderAssistedPayQr,
  startGuestCheckout, submitAssistedSandboxBill,
} from '../src/server/guest-checkout.mjs';

const config = { origin: 'https://preview.example', key: 'sk_test_Synthetic', dispatchVenue: 'shrestha-family-test' };
const now = new Date('2026-12-17T03:00:00Z');
const cart = { revision: 1, totalCents: 800, lines: [{ id: 'samosa', quantity: 1, unitPriceCents: 800 }] };
const path = key => `/t/${channel}/pay?attempt=${key}`;

test('S18 QR uses a payment-only URL, not a reusable table code', async () => {
  const url = new URL(path('a'.repeat(64)), config.origin);
  assert.equal(url.pathname, '/t/staff-assisted/pay');
  assert.match(await renderAssistedPayQr(url.href), /^data:image\/png;base64,/);
});

test('S18 unopened link has the same expiry on the guest and staff screens', async () => {
  const key = '4'.repeat(64);
  const row = { createdAt: now };
  const db = { collection: () => ({ findOne: async () => row }) };
  const neverCallStripe = async () => assert.fail('An unopened bill must not query Stripe');
  for (const [ms, guest, staff] of [
    [14 * 60_000, 'ready', 'not_started'],
    [15 * 60_000 - 1, 'ready', 'not_started'],
    [15 * 60_000, 'expired', 'expired'],
  ]) {
    const at = new Date(now.getTime() + ms);
    assert.equal((await guestCheckoutSummary(db, channel, key, at)).state, guest);
    assert.equal((await recoverGuestCheckout(db, channel, key, config, path(key), neverCallStripe, at)).kind, staff);
  }
});

test('S18 authorizes staff at the selected venue and shares one confirmed bill with one kitchen ticket',
  { skip: !process.env.STAFF_TEST_MONGO_URI }, async () => {
    const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
    const db = client.db(`s18_${randomBytes(6).toString('hex')}`);
    const venue = new ObjectId(), table = new ObjectId(), runner = new ObjectId(), cook = new ObjectId();
    const outsider = new ObjectId(), colleague = new ObjectId(), otherVenue = new ObjectId();
    const staff = { issuer: 'test', subject: 'runner' };
    const key = '1'.repeat(64), cancelled = '2'.repeat(64), changed = '3'.repeat(64);
    const stripeId = 'cs_test_SyntheticAssistance';
    const submit = (billKey, draft = cart) =>
      submitAssistedSandboxBill(db, staff, config.dispatchVenue, 'upstairs', billKey, draft, now);
    try {
      await db.collection('venues').insertOne({ _id: venue, publicId: config.dispatchVenue, name: 'Test venue',
        floors: [{ id: 'up', name: 'Upstairs' }], stations: [{ id: 'kitchen', name: 'Kitchen', type: 'kitchen' }],
        timeZone: 'Australia/Sydney', serviceHours: [{ day: 3, opensAt: '00:00', closesAt: '23:59' }] });
      await db.collection('diningTables').insertMany([
        { _id: table, venueId: venue, publicId: 'upstairs', floorId: 'up', label: 'Table 12' },
        { venueId: otherVenue, publicId: 'other', floorId: 'up', label: 'Other venue table' },
      ]);
      await db.collection('staffIdentities').insertMany([
        { _id: runner, identityIssuer: 'test', identitySubject: 'runner' },
        { _id: cook, identityIssuer: 'test', identitySubject: 'cook' },
        { _id: outsider, identityIssuer: 'test', identitySubject: 'outsider' },
        { _id: colleague, identityIssuer: 'test', identitySubject: 'colleague' },
      ]);
      await db.collection('memberships').insertMany([
        { staffId: runner, venueId: venue, role: 'runner', active: true },
        { staffId: cook, venueId: venue, role: 'cook', active: true },
        { staffId: outsider, venueId: otherVenue, role: 'manager', active: true },
        { staffId: colleague, venueId: venue, role: 'manager', active: true },
      ]);
      await db.collection('menus').insertOne({ _id: venue, venueId: venue, revision: 1,
        categories: [{ id: 'snacks', name: 'Snacks', windows: [] }],
        items: [{ id: 'samosa', categoryId: 'snacks', name: 'Samosa', priceCents: 800, stationId: 'kitchen' }] });
      assert.deepEqual((await assistedOrderingWorkspace(db, staff, config.dispatchVenue, now)).tables.map(row => row.tableId), ['upstairs']);
      assert.equal(await assistedOrderingWorkspace(db, { issuer: 'test', subject: 'cook' }, config.dispatchVenue, now), null);
      for (const subject of ['cook', 'outsider']) {
        assert.equal((await submitAssistedSandboxBill(db, { issuer: 'test', subject }, config.dispatchVenue, 'upstairs', key, cart, now)).kind,
          'forbidden');
      }
      assert.equal((await submitAssistedSandboxBill(db, staff, config.dispatchVenue, 'other', key, cart, now)).kind, 'table_unavailable');
      assert.equal((await submit(changed, { ...cart, revision: 0 })).kind, 'changed');
      assert.equal(await db.collection('guestCheckoutTests').countDocuments(), 0);

      const [first, repeated] = await Promise.all([submit(key), submit(key)]);
      assert.equal(first.kind, 'prepared');
      assert.deepEqual(first, repeated);
      assert.equal((await submit(key, { ...cart, revision: 0 })).kind, 'mismatch');
      const summary = await guestCheckoutSummary(db, channel, key, now);
      assert.equal(summary.totalCents, 800);
      assert.equal(summary.table.tableLabel, 'Table 12');
      assert.equal(summary.state, 'ready');
      assert.equal(await guestCheckoutSummary(db, channel, changed, now), null);
      const noProvider = async () => assert.fail('No provider call before an authorized checkout');
      const check = (identity, billKey = key, at = now) =>
        checkAssistedSandboxBill(db, identity, config.dispatchVenue, billKey, config, noProvider, at);
      assert.deepEqual(await check(staff), { kind: 'not_started' });
      for (const subject of ['cook', 'outsider', 'colleague', 'unknown'])
        assert.deepEqual(await check({ issuer: 'test', subject }), { kind: 'forbidden' });
      assert.deepEqual(await check(staff, changed), { kind: 'forbidden' });
      assert.deepEqual(await checkAssistedSandboxBill(db, staff, 'other', key, config, noProvider, now), { kind: 'forbidden' });
      await db.collection('memberships').updateOne({ staffId: runner }, { $set: { active: false } });
      assert.deepEqual(await check(staff), { kind: 'forbidden' });
      await db.collection('memberships').updateOne({ staffId: runner }, { $set: { active: true } });
      assert.equal((await db.collection('guestCheckoutTests').findOne({ reference: first.reference })).receiptDeviceHash, undefined);

      assert.equal((await submit(cancelled)).kind, 'prepared');
      assert.equal((await cancelAssistedSandboxBill(db, staff, config.dispatchVenue, cancelled, now)).kind, 'cancelled');
      assert.equal((await startGuestCheckout(db, channel, cancelled, now, config)).failure.kind, 'expired');
      assert.equal((await recoverGuestCheckout(db, channel, cancelled, config, path(cancelled))).kind, 'expired');

      await db.collection('venues').updateOne({ _id: venue }, { $set: { orderingPaused: true } });
      assert.equal((await submit(changed)).kind, 'blocked');
      assert.equal((await startGuestCheckout(db, channel, key, now, config)).failure.kind, 'blocked');
      await db.collection('venues').updateOne({ _id: venue }, { $set: { orderingPaused: false } });
      const { row } = await startGuestCheckout(db, channel, key, now, config);
      assert.ok(row?.startedAt);
      assert.equal((await startGuestCheckout(db, channel, key, now, config)).row.dispatchSnapshot.orderId.toString(),
        row.dispatchSnapshot.orderId.toString());
      assert.equal((await cancelAssistedSandboxBill(db, staff, config.dispatchVenue, key, now)).kind, 'not_cancellable');
      assert.equal(await linkStripeSession(db, row, stripeId), true);
      const open = async () => Response.json({ id: stripeId, livemode: false, mode: 'payment', status: 'open',
        payment_status: 'unpaid', url: 'https://checkout.stripe.com/synthetic', client_reference_id: row.reference,
        currency: 'aud', amount_total: 800, success_url: `${config.origin}${path(key)}&stripe=returned` });
      assert.deepEqual(await checkAssistedSandboxBill(db, staff, config.dispatchVenue, key, config, open, now),
        { kind: 'open', bill: { totalCents: 800 } });
      assert.equal((await db.collection('guestCheckoutTests').findOne({ reference: first.reference })).receiptDeviceHash, undefined);
      const paid = async () => Response.json({ id: stripeId, livemode: false, mode: 'payment', status: 'complete',
        payment_status: 'paid', payment_intent: 'pi_One', client_reference_id: row.reference,
        currency: 'aud', amount_total: 800, success_url: `${config.origin}${path(key)}&stripe=returned` });
      const afterExpiry = new Date(now.getTime() + 16 * 60_000);
      const results = await Promise.all([
        reconcileSandboxCheckoutCompletion(db, config, stripeId, paid),
        checkAssistedSandboxBill(db, staff, config.dispatchVenue, key, config, paid, afterExpiry),
        recoverGuestCheckout(db, channel, key, config, path(key), paid, afterExpiry),
      ]);
      assert.deepEqual(results, ['acknowledged', { kind: 'paid', dispatch: 'sent', bill: { totalCents: 800 } }, { kind: 'paid', dispatch: 'sent' }]);
      assert.deepEqual(await check(staff, key, afterExpiry), { kind: 'paid', dispatch: 'sent', bill: { totalCents: 800 } });
      assert.equal(await db.collection('orders').countDocuments(), 1);
      assert.equal(await db.collection('tickets').countDocuments(), 1);
      const order = await db.collection('orders').findOne();
      assert.equal(order.reference, first.reference);
      assert.equal(order.origin, 'staff');
      assert.equal(String(order.submittedBy), String(runner));
      assert.equal(String(order.tableId), String(table));
    } finally { await db.dropDatabase(); await client.close(); }
  });
