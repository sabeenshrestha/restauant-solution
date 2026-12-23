import { createHash, randomBytes } from 'node:crypto';
import QRCode from 'qrcode';
import { priceChoices } from '../state/menu-choices.mjs';
import { checkoutLines, reviewGuestCart } from './cart-review.mjs';
import { publicView, readGuestMenuInSnapshot } from './menu.mjs';
import { isTableQrToken, runSnapshot } from './table-qr.mjs';
import { sandboxRefundSummary, hasReceiptDevice, isReceiptDevice, receiptDeviceHash, sandboxBillId } from './guest-sandbox-receipt.mjs';
import { admitCheckout } from './guest-checkout-security.mjs';
import { confirmSandboxPayment, snapshotSandboxDispatch } from './sandbox-kitchen-dispatch.mjs';

import { sandboxVenue, missingPilotRouting } from './sandbox-routing.mjs';
import { staffVenueAccess } from './staff-access.mjs';
import { guestServiceStatus } from './ordering-control.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
export const validCheckoutKey = key => typeof key === 'string' && /^[a-f0-9]{64}$/.test(key);
const active = { $ne: false };
const minute = 60_000;
const collection = 'guestCheckoutTests';
const stripeVersion = '2026-11-18.endive';
const stripeSessions = 'https://api.stripe.com/v1/checkout/sessions';
const generation = row => row.checkoutGeneration ?? 0;
const generationFilter = row => generation(row) === 0 ? { checkoutGeneration: { $exists: false } } : { checkoutGeneration: generation(row) };
const maxRetries = 8;
const sandboxSessionId = /^cs_test_[A-Za-z0-9]{10,160}$/;

// Payment-only demos are allowed elsewhere, never at the kitchen pilot venue.
export const requiresKitchenDispatch = venueId => venueId === sandboxVenue;

export function previewCheckoutConfig(env = process.env) {
  if (env.GUEST_CHECKOUT_TEST_ENABLED !== 'true' ||
    !/^(?:sk|rk)_test_[A-Za-z0-9]+$/.test(env.STRIPE_CHECKOUT_TEST_KEY ?? '')) return null;
  const local = !env.VERCEL_ENV && env.NODE_ENV === 'development';
  if (!local && env.VERCEL_ENV !== 'preview') return null;
  try {
    const url = new URL(env.STAFF_APP_URL);
    if (url.username || url.password || (url.protocol !== 'https:' &&
      !(local && url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname)))) return null;
    const dispatchVenue = env.SANDBOX_KITCHEN_DISPATCH_VENUE;
    return { origin: url.origin, key: env.STRIPE_CHECKOUT_TEST_KEY,
      ...((local || env.VERCEL_ENV === 'preview') && dispatchVenue === sandboxVenue && { dispatchVenue }) };
  } catch { return null; }
}

