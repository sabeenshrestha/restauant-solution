import { createHash } from 'node:crypto';

export const isReceiptDevice = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export const sandboxBillId = (token, key) => createHash('sha256').update(`s13:v1:${token}:${key}`).digest('hex');
export const receiptDeviceHash = value => createHash('sha256').update(`s15:v1:${value}`).digest('hex');
export const receiptCookieName = (token, key, secure) => `${secure ? '__Host-' : ''}s15-${sandboxBillId(token, key).slice(0, 24)}`;
export const hasReceiptDevice = (row, device) => Boolean(
  row?.receiptDeviceHash && isReceiptDevice(device) && row.receiptDeviceHash === receiptDeviceHash(device)
);

export function requestReceiptDevice(request, name) {
  const entry = request.headers.get('cookie')?.split(';').map(value => value.trim())
    .find(value => value.startsWith(`${name}=`));
  const device = entry?.slice(name.length + 1);
  return isReceiptDevice(device) ? device : undefined;
}

export async function readSandboxReceipt(db, token, attempt, device) {
  if (!isReceiptDevice(device)) return null;
  const row = await db.collection('guestCheckoutTests').findOne({
    _id: sandboxBillId(token, attempt), receiptDeviceHash: receiptDeviceHash(device),
  }, { projection: { reference: 1, table: 1, lines: 1, totalCents: 1, paidConfirmedAt: 1, receiptTimeZone: 1, 'dispatchSnapshot.orderId': 1, 'dispatchSnapshot.venueId': 1 } });
  if (!(row?.paidConfirmedAt instanceof Date) || !Number.isFinite(row.paidConfirmedAt.getTime())) return null;
  const { table, lines, totalCents, reference } = row;
  const refunds = await sandboxRefundSummary(db, row);
  return { table: { venueName: table.venueName, floorName: table.floorName, tableLabel: table.tableLabel },
    lines: lines.map(({ id, name, choices, quantity, unitCents }) => ({ id, name, choices, quantity, unitCents })),
    totalCents, reference, paidAt: row.paidConfirmedAt.toISOString(), timeZone: row.receiptTimeZone ?? 'UTC', ...(refunds && { refunds }) };
}

export async function sandboxRefundSummary(db, row) {
  const { totalCents } = row;
  const orderId = row.dispatchSnapshot?.orderId, venueId = row.dispatchSnapshot?.venueId;
  let refunds;
  if (orderId?._bsontype === 'ObjectId' && venueId?._bsontype === 'ObjectId') {
    const payment = await db.collection('paymentAttempts').findOne({ _id: orderId, orderId, venueId,
      status: 'succeeded', mode: 'stripe-sandbox', currency: 'AUD', amountCents: totalCents },
      { projection: { _id: 1, refundableReservedCents: 1, refundedCents: 1 } });
    const pendingCents = payment?.refundableReservedCents, refundedCents = payment?.refundedCents;
    if (payment && Number.isSafeInteger(pendingCents) && Number.isSafeInteger(refundedCents) &&
        pendingCents >= 0 && refundedCents >= 0 && pendingCents + refundedCents <= totalCents) {
      const followUp = await db.collection('refundDecisions').findOne({
        venueId, orderId, state: 'follow_up', refundId: { $type: 'string' },
      }, { projection: { refundId: 1 } });
      const confirmedFailure = followUp?.refundId && await db.collection('refunds').findOne({
        _id: followUp.refundId, venueId, orderId, paymentAttemptId: payment._id, mode: 'stripe-sandbox', status: 'follow_up',
      }, { projection: { _id: 1 } });
      refunds = { pendingCents, refundedCents, needsFollowUp: Boolean(confirmedFailure) };
    }
  }
  return refunds;
}
