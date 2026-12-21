import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { relayStripeSandbox } from '../deploy/stripe-sandbox-relay/relay.mjs';

const env = { VERCEL_ENV: 'production', RESTAURANT_SANDBOX_RELAY_ENABLED: 'true',
  STRIPE_SANDBOX_WEBHOOK_SIGNING_SECRET: `whsec_${randomUUID().replaceAll('-', '')}` };
const event = { object: 'event', type: 'checkout.session.completed', livemode: false,
  data: { object: { object: 'checkout.session', livemode: false, payment_status: 'paid', id: 'cs_test_syntheticcheckout123' } } };
const raw = JSON.stringify(event, null, 2);
const req = ({ body = raw, method = 'POST', path = '/api/stripe?target=ignored', signed = true } = {}) =>
  new Request('https://sandbox-relay.example.test' + path, { method,
    headers: { ...(signed && { 'stripe-signature': 'test-signature' }), 'x-vercel-trusted-oidc-idp-token': 'untrusted-inbound' },
    ...(method === 'POST' && { body }) });
const run = (request, deps = {}) => relayStripeSandbox(request, {
  env, verify: bytes => JSON.parse(bytes.toString()), oidc: async () => 'service-identity',
  send: () => { throw new Error('must not call Preview'); }, ...deps,
});

test('forwards exact signed bytes only to the fixed Preview endpoint', async () => {
  const response = await run(req(), {
    verify: (bytes, signature, secret) => {
      assert.equal(bytes.toString(), raw);
      assert.equal(signature, 'test-signature');
      assert.equal(secret, env.STRIPE_SANDBOX_WEBHOOK_SIGNING_SECRET);
      return event;
    },
    send: async (target, opts) => {
      assert.equal(target, 'https://restaurant.preview.sabeenshrestha.info/api/v1/webhooks/stripe');
      assert.equal(opts.body.toString(), raw);
      assert.equal(opts.headers['Stripe-Signature'], 'test-signature');
      assert.equal(opts.headers['x-vercel-trusted-oidc-idp-token'], 'service-identity');
      assert.equal(opts.redirect, 'error');
      return Response.json({ kind: 'acknowledged', internal: 'not returned' });
    },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { kind: 'acknowledged' });
});

test('rejects invalid or disabled inputs before forwarding', async () => {
  assert.equal((await run(req({ signed: false }))).status, 400);
  assert.equal((await run(req(), { verify: () => { throw new Error('invalid'); } })).status, 400);
  assert.equal((await run(req({ method: 'GET' }))).status, 405);
  assert.equal((await run(req({ path: '/staff' }))).status, 404);
  assert.equal((await run(req(), { env: { ...env, VERCEL_ENV: 'preview' } })).status, 404);
  assert.equal((await run(req(), { env: { ...env, RESTAURANT_SANDBOX_RELAY_ENABLED: 'false' } })).status, 404);
  assert.equal((await run(req({ body: 'a'.repeat(256 * 1024 + 1) }))).status, 413);
});

test('ignores live, unpaid, and unrelated events without forwarding', async () => {
  for (const changed of [
    { ...event, livemode: true },
    { ...event, type: 'payment_intent.succeeded' },
    { ...event, data: { object: { ...event.data.object, payment_status: 'unpaid' } } },
  ]) {
    const response = await run(req({ body: JSON.stringify(changed) }));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { kind: 'ignored' });
  }
});

test('unavailable service identity and rejected, HTML, or failed upstream responses stay retryable', async () => {
  assert.equal((await run(req(), { oidc: async () => '' })).status, 503);
  for (const send of [
    () => new Response(null, { status: 401 }),
    () => new Response(null, { status: 404 }),
    () => new Response(null, { status: 503 }),
    () => new Response('<h1>Log in</h1>', { status: 200 }),
    () => { throw new Error('unavailable'); },
  ]) {
    const response = await run(req(), { send });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { kind: 'retry' });
  }
});
