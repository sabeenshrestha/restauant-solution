import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import { readSandboxReceipt } from '../src/server/guest-sandbox-receipt.mjs';
import { guestCheckoutSummary, prepareGuestCheckout, previewCheckoutConfig, startGuestCheckout, stripeTestCheckout, validCheckoutKey, recoverGuestCheckout, linkStripeSession } from '../src/server/guest-checkout.mjs';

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
    lines: [{ name: 'Momo', choices: ['Mild'], quantity: 2, unitCents: 900 }],
    cart: { lines: [{ id: 'momo', note: 'Sauce on the side' }] } };
  const success = { id: 'cs_test_SyntheticCheckoutA', mode: 'payment', client_reference_id: row.reference,
    success_url: 'https://preview.example/pay?attempt=a&stripe=returned', livemode: false, currency: 'aud', status: 'open', url: 'https://checkout.stripe.com/c/pay/cs_test_A', amount_total: 1800 };
  const round = 'ce'.repeat(16);
  const redirect = await stripeTestCheckout(config, { ...row, round }, '/pay?attempt=a', async (_, init) => {
    const successUrl = init.body.get('success_url');
    assert.equal(successUrl, `${config.origin}/pay?attempt=a&round=${round}&stripe=returned`);
    assert.equal(init.body.get('cancel_url'), `${config.origin}/pay?attempt=a&round=${round}&stripe=cancelled`);
    return Response.json({ ...success, success_url: successUrl });
  });
  assert.equal(redirect.id, success.id);
  const requests = [];
  const send = async (url, init) => {
    requests.push([url, init.headers['Idempotency-Key'], init.body.toString()]);
    assert.equal(init.body.get('line_items[0][price_data][unit_amount]'), '900');
    assert.equal(init.headers['Stripe-Version'], '2026-11-18.endive');
    assert.equal(init.body.get('allowed_payment_method_types[0]'), 'card');
    assert.equal(init.body.has('payment_method_types[0]'), false);
    assert.equal(init.body.get('line_items[0][quantity]'), '2');
    assert.equal(init.body.get('line_items[0][price_data][product_data][description]'), 'Mild');
    assert.equal(init.body.toString().includes('Sauce'), false);
    assert.equal(init.body.get('success_url'), 'https://preview.example/pay?attempt=a&stripe=returned');
    return Response.json(success);
  };
  assert.deepEqual(await stripeTestCheckout(config, row, '/pay?attempt=a', send), { id: success.id, url: success.url });
  assert.deepEqual(await stripeTestCheckout(config, row, '/pay?attempt=a', send), { id: success.id, url: success.url });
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
    const receiptDevice = 'a1'.repeat(32), otherDevice = 'b2'.repeat(32);
    assert.deepEqual(await prepareGuestCheckout(db, token, key, cart, now, receiptDevice), { kind: 'prepared', receiptGranted: true });
    assert.deepEqual(await prepareGuestCheckout(db, token, key, cart, now, otherDevice), { kind: 'prepared' });
    assert.equal((await guestCheckoutSummary(db, token, key, now, receiptDevice)).receiptAvailable, true);
    assert.equal((await guestCheckoutSummary(db, token, key, now, otherDevice)).receiptAvailable, false);
    assert.equal(await readSandboxReceipt(db, token, key, receiptDevice), null);
    assert.equal((await prepareGuestCheckout(db, token, key, { ...cart, revision: 2 }, now)).kind, 'mismatch');
    assert.equal(await guestCheckoutSummary(db, 'B'.repeat(43), key, now), null);
    assert.equal((await guestCheckoutSummary(db, token, key, now)).state, 'ready');
    const renewalKey = 'e'.repeat(64), round = 'ab'.repeat(16);
    const later = new Date(+now + 16 * 60000);
    await prepareGuestCheckout(db, token, renewalKey, cart, now, receiptDevice, round);
    const summary = () => guestCheckoutSummary(db, token, renewalKey, later, receiptDevice);
    const noteKey = 'f'.repeat(64);
    const withNote = note => ({ ...cart, lines: [{ ...cart.lines[0], note }] });
    const original = withNote('Mild'), edited = withNote('Extra sauce');
    const prepareNote = (draft, at, owner = receiptDevice) =>
      prepareGuestCheckout(db, token, noteKey, draft, at, owner, round);
    await prepareNote(original, now);
    const initial = await guestCheckoutSummary(db, token, noteKey, now, receiptDevice);
    assert.equal((await prepareNote(edited, later, otherDevice)).kind, 'mismatch');
    assert.equal((await prepareNote({ ...edited, revision: 2 }, later)).kind, 'mismatch');
    assert.equal((await prepareNote(edited, later)).kind, 'prepared');
    const renewed = await guestCheckoutSummary(db, token, noteKey, later, receiptDevice);
    assert.deepEqual(renewed, initial);
    assert.equal((await prepareNote(edited, later)).kind, 'prepared');
    const laterAgain = new Date(+later + 16 * 60000);
    assert.equal((await prepareNote(cart, laterAgain)).kind, 'prepared');
    const last = new Date(+laterAgain + 16 * 60000);
    assert.equal((await prepareNote(edited, last)).kind, 'prepared');
    const openedNote = await startGuestCheckout(db, token, noteKey, last, config);
    assert.deepEqual(openedNote.row.cart, edited);
    assert.equal((await prepareNote(original, new Date(+last + 16 * 60000))).kind, 'mismatch');
    const expired = await summary();
    assert.equal(expired.state, 'expired');
    await prepareGuestCheckout(db, token, renewalKey, cart, later, otherDevice);
    assert.equal((await summary()).state, 'expired');
    await Promise.all([1, 2].map(() => prepareGuestCheckout(db, token, renewalKey, cart, later, receiptDevice, round)));
    assert.equal((await summary()).state, 'ready');
    assert.equal((await summary()).reference, expired.reference);
    assert.equal((await summary()).round, round);
    const opened = await startGuestCheckout(db, token, renewalKey, later, config);
    assert.equal(opened.row.round, round);
    const afterStart = new Date(+later + 16 * 60000);
    await prepareGuestCheckout(db, token, renewalKey, cart, afterStart, receiptDevice);
    assert.equal((await guestCheckoutSummary(db, token, renewalKey, afterStart, receiptDevice)).state, 'uncertain');
    const [one, two] = await Promise.all([startGuestCheckout(db, token, key, now), startGuestCheckout(db, token, key, new Date(now.getTime() + 100))]);
    assert.equal(one.row._id, two.row._id);
    assert.equal(one.row.startedAt.getTime(), two.row.startedAt.getTime());
    assert.equal((await guestCheckoutSummary(db, token, key, now)).state, 'started');
    assert.equal((await guestCheckoutSummary(db, token, key, new Date(now.getTime() + 16 * 60_000))).state, 'uncertain');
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
    const path = `/t/${token}/pay?attempt=${key}`;
    const expected = { id: 'cs_test_SyntheticCheckoutA', livemode: false, mode: 'payment',
      amount_total: cart.totalCents, currency: 'aud', client_reference_id: one.row.reference,
      success_url: `${config.origin}${path}&stripe=returned`, status: 'complete',
      payment_status: 'paid', payment_intent: 'pi_SyntheticA' };
    const status = async (fixture, hasMore = false) => recoverGuestCheckout(db, token, key, config, path, async (url, options) => {
      assert.equal(options.method, undefined); // Never start a payment to check an outcome.
      const requestUrl = new URL(url);
      assert.equal(requestUrl.origin, 'https://api.stripe.com');
      if (requestUrl.pathname.endsWith('/sessions')) {
        assert.equal(requestUrl.searchParams.get('created[gte]'), String(now.getTime() / 1000 - 5));
        return Response.json({ data: Array.isArray(fixture) ? fixture : [fixture], has_more: hasMore });
      }
      assert.equal(requestUrl.pathname, `/v1/checkout/sessions/${expected.id}`);
      return Response.json(fixture);
    });
    for (const foreign of [{ livemode: true }, { amount_total: 1801 }, { currency: 'usd' },
      { success_url: `${config.origin}/other` }, { client_reference_id: 'ORD-WRONG' }]) {
      assert.deepEqual(await status({ ...expected, ...foreign }), { kind: 'checking' });
    }
    assert.deepEqual(await status([expected, { ...expected, id: 'cs_test_SyntheticCheckoutB' }]), { kind: 'checking' });
    let pages = 0;
    const exhaustive = await recoverGuestCheckout(db, token, key, config, path, async () => {
      pages++;
      return Response.json({ data: [{ ...expected, id: `cs_test_SyntheticCheckout${pages}` }], has_more: true });
    });
    assert.equal(pages, 2);
    assert.equal(exhaustive.kind, 'checking');
    assert.equal((await guestCheckoutSummary(db, token, key, now)).state, 'started');
    const openUrl = 'https://checkout.stripe.com/g/pay/cs_test_SyntheticCheckoutA';
    assert.deepEqual(await status({ ...expected, status: 'open', payment_status: 'unpaid', url: openUrl }), { kind: 'open', url: openUrl });
    assert.equal(await linkStripeSession(db, one.row, 'cs_test_DifferentCheckout'), false);
    assert.deepEqual(await status({ ...expected, status: 'expired', payment_status: 'unpaid', payment_intent: null }), { kind: 'retryable', checkoutGeneration: 0 });
    assert.deepEqual(await status({ ...expected, payment_status: 'unpaid' }), { kind: 'checking' });
    assert.deepEqual(await status({ ...expected, id: 'cs_test_SyntheticCheckoutB' }), { kind: 'checking' });
    assert.deepEqual(await Promise.all([status(expected), status(expected)]), [{ kind: 'paid' }, { kind: 'paid' }]);
    assert.equal((await guestCheckoutSummary(db, token, key, now)).state, 'paid');
    const receipt = await readSandboxReceipt(db, token, key, receiptDevice);
    assert.equal(receipt.reference, one.row.reference);
    assert.equal(receipt.totalCents, cart.totalCents);
    assert.equal(receipt.table.tableLabel, 'Table 12');
    assert.equal(await readSandboxReceipt(db, token, key, otherDevice), null);
    assert.deepEqual(await recoverGuestCheckout(db, token, key, config, path, async () => assert.fail('Paid is durable')), { kind: 'paid' });
    assert.equal((await startGuestCheckout(db, token, key, now)).row.stripeSessionId, expected.id);
    assert.equal(await db.collection('guestCheckoutTests').countDocuments({ paidConfirmedAt: { $exists: true } }), 1);
    assert.equal(await db.collection('tickets').countDocuments(), 0);
    assert.equal(await db.collection('orders').countDocuments(), 0);
  } finally {
    await db.dropDatabase();
    await client.close();
  }
});
