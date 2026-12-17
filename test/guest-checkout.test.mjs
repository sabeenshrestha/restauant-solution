import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import { guestCheckoutSummary, prepareGuestCheckout, previewCheckoutConfig, startGuestCheckout, stripeTestCheckout, validCheckoutKey } from '../src/server/guest-checkout.mjs';

const config = { origin: 'https://preview.example', key: 'sk_test_Synthetic' };
const now = new Date('2026-12-16T03:00:00Z');
const cart = { revision: 1, totalCents: 1800, lines: [{ id: 'momo', quantity: 2, unitPriceCents: 900 }] };

test('test checkout requires opt-in, a test credential and Preview or local development', () => {
  const env = { GUEST_CHECKOUT_TEST_ENABLED: 'true', STRIPE_CHECKOUT_TEST_KEY: config.key, STAFF_APP_URL: config.origin, VERCEL_ENV: 'preview' };
  assert.deepEqual(previewCheckoutConfig(env), config);
  for (const bad of [{ VERCEL_ENV: 'production' }, { VERCEL_ENV: 'development' }, { VERCEL_ENV: undefined },
    { GUEST_CHECKOUT_TEST_ENABLED: 'false' }, { STRIPE_CHECKOUT_TEST_KEY: 'sk_live_Synthetic' },
    { STAFF_APP_URL: 'http://invalid.test' }, { STAFF_APP_URL: 'https://person@preview.example' }, { STAFF_APP_URL: 'bad' }]) {
    assert.equal(previewCheckoutConfig({ ...env, ...bad }), null);
  }
  assert.equal(previewCheckoutConfig({ ...env, VERCEL_ENV: undefined, NODE_ENV: 'development', STAFF_APP_URL: 'http://localhost:8080' }).origin, 'http://localhost:8080');
  assert.equal(validCheckoutKey(null), false);
  assert.equal(validCheckoutKey('a'.repeat(64)), true);
});

test('Stripe receives stable test-only pricing parameters; unverified/unexpected replies cannot redirect guests', async () => {
  const row = { _id: '88', reference: 'ORD-A', startedAt: now, totalCents: 1800,
    lines: [{ name: 'Momo', choices: ['Mild'], quantity: 2, unitCents: 900 }] };
  const success = { livemode: false, currency: 'aud', status: 'open', url: 'https://checkout.stripe.com/c/pay/cs_test_A', amount_total: 1800 };
  const requests = [];
  const send = async (url, init) => {
    requests.push([url, init.headers['Idempotency-Key'], init.body.toString()]);
    assert.equal(init.body.get('line_items[0][price_data][unit_amount]'), '900');
    assert.equal(init.headers['Stripe-Version'], '2026-11-18.endive');
    assert.equal(init.body.get('allowed_payment_method_types[0]'), 'card');
    assert.equal(init.body.has('payment_method_types[0]'), false);
    assert.equal(init.body.get('line_items[0][quantity]'), '2');
    assert.equal(init.body.get('line_items[0][price_data][product_data][description]'), 'Mild');
    assert.equal(init.body.get('success_url'), 'https://preview.example/pay?attempt=a&stripe=returned');
    return Response.json(success);
  };
  assert.equal(await stripeTestCheckout(config, row, '/pay?attempt=a', send), success.url);
  assert.equal(await stripeTestCheckout(config, row, '/pay?attempt=a', send), success.url);
  assert.deepEqual(requests[0], requests[1]);
  for (const variant of [{ livemode: true }, { amount_total: 1801 }, { currency: 'usd' }, { status: 'complete' },
    { url: undefined }, { url: 'https://checkout.stripe.com.example/c/pay' }]) {
    assert.equal(await stripeTestCheckout(config, row, '/pay?attempt=a', async () => Response.json({ ...success, ...variant })), null);
  }
  assert.equal(await stripeTestCheckout(config, row, '/pay?attempt=a', async () => new Response('', { status: 500 })), null);
});

test('Preview bill reserves one attempt, checking current service, table QR, catalogue and scope', { skip: !process.env.STAFF_TEST_MONGO_URI }, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`rs_s13_test_${randomBytes(5).toString('hex')}`);
  const venueId = new ObjectId();
  const token = 'A'.repeat(43);
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const key = 'a'.repeat(64), other = 'b'.repeat(64), stale = 'c'.repeat(64), paused = 'd'.repeat(64);
  try {
    await db.collection('venues').insertOne({ _id: venueId, publicId: 'test', name: 'Test venue', active: true,
      timeZone: 'Australia/Sydney', floors: [{ id: 'floor', name: 'Upstairs' }],
      serviceHours: [{ day: 2, opensAt: '00:00', closesAt: '23:59' }] });
    await db.collection('diningTables').insertOne({ venueId, publicId: 't1', floorId: 'floor', label: 'Table 12', orderingTokenDigest: tokenHash });
    const menu = { _id: venueId, venueId, revision: 1, categories: [{ id: 'mains', name: 'Mains', windows: [] }],
      items: [{ id: 'momo', categoryId: 'mains', name: 'Momo', priceCents: 900 }] };
    await db.collection('menus').insertOne(menu);
    assert.equal((await prepareGuestCheckout(db, token, key, cart, now)).kind, 'prepared');
    assert.equal((await prepareGuestCheckout(db, token, key, { ...cart, revision: 2 }, now)).kind, 'mismatch');
    assert.equal(await guestCheckoutSummary(db, 'B'.repeat(43), key, now), null);
    assert.equal((await guestCheckoutSummary(db, token, key, now)).state, 'ready');
    const [one, two] = await Promise.all([startGuestCheckout(db, token, key, now), startGuestCheckout(db, token, key, new Date(now.getTime() + 100))]);
    assert.equal(one.row._id, two.row._id);
    assert.equal(one.row.startedAt.getTime(), two.row.startedAt.getTime());
    assert.equal((await guestCheckoutSummary(db, token, key, now)).state, 'started');
    assert.equal((await startGuestCheckout(db, token, key, new Date(now.getTime() + 16 * 60_000))).failure.kind, 'expired');
    assert.equal((await prepareGuestCheckout(db, token, other, cart, now)).kind, 'prepared');
    await db.collection('venues').updateOne({ _id: venueId }, { $set: { orderingPaused: true } });
    assert.equal((await startGuestCheckout(db, token, other, now)).failure.kind, 'blocked');
    assert.equal((await prepareGuestCheckout(db, token, paused, cart, now)).kind, 'blocked');
    await db.collection('venues').updateOne({ _id: venueId }, { $set: { orderingPaused: false } });
    assert.equal((await prepareGuestCheckout(db, token, stale, cart, now)).kind, 'prepared');
    await db.collection('menus').updateOne({ _id: venueId }, { $set: { revision: 2, 'items.0.priceCents': 1000 } });
    assert.equal((await startGuestCheckout(db, token, stale, now)).failure.kind, 'changed');
    await db.collection('diningTables').updateOne({ venueId }, { $unset: { orderingTokenDigest: '' } });
    assert.equal((await startGuestCheckout(db, token, other, now)).failure.kind, 'table_unavailable');
    assert.equal(await db.collection('orders').countDocuments(), 0);
  } finally {
    await db.dropDatabase();
    await client.close();
  }
});
