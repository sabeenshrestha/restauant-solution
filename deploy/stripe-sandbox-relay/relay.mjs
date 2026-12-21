const target = 'https://restaurant.preview.sabeenshrestha.info/api/v1/webhooks/stripe';
const limit = 256 * 1024;
const reply = (status, kind) => Response.json({ kind }, { status, headers: { 'Cache-Control': 'no-store' } });

async function readBounded(body) {
  if (!body) return Buffer.alloc(0);
  const reader = body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return Buffer.concat(chunks, size);
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}

export async function relayStripeSandbox(request, { verify, oidc, send = fetch, env = process.env }) {
  if (new URL(request.url).pathname !== '/api/stripe') return reply(404, 'unavailable');
  if (request.method !== 'POST') return reply(405, 'method_not_allowed');
  const secret = env.STRIPE_SANDBOX_WEBHOOK_SIGNING_SECRET;
  if (env.VERCEL_ENV !== 'production' || env.RESTAURANT_SANDBOX_RELAY_ENABLED !== 'true' ||
      typeof secret !== 'string' || !/^whsec_[A-Za-z0-9]{16,200}$/.test(secret)) return reply(404, 'unavailable');

  const signature = request.headers.get('stripe-signature');
  if (!signature || signature.length > 2048) return reply(400, 'invalid_event');
  let body, event;
  try {
    body = await readBounded(request.body);
    if (body === null) return reply(413, 'invalid_event');
    event = verify(body, signature, secret);
  } catch {
    return reply(400, 'invalid_event');
  }
  const session = event?.data?.object;
  if (event?.object !== 'event' || event.livemode !== false || event.type !== 'checkout.session.completed' ||
      session?.object !== 'checkout.session' || session.livemode !== false || session.payment_status !== 'paid' ||
      typeof session.id !== 'string' || !/^cs_test_[A-Za-z0-9]{10,160}$/.test(session.id)) return reply(200, 'ignored');

  try {
    const token = await oidc();
    if (!token) return reply(503, 'retry');
    const upstream = await send(target, {
      method: 'POST', body,
      headers: { 'Content-Type': 'application/json', 'Stripe-Signature': signature, 'x-vercel-trusted-oidc-idp-token': token },
      redirect: 'error', signal: AbortSignal.timeout(15_000),
    });
    const result = upstream.status === 200 ? await upstream.json() : null;
    if (result?.kind === 'acknowledged' || result?.kind === 'ignored') return reply(200, result.kind);
  } catch {
    // Do not log the event, the service token, or the upstream response.
  }
  // Never acknowledge upstream failures or an HTML login response to Stripe.
  return reply(503, 'retry');
}