const notFound = { kind: 'table_unavailable' };
const close = { kind: 'expired' };
const mismatch = { kind: 'mismatch' };
const checkoutId = sandboxBillId;
const startWindow = 15 * minute;
const unopenedLinkExpired = (row, now) => now.getTime() - (row.renewedAt ?? row.createdAt).getTime() >= startWindow;
// The cart key excludes preparation notes. Compare every other submitted field
// before accepting a note edit on an expired, unreserved guest bill.
const withoutNotes = cart => JSON.stringify({ ...cart, lines: cart.lines.map(line => ({ ...line, note: undefined })) });
const mayReplay = (row, now) => now.getTime() - row.startedAt.getTime() < 15 * minute;
export const assistedCheckoutChannel = 'staff-assisted';
export const renderAssistedPayQr = url => QRCode.toDataURL(url, { errorCorrectionLevel: 'M', width: 384, margin: 4 });
export const isCheckoutChannel = token => token === assistedCheckoutChannel || isTableQrToken(token);
const assistedRoles = ['runner', 'manager', 'super_admin'];
const publicTableId = row => row.publicId ?? String(row._id);
const publicTable = (venue, row) => {
  const floor = venue.floors?.find(value => value.id === row.floorId);
  return floor && { tableId: publicTableId(row), tableLabel: row.label, floorName: floor.name,
    venueId: venue.publicId, venueName: venue.name };
};
const assistedSnapshot = async (db, venue, row, now, session) => {
  const table = row && publicTable(venue, row);
  if (!table) return null;
  const menu = await db.collection('menus').findOne({ _id: venue._id, venueId: venue._id }, { session });
  return { venue, table, menu: publicView(menu, venue.timeZone ?? 'Australia/Sydney', now),
    ...guestServiceStatus(venue, now) };
};
const readAssistedSnapshot = async (db, row, now, session) => {
  const venue = await db.collection('venues').findOne({ _id: row.assistedVenue, active }, { session });
  if (!venue) return null;
  const table = await db.collection('diningTables').findOne({ _id: row.assistedTable, venueId: venue._id, active }, { session });
  return assistedSnapshot(db, venue, table, now, session);
};
const billEligibility = (snapshot, cart) => {
  if (!snapshot) return { failure: notFound };
  if (snapshot.ordering !== 'open') return { failure: { kind: 'blocked', reason: snapshot.ordering } };
  const review = reviewGuestCart(cart, snapshot.menu);
  if (review.kind !== 'ready') return { failure: review };
  // Stripe Checkout supports up to 100 lines. This slice only allows a positive bill.
  if (cart.lines.length > 100 || review.totalCents < 50 || review.totalCents > 99_999_999) return { failure: { kind: 'amount_unavailable' } };
  return { snapshot, lines: checkoutLines(cart, snapshot.menu) };
};

const readCartEligibility = async (db, token, cart, now, session, row = undefined) =>
  billEligibility(row?.assistedBy
    ? await readAssistedSnapshot(db, row, now, session)
    : await readGuestMenuInSnapshot(db, token, now, session, true), cart);

const assistedGrant = async (db, identity, venueId, session) => {
  const venue = await db.collection('venues').findOne({ publicId: venueId, active }, { session });
  const grant = venue && await staffVenueAccess(db, identity, venue._id, session);
  return grant && assistedRoles.includes(grant.role) ? { venue, grant } : null;
};
const readActiveTables = (db, venue, session) => db.collection('diningTables')
  .find({ venueId: venue._id, active }, { session }).sort({ label: 1, _id: 1 }).toArray();
export async function assistedOrderingWorkspace(db, identity, venueId, now = new Date()) {
  return runSnapshot(db, async session => {
    const access = await assistedGrant(db, identity, venueId, session);
    if (!access) return null;
    const { venue, grant } = access;
    const rows = await readActiveTables(db, venue, session);
    const menu = await db.collection('menus').findOne({ _id: venue._id, venueId: venue._id }, { session });
    return { venue: venue.name, role: grant.role, tables: rows.flatMap(row => {
      const table = publicTable(venue, row);
      return table ? [table] : [];
    }), menu: publicView(menu, venue.timeZone ?? 'Australia/Sydney', now), ...guestServiceStatus(venue, now) };
  });
}

