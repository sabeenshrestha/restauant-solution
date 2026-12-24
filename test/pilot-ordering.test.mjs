import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import { linkStripeSession, prepareGuestCheckout, recoverGuestCheckout, startGuestCheckout } from '../src/server/guest-checkout.mjs';
import { readSandboxReceipt } from '../src/server/guest-sandbox-receipt.mjs';
import { publicView } from '../src/server/menu.mjs';
import { handleStripeSandboxWebhook } from '../src/server/stripe-sandbox-webhook.mjs';

test('two diners at one table pay separately; no-return webhook routes the frozen grill/bar deal once',
  { skip: !process.env.STAFF_TEST_MONGO_URI }, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`pilot_ordering_${randomBytes(6).toString('hex')}`);
  const venueId = new ObjectId();
  const tableId = new ObjectId();
  const now = new Date('2026-12-17T03:00:00Z');
  const token = 'A'.repeat(43);
  const zone = 'Australia/Sydney';
  const config = { origin: 'https://preview.example', key: ['sk', 'test', randomBytes(24).toString('hex')].join('_'), dispatchVenue: 'shrestha-family-test' };
  const signingSecret = ['whsec', randomBytes(24).toString('hex')].join('_');
  const env = { VERCEL_ENV: 'preview', GUEST_CHECKOUT_TEST_ENABLED: 'true', STAFF_APP_URL: config.origin,
    STRIPE_CHECKOUT_TEST_KEY: config.key, SANDBOX_KITCHEN_DISPATCH_VENUE: config.dispatchVenue,
    STRIPE_SANDBOX_WEBHOOK_SIGNING_SECRET: signingSecret };
  const dish = (id, name, priceCents, stationId) => ({ id, name, priceCents, stationId, categoryId: 'mains', allergens: [], dietary: [] });
  const menu = { _id: venueId, venueId, revision: 1, categories: [{ id: 'mains', name: 'Mains', windows: [] }], items: [
    dish('burger', 'Burger', 2200, 'grill'), dish('drink', 'Lemonade', 500, 'bar'),
    { ...dish('deal', 'Grill and bar deal', 2500, 'grill'), dealComponents: [
      { itemId: 'burger', stationId: 'grill', quantity: 1, shareCents: 1900 },
      { itemId: 'drink', stationId: 'bar', quantity: 2, shareCents: 300 },
    ] },
  ] };
  const dealKey = publicView(menu, zone, now).items.find(item => item.id === 'deal').dealKey;
  const diners = [
    { key: 'a'.repeat(64), device: '1'.repeat(64), id: 'cs_test_FirstPilotDiner', pi: 'pi_FirstPilotDiner',
      cart: { revision: 1, totalCents: 5000, lines: [{ id: 'deal', dealKey, quantity: 2, unitPriceCents: 2500 }] } },
    { key: 'b'.repeat(64), device: '2'.repeat(64), id: 'cs_test_SecondPilotDiner', pi: 'pi_SecondPilotDiner',
      cart: { revision: 1, totalCents: 500, lines: [{ id: 'drink', quantity: 1, unitPriceCents: 500 }] } },
  ];
  const pathFor = diner => `/t/${token}/pay?attempt=${diner.key}`;
  try {
    await db.collection('venues').insertOne({ _id: venueId, publicId: config.dispatchVenue, name: 'Pilot fixture',
      timeZone: zone, floors: [{ id: 'floor', name: 'Upstairs' }],
      stations: [{ id: 'grill', name: 'Grill', type: 'kitchen' }, { id: 'bar', name: 'Bar', type: 'bar' }],
      serviceHours: [{ day: 3, opensAt: '00:00', closesAt: '23:59' }] });
    await db.collection('diningTables').insertOne({ _id: tableId, venueId, publicId: 'table12', label: 'Table 12', floorId: 'floor',
      orderingTokenDigest: createHash('sha256').update(token).digest('hex') });
    await db.collection('menus').insertOne(menu);
    await Promise.all(diners.map(async diner => {
      assert.deepEqual(await prepareGuestCheckout(db, token, diner.key, diner.cart, now, diner.device),
        { kind: 'prepared', receiptGranted: true });
      const { row } = await startGuestCheckout(db, token, diner.key, now, config);
      assert.ok(row);
      diner.row = row;
      assert.equal(await linkStripeSession(db, row, diner.id), true);
      diner.send = async () => Response.json({ id: diner.id, livemode: false, mode: 'payment', status: 'complete',
        payment_status: 'paid', payment_intent: diner.pi, client_reference_id: row.reference, currency: 'aud',
        amount_total: diner.cart.totalCents, success_url: `${config.origin}${pathFor(diner)}&stripe=returned` });
    }));
    const [first, second] = diners;
    assert.notEqual(first.row.reference, second.row.reference);
    assert.equal(await db.collection('orders').countDocuments(), 0);

    // A later menu edit does not rewrite the price, names, portions or routing paid for.
    await db.collection('menus').updateOne({ _id: venueId }, { $set: {
      revision: 2, 'items.0.name': 'Renamed burger', 'items.2.priceCents': 3000,
      'items.2.dealComponents.0.stationId': 'bar', 'items.2.dealComponents.0.shareCents': 2400,
    } });
    const stamp = Math.floor(now.getTime() / 1000);
    const body = JSON.stringify({ id: 'evt_PilotDiner', type: 'checkout.session.completed', livemode: false,
      data: { object: { id: first.id, object: 'checkout.session', livemode: false, payment_status: 'paid' } } });
    const signature = createHmac('sha256', signingSecret).update(`${stamp}.`).update(body).digest('hex');
    const webhook = async () => {
      const req = new Request(`${config.origin}/api/v1/webhooks/stripe`, { method: 'POST', body,
        headers: { 'Stripe-Signature': `t=${stamp},v1=${signature}` } });
      const response = await handleStripeSandboxWebhook(req, { database: async () => db, env, send: first.send, now: now.getTime() });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { kind: 'acknowledged' });
    };
    await Promise.all([webhook(), webhook()]);
    const firstOrder = await db.collection('orders').findOne({ reference: first.row.reference });
    assert.equal(await db.collection('orders').countDocuments(), 1);
    assert.equal(firstOrder.totalCents, 5000);
    assert.equal(await db.collection('paymentAttempts').countDocuments({ venueId, orderId: firstOrder._id }), 1);
    assert.deepEqual(firstOrder.lines[0].components.map(part => [part.name, part.stationId, part.quantity, part.shareCents]),
      [['Burger', 'grill', 1, 1900], ['Lemonade', 'bar', 2, 300]]);
    const ticketRows = order => db.collection('tickets').find({ orderId: order._id }).sort({ stationId: 1 }).toArray();
    assert.deepEqual((await ticketRows(firstOrder)).map(t => [t.stationId, t.purchasedQty, t.stages]),
      [['bar', 4, { sent: 4 }], ['grill', 2, { sent: 2 }]]);
    assert.equal(await readSandboxReceipt(db, token, second.key, second.device), null);

    assert.deepEqual(await recoverGuestCheckout(db, token, second.key, config, pathFor(second), second.send, now),
      { kind: 'paid', dispatch: 'sent' });
    const secondOrder = await db.collection('orders').findOne({ reference: second.row.reference });
    assert.equal(await db.collection('orders').countDocuments(), 2);
    assert.equal(firstOrder.tableId.toString(), secondOrder.tableId.toString());
    assert.equal(await db.collection('paymentAttempts').countDocuments({ venueId, orderId: secondOrder._id }), 1);
    assert.deepEqual((await ticketRows(secondOrder)).map(t => [t.stationId, t.stages]), [['bar', { sent: 1 }]]);
    for (const [diner, other] of [[first, second], [second, first]]) {
      const receipt = await readSandboxReceipt(db, token, diner.key, diner.device);
      assert.equal(receipt.reference, diner.row.reference);
      assert.equal(receipt.totalCents, diner.cart.totalCents);
      assert.equal(await readSandboxReceipt(db, token, diner.key, other.device), null);
    }
  } finally {
    await db.dropDatabase();
    await client.close();
  }
});
