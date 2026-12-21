import { sandboxBillId } from './guest-sandbox-receipt.mjs';

const stages = ['awaitingDispatch', 'sent', 'preparing', 'ready', 'served', 'cancelled'];

/** A single guest status for the whole order; a partial plate is not "Ready". */
export function summarizeFoodProgress(tickets) {
  if (!tickets.length) return null;
  const totals = Object.fromEntries(stages.map(stage => [stage, 0]));
  for (const ticket of tickets) {
    const quantities = stages.map(stage => ticket.stages?.[stage] ?? 0);
    if (!quantities.every(value => Number.isSafeInteger(value) && value >= 0) ||
        !Number.isSafeInteger(ticket.purchasedQty) || ticket.purchasedQty <= 0 ||
        quantities.reduce((a, b) => a + b, 0) !== ticket.purchasedQty) return null;
    stages.forEach((stage, index) => { totals[stage] += quantities[index]; });
  }
  if (totals.awaitingDispatch > 0) return null;
  if (totals.sent + totals.preparing + totals.ready + totals.served === 0) return 'cancelled';
  if (totals.sent + totals.preparing === 0) return 'ready';
  return totals.preparing + totals.ready + totals.served > 0 ? 'preparing' : 'sent';
}

/** Read only the order proved by the existing private bill, never by table or order reference. */
export async function readSandboxFoodProgress(db, token, key, venuePublicId) {
  if (!venuePublicId) return null;
  const bill = await db.collection('guestCheckoutTests').findOne({
    _id: sandboxBillId(token, key), paidConfirmedAt: { $type: 'date' }, dispatchState: 'sent',
    'dispatchSnapshot.venuePublicId': venuePublicId,
  }, { projection: { reference: 1, 'dispatchSnapshot.orderId': 1, 'dispatchSnapshot.venueId': 1, 'dispatchSnapshot.lines.components.id': 1 } });
  const snapshot = bill?.dispatchSnapshot;
  if (snapshot?.orderId?._bsontype !== 'ObjectId' || snapshot?.venueId?._bsontype !== 'ObjectId') return null;
  const orderId = snapshot.orderId, venueId = snapshot.venueId;
  const expected = snapshot.lines?.reduce((count, line) => count + (line.components?.length ?? 0), 0);
  if (!Number.isSafeInteger(expected) || expected < 1 || expected > 2000) return null;
  const order = await db.collection('orders').findOne({
    _id: orderId, venueId, reference: bill.reference, sandboxTest: true, paymentState: 'paid',
  }, { projection: { _id: 1 } });
  if (!order) return null;
  const tickets = await db.collection('tickets').find({ venueId, orderId }, {
    projection: { _id: 0, stages: 1, purchasedQty: 1 }, maxTimeMS: 2000,
  }).limit(expected + 1).toArray();
  return tickets.length === expected ? summarizeFoodProgress(tickets) : null;
}