export async function submitAssistedSandboxBill(db, identity, venueId, tableId, key, cart, now = new Date(), rateLimit = false) {
  const _id = checkoutId(assistedCheckoutChannel, key);
  const cartHash = digest(JSON.stringify({ tableId, cart }));
  const operation = () => runSnapshot(db, async session => {
    const access = await assistedGrant(db, identity, venueId, session);
    if (!access) return { kind: 'forbidden' };
    const { venue, grant } = access;
    const rows = db.collection(collection);
    const previous = await rows.findOne({ _id }, { session });
    const mismatch = { kind: 'mismatch' };
    if (previous) {
      if (String(previous.assistedBy) !== String(grant.staffId) ||
          String(previous.assistedVenue) !== String(venue._id) || previous.cartHash !== cartHash) return mismatch;
      if (previous.cancelledAt) return close;
      return { kind: 'prepared', reference: previous.reference };
    }
    const table = (await readActiveTables(db, venue, session)).find(row => publicTableId(row) === tableId);
    const { snapshot, lines, failure } = billEligibility(await assistedSnapshot(db, venue, table, now, session), cart);
    if (failure) return failure;
    if (!await snapshotSandboxDispatch(db, snapshot, { _id: table._id }, cart, lines, session))
      return { kind: 'routing_unavailable' };
    if (rateLimit && !await admitCheckout(db, snapshot.table, String(grant.staffId), 'prepare')) return { kind: 'rate_limited' };
    const membership = await db.collection('memberships').updateOne({
      venueId: venue._id, staffId: grant.staffId, role: grant.role, active: true,
    }, { $inc: { administrationSequence: 1 } }, { session });
    if (!membership.matchedCount) return { kind: 'forbidden' };
    const venueWrite = await db.collection('venues').updateOne({ _id: venue._id, active },
      { $inc: { guestCheckoutTestSequence: 1 } }, { session });
    const tableWrite = await db.collection('diningTables').updateOne({ _id: table._id, venueId: venue._id, active },
      { $inc: { guestCheckoutTestSequence: 1 } }, { session });
    if (!venueWrite.matchedCount || !tableWrite.matchedCount) return notFound;
    const reference = `ORD-${randomBytes(4).toString('hex').toUpperCase()}`;
    await rows.insertOne({ _id, reference, cartHash, cart, lines, createdAt: now, table: snapshot.table,
      totalCents: cart.totalCents, assistedBy: grant.staffId, assistedVenue: venue._id, assistedTable: table._id }, { session });
    return { kind: 'prepared', reference };
  });
  try { return await operation(); }
  catch (error) { if (error?.code !== 11000) throw error; return operation(); }
}

export async function cancelAssistedSandboxBill(db, identity, venueId, key, now = new Date()) {
  return runSnapshot(db, async session => {
    const access = await assistedGrant(db, identity, venueId, session);
    if (!access) return { kind: 'forbidden' };
    const { venue, grant } = access;
    const membership = await db.collection('memberships').updateOne({
      venueId: venue._id, staffId: grant.staffId, role: grant.role, active: true,
    }, { $inc: { administrationSequence: 1 } }, { session });
    if (!membership.matchedCount) return { kind: 'forbidden' };
    const result = await db.collection(collection).updateOne({ _id: checkoutId(assistedCheckoutChannel, key),
      assistedVenue: venue._id, assistedBy: grant.staffId, startedAt: { $exists: false },
      paidConfirmedAt: { $exists: false }, cancelledAt: { $exists: false },
    }, { $set: { cancelledAt: now } }, { session });
    return result.matchedCount ? { kind: 'cancelled' } : { kind: 'not_cancellable' };
  });
}

// Staff reconciliation is a different trust boundary from the guest link.
// Only the current, active issuer at this venue can check their assisted bill.
// Never claim a guest device, expose a payment URL, or open/retry a payment here.
export async function checkAssistedSandboxBill(db, identity, venueId, key, config, send = fetch, now = new Date()) {
  if (!validCheckoutKey(key) || config.dispatchVenue !== venueId) return { kind: 'forbidden' };
  const access = await runSnapshot(db, async session => {
    const authorized = await assistedGrant(db, identity, venueId, session);
    if (!authorized) return null;
    const { venue, grant } = authorized;
    const row = await db.collection(collection).findOne({
      _id: checkoutId(assistedCheckoutChannel, key), assistedVenue: venue._id, assistedBy: grant.staffId,
    }, { session });
    return row ? { row, staffId: grant.staffId } : null;
  });
  if (!access) return { kind: 'forbidden' };
  const { row, staffId } = access;
  if (!row.paidConfirmedAt && !await admitCheckout(db, row.table, String(staffId), 'provider', row._id, now))
    return { kind: 'rate_limited' };
  const path = `/t/${assistedCheckoutChannel}/pay?attempt=${key}`;
  const result = await recoverGuestCheckout(db, assistedCheckoutChannel, key, config, path, send, now);
  const status = { kind: result.kind, ...('dispatch' in result && { dispatch: result.dispatch }) };
  if (result.kind !== 'paid' && result.kind !== 'open') return status;
  const latest = await db.collection(collection).findOne({
    _id: row._id, assistedVenue: row.assistedVenue, assistedBy: staffId,
  }, { projection: { totalCents: 1 } });
  return latest ? { ...status, bill: { totalCents: latest.totalCents } } : { kind: 'forbidden' };
}

