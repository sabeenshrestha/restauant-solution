const api = 'https://api.stripe.com/v1';
const stripeVersion = '2026-11-18.endive';
const paymentIntentId = /^pi_[A-Za-z0-9]{4,160}$/;
const refundId = /^re_[A-Za-z0-9]{4,160}$/;
const operationId = /^[a-f0-9]{64}$/;
const retryWindowMs = 23 * 60 * 60_000;

export function sandboxRefundConfig(origin, env = process.env) {
  if (env.VERCEL_ENV !== 'preview' || env.STRIPE_SANDBOX_REFUNDS_ENABLED !== 'true' ||
      env.GUEST_CHECKOUT_TEST_ENABLED !== 'true' || env.SANDBOX_KITCHEN_DISPATCH_VENUE !== 'shrestha-family-test' ||
      !/^(?:sk|rk)_test_[A-Za-z0-9]+$/.test(env.STRIPE_CHECKOUT_TEST_KEY ?? '')) return null;
  try {
    const url = new URL(env.STAFF_APP_URL);
    if (url.protocol !== 'https:' || url.username || url.password || url.origin !== origin) return null;
    return { key: env.STRIPE_CHECKOUT_TEST_KEY, venue: env.SANDBOX_KITCHEN_DISPATCH_VENUE };
  } catch { return null; }
}

export const isSandboxRefundPayment = payment => payment?.mode === 'stripe-sandbox' &&
  typeof payment.paymentIntentId === 'string' && paymentIntentId.test(payment.paymentIntentId);

export async function resolveSandboxRefund(config, refund, payment, now, send = fetch) {
  if (!config || !/^(?:sk|rk)_test_[A-Za-z0-9]+$/.test(config.key) ||
      !isSandboxRefundPayment(payment) || !operationId.test(refund._id) ||
      !Number.isSafeInteger(refund.requestedCents) || refund.requestedCents < 1 ||
      refund.requestedCents > payment.amountCents || payment.currency !== 'AUD') return null;
  const headers = { Authorization: `Bearer ${config.key}`, 'Stripe-Version': stripeVersion };
  const get = async (path, init = {}) => {
    const response = await send(`${api}${path}`, { redirect: 'error', cache: 'no-store',
      signal: AbortSignal.timeout(7000), ...init, headers: { ...headers, ...init.headers } });
    return response.ok ? response.json() : null;
  };
  const bound = row => row?.object === 'refund' && refundId.test(row.id) && row.livemode !== true &&
    row.payment_intent === payment.paymentIntentId && row.amount === refund.requestedCents && row.currency === 'aud' &&
    row.metadata?.refund_operation === refund._id;
  try {
    const intent = await get(`/payment_intents/${payment.paymentIntentId}`);
    if (intent?.id !== payment.paymentIntentId || intent.livemode !== false || intent.status !== 'succeeded' ||
        intent.currency !== 'aud' || intent.amount_received !== payment.amountCents) return null;
    let result;
    if (refund.stripeRefundId) {
      if (!refundId.test(refund.stripeRefundId)) return null;
      result = await get(`/refunds/${refund.stripeRefundId}`);
      if (result?.id !== refund.stripeRefundId) return null;
    } else if (refund.createdAt instanceof Date && now >= refund.createdAt && now - refund.createdAt < retryWindowMs) {
      // Same stable payload and key for the recorded approval, even after a lost response.
      result = await get('/refunds', { method: 'POST', headers: { 'Idempotency-Key': `s31-sandbox-${refund._id}` },
        body: new URLSearchParams({ payment_intent: payment.paymentIntentId, amount: String(refund.requestedCents),
          'metadata[refund_operation]': refund._id }) });
    } else {
      // After the provider deduplication window, never send another POST.
      const query = new URLSearchParams({ payment_intent: payment.paymentIntentId, limit: '100' });
      let match;
      for (let page = 0; page < 2; page++) {
        const list = await get(`/refunds?${query}`);
        if (!Array.isArray(list?.data) || typeof list.has_more !== 'boolean') return null;
        for (const entry of list.data) {
          if (!bound(entry)) continue;
          if (match && match.id !== entry.id) return null;
          match = entry;
        }
        if (!list.has_more) { result = match; break; }
        const cursor = list.data.at(-1)?.id;
        if (!refundId.test(cursor) || query.get('starting_after') === cursor) return null;
        query.set('starting_after', cursor);
      }
    }
    if (!bound(result) || !['pending', 'requires_action', 'succeeded', 'failed', 'canceled'].includes(result.status)) return null;
    return { id: result.id, status: result.status === 'succeeded' ? 'completed'
      : ['failed', 'canceled'].includes(result.status) ? 'follow_up' : 'pending' };
  } catch {
    // A timeout, API error or malformed response is not proof of failure.
    return null;
  }
}
