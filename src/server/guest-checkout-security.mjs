import { consumeQuota } from './api-quota.mjs';
import { isIP } from 'node:net';
import { recordSecurityEvent } from './security-monitor.mjs';
import { hasReceiptDevice, isReceiptDevice, receiptDeviceHash, sandboxBillId } from './guest-sandbox-receipt.mjs';

const windowMs = 5 * 60_000;
const collection = 'guestCheckoutRateLimits';

// Only trust the Vercel-owned header within that deployment platform. Local
// callers can set arbitrary headers, so share one conservative local bucket.
export function checkoutSource(request, env = process.env) {
  const ip = env.VERCEL_ENV === 'preview' ? request.headers.get('x-vercel-forwarded-for') : null;
  return ip && isIP(ip) ? ip : 'shared';
}

/** @param {{venueId:string,tableId:string}} table */
export async function admitCheckout(db, table, source, action, bill = undefined, now = new Date()) {
  const limits = action === 'prepare' ? [24, 120, 240] : [120, 600, 1200];
  const scopes = [
    ...(bill ? [['bill', bill, 30]] : []),
    ['table', [table.venueId, table.tableId], limits[0]],
    ['source', [table.venueId, source], limits[1]],
    ['venue', table.venueId, limits[2]],
  ];
  // Denied requests do not reach Stripe or create a new bill. A partial
  // reservation can conservatively consume capacity, never exceed a cap.
  for (const [dimension, scope, maximum] of scopes) {
    if (!await consumeQuota(db, collection, `${action}:${dimension}`, scope, maximum, now, windowMs)) {
      recordSecurityEvent('request_rate_limited', 'guest_checkout');
      return false;
    }
  }
  return true;
}

export async function authorizedCheckout(db, channel, key, device) {
  if (!isReceiptDevice(device)) return null;
  const row = await db.collection('guestCheckoutTests').findOne({ _id: sandboxBillId(channel, key),
    receiptDeviceHash: receiptDeviceHash(device) });
  return hasReceiptDevice(row, device) ? row : null;
}

// A GET or scanner must never claim a link. The claim is explicit, one-time,
// and limited to the original unopened assisted bill. Legacy started bills
// with no browser grant cannot be rebound to an arbitrary copied URL.
export async function claimAssistedCheckout(db, channel, key, device, now = new Date()) {
  if (channel !== 'staff-assisted' || !isReceiptDevice(device)) return false;
  const existing = await authorizedCheckout(db, channel, key, device);
  if (existing) return true;
  return claimUnownedAssistedCheckout(db, channel, key, device, now);
}

async function claimUnownedAssistedCheckout(db, channel, key, device, now) {
  return Boolean((await db.collection('guestCheckoutTests').updateOne({
    _id: sandboxBillId(channel, key), assistedBy: { $exists: true },
    receiptDeviceHash: { $exists: false }, startedAt: { $exists: false },
    paidConfirmedAt: { $exists: false }, cancelledAt: { $exists: false },
    createdAt: { $gt: new Date(now.getTime() - 15 * 60_000) },
  }, { $set: { receiptDeviceHash: receiptDeviceHash(device) } })).matchedCount);
}

// Existing owners can retry idempotently even after a quota was exhausted.
// Limit only unowned claim attempts, including valid-format but unknown keys,
// using bounded source and venue scopes; an attacker cannot create unlimited
// buckets by rotating untrusted bill keys. No provider call occurs here.
export async function admitAssistedCheckoutClaim(db, channel, key, device, venue, source, now = new Date()) {
  if (channel !== 'staff-assisted' || !isReceiptDevice(device) || !venue) return 'unavailable';
  if (await authorizedCheckout(db, channel, key, device)) return 'claimed';
  for (const [dimension, scope, maximum] of [
    ['assisted-claim:source', [venue, source], 120], ['assisted-claim:venue', venue, 600],
  ]) {
    if (!await consumeQuota(db, collection, dimension, scope, maximum, now, windowMs)) {
      recordSecurityEvent('request_rate_limited', 'guest_checkout');
      return 'rate_limited';
    }
  }
  return await claimUnownedAssistedCheckout(db, channel, key, device, now) ? 'claimed' : 'unavailable';
}