/** @param {string} [device] @param {string} [round] */
export async function prepareGuestCheckout(db, token, key, cart, now = new Date(), device = undefined, round = undefined) {
  if (round !== undefined && (typeof round !== 'string' || !/^[a-f0-9]{32}$/.test(round))) return mismatch;
  const prepared = row => ({ kind: 'prepared', ...(hasReceiptDevice(row, device) && { receiptGranted: true }) });
  const _id = checkoutId(token, key);
  const cartHash = digest(JSON.stringify(cart));
  try {
    return await runSnapshot(db, async session => {
      const rows = db.collection(collection);
      const row = await rows.findOne({ _id }, { session });
      if (row) {
        // Only the original device can renew an unopened guest bill. A provider
        // reservation, even one without a session ID, must use reconciliation.
        if (!row.assistedBy && !row.cancelledAt && !row.startedAt && !row.stripeSessionId && !row.paidConfirmedAt &&
            hasReceiptDevice(row, device) && unopenedLinkExpired(row, now)) {
          if (row.cartHash !== cartHash && withoutNotes(row.cart) !== withoutNotes(cart)) return mismatch;
          const { snapshot, lines, failure } = await readCartEligibility(db, token, cart, now, session);
          if (failure) return failure;
          if (JSON.stringify(snapshot.table) !== JSON.stringify(row.table) ||
              JSON.stringify(lines) !== JSON.stringify(row.lines)) return mismatch;
          const renewal = await rows.updateOne({ _id, cartHash: row.cartHash, startedAt: { $exists: false }, cancelledAt: { $exists: false },
            paidConfirmedAt: { $exists: false }, stripeSessionId: { $exists: false } },
          { $set: { renewedAt: now, cart, cartHash, ...(!row.round && round && { round }) } }, { session });
          if (!renewal.matchedCount) return mismatch;
        } else if (row.cartHash !== cartHash) return mismatch;
        return prepared(row);
      }
      const { snapshot, lines, failure } = await readCartEligibility(db, token, cart, now, session);
      if (failure) return failure;
      const receiptGrant = isReceiptDevice(device) ? { receiptDeviceHash: receiptDeviceHash(device), receiptTimeZone: snapshot.venue.timeZone ?? 'Australia/Sydney' } : {};
      const bill = { _id, cartHash, cart, ...(round && { round }), lines, table: snapshot.table, totalCents: cart.totalCents,
        reference: `ORD-${randomBytes(4).toString('hex').toUpperCase()}`, createdAt: now, ...receiptGrant };
      await rows.insertOne(bill, { session });
      return prepared(bill);
    });
  } catch (error) {
    if (error?.code !== 11000) throw error;
    const row = await db.collection(collection).findOne({ _id });
    return row?.cartHash === cartHash ? prepared(row) : mismatch;
  }
}

/** @param {string} [device] */
export async function guestCheckoutSummary(db, token, key, now = new Date(), device = undefined) {
  const row = await db.collection(collection).findOne({ _id: checkoutId(token, key) });
  if (!row) return null;
  const { reference, table, lines, totalCents, startedAt } = row;
  const refunds = row.paidConfirmedAt && hasReceiptDevice(row, device) ? await sandboxRefundSummary(db, row) : undefined;
  return { reference, table, lines, totalCents, ...(row.paidConfirmedAt && missingPilotRouting(row) && { needsReconciliation: true }), ...(row.round && { round: row.round }), ...(refunds && { refunds }), dispatch: row.dispatchState, receiptAvailable: hasReceiptDevice(row, device),
    state: row.cancelledAt ? 'expired' : row.paidConfirmedAt ? 'paid' : startedAt ? mayReplay(row, now) ? 'started' : 'uncertain' : unopenedLinkExpired(row, now) ? 'expired' : 'ready' };
}

