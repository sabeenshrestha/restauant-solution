import { createHash, randomBytes } from 'node:crypto';
import { checkoutLines, reviewGuestCart } from './cart-review.mjs';
import { readGuestMenuInSnapshot } from './menu.mjs';
import { runSnapshot } from './table-qr.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
export const validCheckoutKey = key => typeof key === 'string' && /^[a-f0-9]{64}$/.test(key);
const active = { $ne: false };
const minute = 60_000;
const collection = 'guestCheckoutTests';

export function previewCheckoutConfig(env = process.env) {
  if (env.GUEST_CHECKOUT_TEST_ENABLED !== 'true' ||
    !/^(?:sk|rk)_test_[A-Za-z0-9]+$/.test(env.STRIPE_CHECKOUT_TEST_KEY ?? '')) return null;
  const local = !env.VERCEL_ENV && env.NODE_ENV === 'development';
  if (!local && env.VERCEL_ENV !== 'preview') return null;
  try {
    const url = new URL(env.STAFF_APP_URL);
    if (url.username || url.password || (url.protocol !== 'https:' &&
      !(local && url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname)))) return null;
    return { origin: url.origin, key: env.STRIPE_CHECKOUT_TEST_KEY };
  } catch { return null; }
}

const notFound = { kind: 'table_unavailable' };
const close = { kind: 'expired' };
const mismatch = { kind: 'mismatch' };
const checkoutId = (token, key) => digest(`s13:v1:${token}:${key}`);
const startWindow = 15 * minute;
const mayReplay = (row, now) => now.getTime() - row.startedAt.getTime() < 15 * minute;
const readCartEligibility = async (db, token, cart, now, session) => {
  const snapshot = await readGuestMenuInSnapshot(db, token, now, session, true);
  if (!snapshot) return { failure: notFound };
  if (snapshot.ordering !== 'open') return { failure: { kind: 'blocked', reason: snapshot.ordering } };
  const review = reviewGuestCart(cart, snapshot.menu);
  if (review.kind !== 'ready') return { failure: review };
  // Stripe Checkout supports up to 100 lines. This slice only allows a positive bill.
  if (cart.lines.length > 100 || review.totalCents < 50 || review.totalCents > 99_999_999) return { failure: { kind: 'amount_unavailable' } };
  return { snapshot, lines: checkoutLines(cart, snapshot.menu) };
};

export async function prepareGuestCheckout(db, token, key, cart, now = new Date()) {
  const _id = checkoutId(token, key);
  const cartHash = digest(JSON.stringify(cart));
  try {
    return await runSnapshot(db, async session => {
      const rows = db.collection(collection);
      const row = await rows.findOne({ _id }, { session });
      if (row) return row.cartHash === cartHash ? { kind: 'prepared' } : mismatch;
      const { snapshot, lines, failure } = await readCartEligibility(db, token, cart, now, session);
      if (failure) return failure;
      await rows.insertOne({ _id, cartHash, cart, lines, table: snapshot.table, totalCents: cart.totalCents,
        reference: `ORD-${randomBytes(4).toString('hex').toUpperCase()}`, createdAt: now }, { session });
      return { kind: 'prepared' };
    });
  } catch (error) {
    if (error?.code !== 11000) throw error;
    const row = await db.collection(collection).findOne({ _id });
    return row?.cartHash === cartHash ? { kind: 'prepared' } : mismatch;
  }
}

export async function guestCheckoutSummary(db, token, key, now = new Date()) {
  const row = await db.collection(collection).findOne({ _id: checkoutId(token, key) });
  if (!row) return null;
  const { reference, table, lines, totalCents, createdAt, startedAt } = row;
  return { reference, table, lines, totalCents,
    state: startedAt ? mayReplay(row, now) ? 'started' : 'uncertain' : now.getTime() - createdAt.getTime() >= startWindow ? 'expired' : 'ready' };
}

export async function startGuestCheckout(db, token, key, now = new Date()) {
  const _id = checkoutId(token, key);
  return runSnapshot(db, async session => {
    const rows = db.collection(collection);
    const row = await rows.findOne({ _id }, { session });
    if (!row) return { failure: notFound };
    if (row.startedAt) return mayReplay(row, now) ? { row } : { failure: close };
    if (now.getTime() - row.createdAt.getTime() >= startWindow) return { failure: close };
    const { snapshot, lines, failure } = await readCartEligibility(db, token, row.cart, now, session);
    if (failure) return { failure };
    if (JSON.stringify(snapshot.table) !== JSON.stringify(row.table) ||
      JSON.stringify(lines) !== JSON.stringify(row.lines)) return { failure: mismatch };

    // Conflict with publication, settings, ordering pause, venue retirement, and QR changes.
    const venue = await db.collection('venues').updateOne({ _id: snapshot.venue._id, active },
      { $inc: { guestCheckoutTestSequence: 1 } }, { session });
    const table = await db.collection('diningTables').updateOne({ venueId: snapshot.venue._id,
      orderingTokenDigest: digest(token), active }, { $inc: { guestCheckoutTestSequence: 1 } }, { session });
    if (!venue.matchedCount || !table.matchedCount) return { failure: notFound };
    await rows.updateOne({ _id }, { $set: { startedAt: now } }, { session });
    return { row: { ...row, startedAt: now } };
  });
}

export async function stripeTestCheckout(config, row, returnPath, send = fetch) {
  const returnUrl = new URL(returnPath, config.origin);
  const cancelUrl = new URL(returnUrl);
  returnUrl.searchParams.set('stripe', 'returned');
  cancelUrl.searchParams.set('stripe', 'cancelled');
  const form = new URLSearchParams({ mode: 'payment', 'allowed_payment_method_types[0]': 'card',
    success_url: returnUrl.href, cancel_url: cancelUrl.href,
    client_reference_id: row.reference, expires_at: String(Math.floor(row.startedAt.getTime() / 1000) + 3600) });
  row.lines.forEach((line, index) => {
    const prefix = `line_items[${index}]`;
    form.set(`${prefix}[quantity]`, String(line.quantity));
    form.set(`${prefix}[price_data][currency]`, 'aud');
    form.set(`${prefix}[price_data][unit_amount]`, String(line.unitCents));
    form.set(`${prefix}[price_data][product_data][name]`, line.name);
    if (line.choices.length) form.set(`${prefix}[price_data][product_data][description]`, line.choices.join(' · '));
  });
  const response = await send('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(10_000), redirect: 'error',
    headers: { Authorization: `Bearer ${config.key}`, 'Idempotency-Key': `s13-test-${row._id}`, 'Stripe-Version': '2026-11-18.endive' }, body: form,
  });
  if (!response.ok) return null;
  const session = await response.json();
  if (session.livemode !== false || session.amount_total !== row.totalCents || session.currency !== 'aud' ||
    session.status !== 'open' || typeof session.url !== 'string') return null;
  const url = new URL(session.url);
  return url.origin === 'https://checkout.stripe.com' && !url.username && !url.password ? url.href : null;
}
