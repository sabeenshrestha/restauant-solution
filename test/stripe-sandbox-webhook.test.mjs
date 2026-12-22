import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import { handleStripeSandboxWebhook, verifiedStripeEvent } from '../src/server/stripe-sandbox-webhook.mjs';

const now = 1_797_550_000_000;
const secret = 'whsec_SyntheticSigningSecret';
const env = { VERCEL_ENV: 'preview', GUEST_CHECKOUT_TEST_ENABLED: 'true', STAFF_APP_URL: 'https://preview.example',
  STRIPE_CHECKOUT_TEST_KEY: 'sk_test_Synthetic', SANDBOX_KITCHEN_DISPATCH_VENUE: 'shrestha-family-test',
  STRIPE_SANDBOX_WEBHOOK_SIGNING_SECRET: secret };
const event = { type: 'checkout.session.completed', livemode: false,
  data: { object: { id: 'cs_test_SyntheticCheckout', object: 'checkout.session', livemode: false, payment_status: 'paid' } } };
const signed = (body, timestamp = Math.floor(now / 1000)) => {
  const hex = createHmac('sha256', secret).update(`${timestamp}.`).update(body).digest('hex');
  return `t=${timestamp},v1=${hex}`;
};

test('Stripe signature validates exact raw bytes, the timestamp and multiple v1 signatures', () => {
  const raw = Buffer.from(JSON.stringify(event, null, 2));
  const signature = signed(raw);
  assert.deepEqual(verifiedStripeEvent(raw, signature + ',v1=' + '0'.repeat(64), secret, now), event);
  assert.equal(verifiedStripeEvent(Buffer.from(JSON.stringify(event)), signature, secret, now), null);
  assert.equal(verifiedStripeEvent(raw, signature, 'whsec_other', now), null);
  assert.equal(verifiedStripeEvent(raw, signature, secret, now + 301_000), null);
  assert.equal(verifiedStripeEvent(raw, signature, secret, now - 301_000), null);
  assert.equal(verifiedStripeEvent(raw, signature + ',t=1797550000', secret, now), null);
  assert.equal(verifiedStripeEvent(raw, 't=invalid,v1=abc', secret, now), null);
  assert.equal(verifiedStripeEvent(raw, null, secret, now), null);
  const malformed = Buffer.from('{');
  assert.equal(verifiedStripeEvent(malformed, signed(malformed), secret, now), null);
});

test('webhook fails closed outside enabled Sandbox Preview and ignores unrelated events without a database', async () => {
  const raw = JSON.stringify(event);
  const noDb = async () => assert.fail('Database must not be called');
  const request = (body, signature = signed(body)) => new Request('https://preview.example/api/v1/webhooks/stripe',
    { method: 'POST', body, headers: signature ? { 'stripe-signature': signature } : {} });
  const call = (req, e = env) => handleStripeSandboxWebhook(req, { database: noDb, env: e, now });
  for (const other of [
    { ...env, VERCEL_ENV: 'production' },
    { ...env, STRIPE_SANDBOX_WEBHOOK_SIGNING_SECRET: '' },
    { ...env, SANDBOX_KITCHEN_DISPATCH_VENUE: 'another-venue' },
    { ...env, STRIPE_CHECKOUT_TEST_KEY: 'sk_live_not_allowed' },
  ]) assert.equal((await call(request(raw), other)).status, 404);
  assert.equal((await call(request(raw, null))).status, 400);
  assert.equal((await call(request(raw + ' ', signed(raw)))).status, 400);
  assert.equal((await call(request('x'.repeat(256 * 1024 + 1)))).status, 413);
  for (const e of [
    { ...event, type: 'checkout.session.expired' },
    { ...event, livemode: true },
    { ...event, data: { object: { ...event.data.object, payment_status: 'unpaid' } } },
  ]) {
    const result = await call(request(JSON.stringify(e)));
    assert.equal(result.status, 200);
    assert.equal((await result.json()).kind, 'ignored');
  }
  const failed = await handleStripeSandboxWebhook(request(raw), {
    database: async () => { throw new Error('temporary database failure'); }, env, now,
  });
  assert.equal(failed.status, 503);
});

test('webhook rejection and retry emit redacted security records without touching payment state', async t => {
  const lines = [];
  t.mock.method(console, 'warn', line => lines.push(line));
  const raw = JSON.stringify(event);
  const request = signature => new Request('https://preview.example/api/v1/webhooks/stripe', {
    method: 'POST', body: raw, headers: { 'stripe-signature': signature },
  });
  const rejected = await handleStripeSandboxWebhook(request('invalid'), {
    database: async () => assert.fail('invalid event must not access DB'), env, now,
  });
  assert.equal(rejected.status, 400);
  const unavailable = await handleStripeSandboxWebhook(request(signed(raw)), {
    database: async () => { throw new Error('private diagnostic'); }, env, now,
  });
  assert.equal(unavailable.status, 503);
  assert.deepEqual(lines.map(line => JSON.parse(line).kind),
    ['payment_webhook_rejected', 'payment_dispatch_uncertain']);
  for (const line of lines) {
    assert.equal(line.includes(raw), false);
    assert.equal(line.includes(secret), false);
    assert.equal(line.includes('private diagnostic'), false);
    assert.equal(line.includes(event.data.object.id), false);
  }
});