/** @param {{dispatchVenue?: string}} [config] */
export async function startGuestCheckout(db, token, key, now = new Date(), config = undefined) {
  const _id = checkoutId(token, key);
  return runSnapshot(db, async session => {
    const rows = db.collection(collection);
    const row = await rows.findOne({ _id }, { session });
    if (!row) return { failure: notFound };
    if (row.cancelledAt) return { failure: close };
    // Existing provider attempts may only be reconciled, never recreated without routing.
    if (missingPilotRouting(row)) return { failure: close };
    if (row.paidConfirmedAt || row.stripeSessionId) return { row };
    if (row.startedAt) return mayReplay(row, now) ? { row } : { failure: close };
    if (unopenedLinkExpired(row, now)) return { failure: close };
    const { snapshot, lines, failure } = await readCartEligibility(db, token, row.cart, now, session, row);
    if (failure) return { failure };
    if (JSON.stringify(snapshot.table) !== JSON.stringify(row.table) ||
      JSON.stringify(lines) !== JSON.stringify(row.lines)) return { failure: mismatch };

    return reserveCheckout(db, token, row, row.cart, lines, snapshot, now, config, session);
  });
}

async function reserveCheckout(db, token, row, cart, lines, snapshot, now, config, session, priorSessionId = undefined) {
  const dispatchEnabled = config?.dispatchVenue === snapshot.table.venueId;
  // Never downgrade a routed order to a payment-only Sandbox test. Leave the
  // expired session, generation and frozen order ID intact until routing returns.
  if (!dispatchEnabled && (row.dispatchSnapshot || row.assistedBy || requiresKitchenDispatch(snapshot.table.venueId)))
    return { failure: { kind: 'routing_unavailable' } };
  const tableLookup = row.assistedBy ? { _id: row.assistedTable } : { orderingTokenDigest: digest(token) };
  const dispatchSnapshot = dispatchEnabled
    ? await snapshotSandboxDispatch(db, snapshot, tableLookup, cart, lines, session) : null;
  if (dispatchEnabled && !dispatchSnapshot) return { failure: { kind: 'routing_unavailable' } };
  if (dispatchSnapshot && row.dispatchSnapshot) dispatchSnapshot.orderId = row.dispatchSnapshot.orderId;

  // Conflict with publication, settings, ordering pause, venue retirement, and QR changes.
  const venue = await db.collection('venues').updateOne({ _id: snapshot.venue._id, active },
    { $inc: { guestCheckoutTestSequence: 1 } }, { session });
  const table = await db.collection('diningTables').updateOne({ venueId: snapshot.venue._id,
    ...tableLookup, active }, { $inc: { guestCheckoutTestSequence: 1 } }, { session });
  if (!venue.matchedCount || !table.matchedCount) return { failure: notFound };

  const updates = { startedAt: now, ...(dispatchSnapshot && { dispatchSnapshot }),
    ...(priorSessionId && { checkoutGeneration: generation(row) + 1, cart, lines, totalCents: cart.totalCents, table: snapshot.table }) };
  const filter = { _id: row._id, ...generationFilter(row), paidConfirmedAt: { $exists: false },
    cancelledAt: { $exists: false }, ...(priorSessionId ? { stripeSessionId: priorSessionId } : { startedAt: { $exists: false } }) };
  const change = await db.collection(collection).updateOne(filter, { $set: updates, ...(priorSessionId && {
    $unset: { stripeSessionId: '' },
    $push: { retiredCheckouts: { generation: generation(row), sessionId: priorSessionId, totalCents: row.totalCents, closedAt: now } },
  }) }, { session });
  if (!change.matchedCount) return { failure: { kind: 'checking' } };
  const reserved = { ...row, ...updates };
  if (priorSessionId) delete reserved.stripeSessionId;
  return { row: reserved };
}

