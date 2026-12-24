import { recordSecurityEvent } from './security-monitor.mjs';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { previewCheckoutConfig, reconcileSandboxCheckoutCompletion } from './guest-checkout.mjs';

const toleranceSeconds = 300;
const maxBytes = 256 * 1024;
const reply = (status, kind) => {
  if (status === 400 || status === 413) recordSecurityEvent('payment_webhook_rejected', 'stripe_webhook');
  if (status === 503) recordSecurityEvent('payment_dispatch_uncertain', 'stripe_webhook');
  return Response.json({ kind }, { status, headers: { 'Cache-Control': 'no-store' } });
};

export function verifiedStripeEvent(raw, header, secret, now = Date.now()) {
  if (typeof header !== 'string' || header.length > 2048) return null;
  const fields = header.split(',').map(part => part.trim());
  const timestamps = fields.filter(part => part.startsWith('t='));
  if (timestamps.length !== 1 || !/^t=\d{1,12}$/.test(timestamps[0])) return null;
  const stamp = timestamps[0].slice(2);
  if (Math.abs(Math.floor(now / 1000) - Number(stamp)) > toleranceSeconds) return null;
  const signatures = fields.filter(part => /^v1=[a-f0-9]{64}$/.test(part));
  const expected = createHmac('sha256', secret).update(`${stamp}.`).update(raw).digest();
  if (!signatures.some(sig => timingSafeEqual(expected, Buffer.from(sig.slice(3), 'hex')))) return null;
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)); }
  catch { return null; }
}

async function readRawBody(request) {
  const reader = request.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) return Buffer.concat(chunks, size);
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
}

export async function handleStripeSandboxWebhook(request, { database, env = process.env, send = fetch, now = Date.now() }) {
  const config = previewCheckoutConfig(env);
  const secret = env.STRIPE_SANDBOX_WEBHOOK_SIGNING_SECRET;
  // An absent dispatch gate still permits signed settlement into a hold for
  // previously scoped Sandbox bills. Reject an explicitly different venue.
  if (env.VERCEL_ENV !== 'preview' || !config || (!config.dispatchVenue && Boolean(env.SANDBOX_KITCHEN_DISPATCH_VENUE)) ||
      typeof secret !== 'string' || !/^whsec_[A-Za-z0-9]{16,200}$/.test(secret)) return reply(404, 'unavailable');
  const signature = request.headers.get('stripe-signature');
  if (!signature) return reply(400, 'invalid_event');

  let raw;
  try { raw = await readRawBody(request); } catch { return reply(400, 'invalid_event'); }
  if (raw === null) return reply(413, 'invalid_event');
  const event = verifiedStripeEvent(raw, signature, secret, now);
  if (!event || typeof event.type !== 'string') return reply(400, 'invalid_event');
  const session = event.data?.object;
  if (event.livemode !== false || event.type !== 'checkout.session.completed' ||
      session?.object !== 'checkout.session' || session.livemode !== false ||
      session.payment_status !== 'paid' || typeof session.id !== 'string' ||
      !/^cs_test_[A-Za-z0-9]{10,160}$/.test(session.id)) return reply(200, 'ignored');

  try {
    const result = await reconcileSandboxCheckoutCompletion(await database(), config, session.id, send);
    return result === 'retry' ? reply(503, 'retry') : reply(200, result);
  } catch {
    // Stripe can retry transient DB/provider failures. Do not log the raw event
    // or the callback URL; it contains a private guest bill key.
    return reply(503, 'retry');
  }
}