function recoveryCart(row, menu) {
  const items = new Map(menu.items.map(item => [item.id, item]));
  const lines = row.cart.lines.flatMap(line => {
    const item = items.get(line.id);
    const price = item && item.dealKey === line.dealKey && priceChoices(item, line.optionIds);
    return price ? [{ ...line, unitPriceCents: price.unitPriceCents }] : [];
  });
  return { revision: menu.revision, lines, totalCents: lines.reduce((sum, line) => sum + line.unitPriceCents * line.quantity, 0) };
}

export async function retryGuestCheckout(db, token, key, config, returnPath, expectedGeneration, acceptedQuote, send = fetch, now = new Date()) {
  const _id = checkoutId(token, key);
  const original = await db.collection(collection).findOne({ _id });
  if (!original || generation(original) !== expectedGeneration) return { status: await recoverGuestCheckout(db, token, key, config, returnPath, send, now) };
  const status = await recoverGuestCheckout(db, token, key, config, returnPath, send, now);
  if (status.kind !== 'retryable' || status.checkoutGeneration !== expectedGeneration) return { status };
  // Legacy provider discovery can link a formerly unknown session; the
  // transaction requires the exact terminal session and current generation.
  const checked = await db.collection(collection).findOne({ _id });
  if (!checked || generation(checked) !== expectedGeneration || !checked.stripeSessionId ||
      (original.stripeSessionId && original.stripeSessionId !== checked.stripeSessionId)) return { status: { kind: 'checking' } };
  return runSnapshot(db, async session => {
    const row = await db.collection(collection).findOne({ _id, stripeSessionId: checked.stripeSessionId,
      ...generationFilter(checked), paidConfirmedAt: { $exists: false }, cancelledAt: { $exists: false } }, { session });
    if (!row) return { status: { kind: 'checking' } };
    const snapshot = row.assistedBy
      ? await readAssistedSnapshot(db, row, now, session)
      : await readGuestMenuInSnapshot(db, token, now, session, true);
    if (!snapshot || snapshot.table.venueId !== row.table.venueId || snapshot.table.tableId !== row.table.tableId)
      return { status: { kind: 'retry_blocked', reason: 'table_unavailable' } };
    if (snapshot.ordering !== 'open') return { status: { kind: 'retry_blocked', reason: 'ordering_unavailable' } };
    const cart = recoveryCart(row, snapshot.menu);
    if (!cart.lines.length) return { status: { kind: 'retry_blocked', reason: 'items_unavailable' } };
    const { lines, failure } = billEligibility(snapshot, cart);
    if (failure) return { status: { kind: 'retry_blocked', reason: failure.kind } };
    const quote = digest(JSON.stringify([row._id, row.stripeSessionId, expectedGeneration, cart, lines, snapshot.table]));
    if ((JSON.stringify(row.lines) !== JSON.stringify(lines) || JSON.stringify(row.table) !== JSON.stringify(snapshot.table)
      || acceptedQuote !== undefined) && acceptedQuote !== quote) {
      return { status: { kind: 'retry_review', checkoutGeneration: expectedGeneration, quote, lines,
        previousTotalCents: row.totalCents, totalCents: cart.totalCents } };
    }
    const reservation = await reserveCheckout(db, token, row, cart, lines, snapshot, now, config, session, row.stripeSessionId);
    if (!reservation.row) return { status: reservation.failure.kind === 'checking' ? reservation.failure
      : { kind: 'retry_blocked', reason: reservation.failure.kind } };
    return reservation;
  });
}

function callbackUrl(config, returnPath, state, row) {
  const url = new URL(returnPath, config.origin);
  if (row.round) url.searchParams.set('round', row.round);
  url.searchParams.set('stripe', state);
  return url.href;
}

function checkoutUrl(session) {
  if (typeof session.url !== 'string') return null;
  try {
    const url = new URL(session.url);
    return url.origin === 'https://checkout.stripe.com' && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

function matchesBill(session, config, row, returnPath) {
  return session?.livemode === false && session.mode === 'payment' && sandboxSessionId.test(session.id) &&
    session.amount_total === row.totalCents && session.currency === 'aud' && session.client_reference_id === row.reference &&
    session.success_url === callbackUrl(config, returnPath, 'returned', row) && (generation(row) === 0
      ? session.metadata?.checkout_generation === undefined
      : session.metadata?.checkout_generation === String(generation(row)));
}

const stripeOptions = config => ({ cache: 'no-store', signal: AbortSignal.timeout(10_000), redirect: 'error',
  headers: { Authorization: `Bearer ${config.key}`, 'Stripe-Version': stripeVersion } });

export async function stripeTestCheckout(config, row, returnPath, send = fetch) {
  const form = new URLSearchParams({ mode: 'payment', 'allowed_payment_method_types[0]': 'card',
    success_url: callbackUrl(config, returnPath, 'returned', row), cancel_url: callbackUrl(config, returnPath, 'cancelled', row),
    client_reference_id: row.reference, expires_at: String(Math.floor(row.startedAt.getTime() / 1000) + 3600) });
  if (generation(row)) form.set('metadata[checkout_generation]', String(generation(row)));
  row.lines.forEach((line, index) => {
    const prefix = `line_items[${index}]`;
    form.set(`${prefix}[quantity]`, String(line.quantity));
    form.set(`${prefix}[price_data][currency]`, 'aud');
    form.set(`${prefix}[price_data][unit_amount]`, String(line.unitCents));
    form.set(`${prefix}[price_data][product_data][name]`, line.name);
    if (line.choices.length) form.set(`${prefix}[price_data][product_data][description]`, line.choices.join(' · '));
  });
  const options = stripeOptions(config);
  const response = await send(stripeSessions, {
    ...options, method: 'POST', headers: { ...options.headers, 'Idempotency-Key': `s13-test-${row._id}${generation(row) ? `-retry-${generation(row)}` : ''}` }, body: form,
  });
  if (!response.ok) return null;
  const session = await response.json();
  if (!matchesBill(session, config, row, returnPath) || session.status !== 'open') return null;
  const url = checkoutUrl(session);
  return url ? { id: session.id, url } : null;
}

// Existing S13 attempts did not store a session ID. Search a bounded window
// using read-only requests, and require an exact private callback URL match.
async function findLegacySession(config, row, returnPath, send) {
  const start = Math.floor(row.startedAt.getTime() / 1000);
  const query = new URLSearchParams({ limit: '100', 'created[gte]': String(start - 5),
    'created[lte]': String(start + 15 * 60 + 5) });
  let matched;
  for (let page = 0; page < 2; page++) {
    const response = await send(`${stripeSessions}?${query}`, stripeOptions(config));
    if (!response.ok) return null;
    const { data, has_more: hasMore } = await response.json();
    if (!Array.isArray(data) || typeof hasMore !== 'boolean') return null;
    for (const session of data) {
      if (!matchesBill(session, config, row, returnPath)) continue;
      if (matched && matched.id !== session.id) return null;
      matched = session;
    }
    if (!hasMore) return matched;
    const cursor = data.at(-1)?.id;
    if (!sandboxSessionId.test(cursor) || query.get('starting_after') === cursor) return null;
    query.set('starting_after', cursor);
  }
  return null;
}

export async function linkStripeSession(db, row, id) {
  if (!sandboxSessionId.test(id)) return false;
  const linked = await db.collection(collection).updateOne({ _id: row._id, startedAt: row.startedAt, ...generationFilter(row),
    $or: [{ stripeSessionId: { $exists: false } }, { stripeSessionId: id }] }, { $set: { stripeSessionId: id } });
  return linked.matchedCount === 1;
}

const isPaidSession = session => session.status === 'complete' && session.payment_status === 'paid' &&
  typeof session.payment_intent === 'string' && /^pi_[A-Za-z0-9]+$/.test(session.payment_intent);

/**
 * The signed event selects a session, not an order. Resolve the bill from the
 * canonical Stripe session and require the session link saved before redirect.
 */
export async function reconcileSandboxCheckoutCompletion(db, config, sessionId, send = fetch) {
  if ((config.dispatchVenue && config.dispatchVenue !== sandboxVenue) || typeof sessionId !== 'string' || !sandboxSessionId.test(sessionId)) return 'ignored';
  const response = await send(`${stripeSessions}/${sessionId}`, stripeOptions(config));
  if (!response.ok) return 'retry';
  const session = await response.json();
  if (session?.id !== sessionId || session.livemode !== false || session.mode !== 'payment') return 'ignored';
  if (!isPaidSession(session)) return 'retry';

  let callback;
  if (typeof session.success_url !== 'string') return 'ignored';
  try { callback = new URL(session.success_url); } catch { return 'ignored'; }
  const token = /^\/t\/([^/]+)\/pay$/.exec(callback.pathname)?.[1];
  const key = callback.searchParams.get('attempt');
  if (callback.origin !== config.origin || !isCheckoutChannel(token) || !validCheckoutKey(key)) return 'ignored';
  const row = await db.collection(collection).findOne({ _id: checkoutId(token, key), stripeSessionId: sessionId });
  if (!row?.startedAt || row.table?.venueId !== sandboxVenue ||
      (!missingPilotRouting(row) && row.dispatchSnapshot?.venuePublicId !== sandboxVenue) ||
      !matchesBill(session, config, row, `/t/${token}/pay?attempt=${key}`)) return 'ignored';

  // Same atomic confirmation and release as the browser-return path. Parallel
  // deliveries, Stripe retries and a simultaneous guest return create one order.
  const result = await confirmSandboxPayment(db, row, sessionId, config, session.payment_intent);
  return result.kind === 'paid' ? 'acknowledged' : 'retry';
}

export async function recoverGuestCheckout(db, token, key, config, returnPath, send = fetch, now = new Date()) {
  const rows = db.collection(collection);
  const row = await rows.findOne({ _id: checkoutId(token, key) });
  if (!row) return { kind: 'missing' };
  if (row.cancelledAt) return { kind: 'expired' };
  if (row.paidConfirmedAt && !missingPilotRouting(row)) return { kind: 'paid', ...(row.dispatchState && { dispatch: row.dispatchState }) };
  if (!row.startedAt) return unopenedLinkExpired(row, now) ? close : { kind: 'not_started' };
  let session;
  if (row.stripeSessionId) {
    if (!sandboxSessionId.test(row.stripeSessionId)) return { kind: 'checking' };
    const response = await send(`${stripeSessions}/${row.stripeSessionId}`, stripeOptions(config));
    if (!response.ok) return { kind: 'checking' };
    session = await response.json();
    if (session?.id !== row.stripeSessionId) return { kind: 'checking' };
  } else {
    session = await findLegacySession(config, row, returnPath, send);
  }
  if (!matchesBill(session, config, row, returnPath)) return { kind: 'checking' };
  if (!row.stripeSessionId && !await linkStripeSession(db, row, session.id)) return { kind: 'checking' };
  if (isPaidSession(session)) {
    return confirmSandboxPayment(db, row, session.id, config, session.payment_intent);
  }
  if (row.paidConfirmedAt) return { kind: 'checking' };
  if (session.status === 'expired' && session.payment_status === 'unpaid') {
    // An expired Checkout session cannot accept payment, but do not release
    // the slot while Stripe still reports an attached, unsettled intent.
    if (session.payment_intent !== null) {
      if (typeof session.payment_intent !== 'string' || !/^pi_[A-Za-z0-9]+$/.test(session.payment_intent)) return { kind: 'checking' };
      const response = await send(`https://api.stripe.com/v1/payment_intents/${session.payment_intent}`, stripeOptions(config));
      if (!response.ok) return { kind: 'checking' };
      const intent = await response.json();
      if (intent?.id !== session.payment_intent || intent.livemode !== false ||
        intent.status !== 'canceled' || intent.amount_received !== 0) return { kind: 'checking' };
    }
    return generation(row) < maxRetries ? { kind: 'retryable', checkoutGeneration: generation(row) } : close;
  }
  if (missingPilotRouting(row)) return { kind: 'checking' };
  const url = session.status === 'open' && session.payment_status === 'unpaid' ? checkoutUrl(session) : null;
  return url ? { kind: 'open', url } : { kind: 'checking' };
}
