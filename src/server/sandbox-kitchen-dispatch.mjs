import { sandboxVenue, missingPilotRouting } from './sandbox-routing.mjs';
import { createHash } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { runSnapshot } from './table-qr.mjs';
import { recordCancellation } from './order-cancellation.mjs';

// Reconstruct a financial hold from the verified bill only. Today's menu, QR
// assignment and stations cannot tell us what was purchased in the past.
async function legacyHold(db, row, sessionId, paymentIntentId, session) {
  const venues = await db.collection('venues').find({ publicId: sandboxVenue },
    { session, projection: { _id: 1 } }).limit(2).toArray();
  const venueId = venues[0]?._id;
  if (venues.length !== 1 || !venueId || (row.assistedVenue && !venueId.equals(row.assistedVenue))) return null;
  if (await db.collection('paymentAttempts').findOne({ $or: [{ stripeSessionId: sessionId }, { paymentIntentId }] }, { session }) ||
      await db.collection('orders').findOne({ venueId, reference: row.reference }, { session })) return null;
  if (!Array.isArray(row.lines) || !row.lines.length || row.lines.some(line =>
    !safeNumber(line.quantity, 1, 99) || !safeNumber(line.unitCents, 0, 99_999_999))) return null;
  const lines = row.lines.map((line, index) => ({
    id: `line-${index}`, name: line.name, quantity: line.quantity, unitPriceCents: line.unitCents,
    totalCents: line.quantity * line.unitCents, modifiers: line.choices, components: [],
  }));
  if (lines.reduce((sum, line) => sum + line.totalCents, 0) !== row.totalCents) return null;
  return { orderId: new ObjectId(), venueId, venuePublicId: sandboxVenue, tableId: null, holdOnly: true,
    location: { label: row.table.tableLabel, floor: row.table.floorName }, lines };
}

const active = { $ne: false };
const safeNumber = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max;

export function kitchenLines(cart, priced, items, stations) {
  const byId = new Map(items.map(item => [item.id, item]));
  const allowedStations = new Set(stations.map(station => station.id));
  const lines = [];
  let total = 0;
  for (const [index, selection] of cart.lines.entries()) {
    const item = byId.get(selection.id);
    const confirmed = priced[index];
    if (!item || !confirmed || confirmed.quantity !== selection.quantity || confirmed.unitCents !== selection.unitPriceCents)
      return null;
    const deal = Array.isArray(item.dealComponents);
    const components = deal ? item.dealComponents.map((part, i) => ({
      id: `component-${i}`, name: byId.get(part.itemId)?.name, stationId: part.stationId,
      quantity: part.quantity, shareCents: part.shareCents,
    })) : [{ id: 'dish', name: item.name, stationId: item.stationId, quantity: 1 }];
    if (!components.length || components.some(part => !part.name || !allowedStations.has(part.stationId) ||
      !safeNumber(part.quantity, 1, 99) || !safeNumber(part.quantity * selection.quantity, 1, 9999) ||
      deal && !safeNumber(part.shareCents, 0, 99_999_999))) return null;
    if (deal && components.reduce((sum, part) => sum + part.quantity * part.shareCents, 0) !== confirmed.unitCents)
      return null;
    const totalCents = confirmed.unitCents * selection.quantity;
    total += totalCents;
    lines.push({ id: `line-${index}`, kind: deal ? 'deal' : 'dish', name: confirmed.name,
      quantity: selection.quantity, unitPriceCents: confirmed.unitCents, totalCents, modifiers: confirmed.choices,
      ...(selection.note && { note: selection.note }), components });
  }
  return total === cart.totalCents ? lines : null;
}

export async function snapshotSandboxDispatch(db, snapshot, tableLookup, cart, priced, session) {
  const venueId = snapshot.venue._id;
  const filter = { _id: venueId, publicId: snapshot.table.venueId, active };
  const venue = await db.collection('venues').findOne(filter, { session, projection: { stations: 1 } });
  const table = await db.collection('diningTables').findOne({ venueId, ...tableLookup, active }, { session });
  const menu = await db.collection('menus').findOne({ _id: venueId, venueId, revision: cart.revision }, { session });
  if (!venue || !table || !Array.isArray(menu?.items)) return null;
  const lines = kitchenLines(cart, priced, menu.items, venue.stations ?? []);
  return lines?.length ? { orderId: new ObjectId(), venueId, venuePublicId: snapshot.table.venueId,
    tableId: table._id, floorId: table.floorId, location: { label: snapshot.table.tableLabel, floor: snapshot.table.floorName }, lines,
    // Availability is checked against the identities bought, not a later deal definition.
    purchasedComponentIds: cart.lines.map(selection =>
      menu.items.find(item => item.id === selection.id)?.dealComponents?.map(part => part.itemId) ?? [selection.id]),
  } : null;
}

const outcome = row => ({ kind: 'paid', ...(row.dispatchState ? { dispatch: row.dispatchState } : {}) });

function settlementWork(row, menu) {
  const snapshot = row.dispatchSnapshot;
  const current = new Map((menu?.items ?? []).map(item => [item.id, item]));
  return snapshot.lines.flatMap((line, index) => {
    const selection = row.cart?.lines?.[index];
    const root = current.get(selection?.id);
    const options = new Map((root?.choices ?? []).flatMap(group => group.options).map(option => [option.id, option]));
    // Staff pauses, service hours and later prices do not change the paid contract.
    // An absent/sold-out purchased item or selected option cannot be silently substituted.
    const unavailable = !selection || !root || root.soldOut === true ||
      selection.optionIds?.some(id => !options.has(id) || options.get(id).soldOut === true);
    return line.components.map((part, partIndex) => {
      const purchasedId = snapshot.purchasedComponentIds?.[index]?.[partIndex];
      const original = current.get(purchasedId);
      // Older pending deal snapshots did not retain the component IDs. Match only
      // an unambiguous sold-out dish by its frozen name and shape; never substitute
      // a different current component into the purchased snapshot.
      const possible = !purchasedId && line.kind === 'deal' ? (root?.dealComponents ?? []).filter(candidate =>
        candidate.quantity === part.quantity && candidate.stationId === part.stationId &&
        current.get(candidate.itemId)?.name === part.name) : [];
      const soldOutLegacy = possible.length === 1 && current.get(possible[0].itemId)?.soldOut === true;
      const cancelled = Boolean(unavailable || (purchasedId && (!original || original.soldOut === true)) || soldOutLegacy);
      const purchasedQty = line.quantity * part.quantity;
      return { cancelled, suggestedCents: purchasedQty * (part.shareCents ?? line.unitPriceCents),
        ticket: { _id: new ObjectId(), venueId: snapshot.venueId, orderId: snapshot.orderId,
          lineId: line.id, componentId: part.id, stationId: part.stationId,
          version: 0, purchasedQty, stages: cancelled ? { cancelled: purchasedQty } : { sent: purchasedQty } } };
    });
  });
}

export async function confirmSandboxPayment(db, scopedRow, sessionId, config, paymentIntentId, now = new Date()) {
  return runSnapshot(db, async session => {
    const bills = db.collection('guestCheckoutTests');
    const key = { _id: scopedRow._id, stripeSessionId: sessionId };
    const row = await bills.findOne(key, { session });
    if (!row || row.cancelledAt) return { kind: 'checking' };
    const legacy = missingPilotRouting(row);
    const snapshot = legacy ? await legacyHold(db, row, sessionId, paymentIntentId, session) : row.dispatchSnapshot;
    if (legacy && !snapshot) return { kind: 'checking' };
    // A verified webhook retry may encounter a legacy held bill with no order.
    // Never release a historical hold or overwrite any existing ledger records.
    const repair = Boolean(row.paidConfirmedAt);
    if (repair && !legacy) {
      if (row.dispatchState !== 'held' || !snapshot || row.holdRecoveredAt) return outcome(row);
      const { orderId } = snapshot;
      if (await db.collection('orders').findOne({ _id: orderId }, { session })) return outcome(row);
      if (await db.collection('paymentAttempts').findOne({ orderId }, { session }) ||
          await db.collection('refundDecisions').findOne({ orderId }, { session }) ||
          await db.collection('tickets').findOne({ orderId }, { session })) return { kind: 'checking' };
    }
    if (!snapshot) {
      await bills.updateOne(key, { $set: { paidConfirmedAt: now } }, { session });
      return { kind: 'paid' };
    }
    // Claim the bill before inserting outcome records. This also serialises held settlements,
    // where the invalid destination guards might not have written anything.
    // The paid marker stays private to this transaction until the whole outcome commits.
    const paidAt = row.paidConfirmedAt ?? now;
    await bills.updateOne(key, { $set: { paidConfirmedAt: paidAt, ...((repair || legacy) && { holdRecoveredAt: now }),
      ...(legacy && { dispatchSnapshot: snapshot }) } }, { session });
    let dispatchState = 'held';
    // The frozen venue owns the payment even if dispatch was switched off.
    // Without a matching live gate, issue a routing hold and never create tickets.
    const dispatchEnabled = !snapshot.holdOnly && !repair && config.dispatchVenue === snapshot.venuePublicId;
    const stationIds = [...new Set(snapshot.lines.flatMap(line => line.components.map(part => part.stationId)))];
    // Use writes as guards: retirement or station/table changes must not race this release.
    const venue = dispatchEnabled && await db.collection('venues').updateOne({ _id: snapshot.venueId, publicId: snapshot.venuePublicId,
      active, 'floors.id': snapshot.floorId, 'stations.id': { $all: stationIds } }, { $inc: { sandboxDispatchSequence: 1 } }, { session });
    const table = venue && venue.matchedCount && await db.collection('diningTables').updateOne(
      { _id: snapshot.tableId, venueId: snapshot.venueId, floorId: snapshot.floorId, active }, { $inc: { sandboxDispatchSequence: 1 } }, { session });
    const refundDecisionId = table && table.matchedCount ? null : createHash('sha256').update(JSON.stringify([
      'checkout-routing-hold:v1', String(snapshot.venueId), String(snapshot.orderId),
    ])).digest('hex');
    const { orderId, venueId, tableId, location, lines } = snapshot;
    await db.collection('orders').insertOne({ _id: orderId, publicId: orderId.toHexString(), venueId,
      reference: row.reference, tableId, originalTableId: tableId, originalTableLocation: location,
      origin: row.assistedBy ? 'staff' : 'guest', ...(row.assistedBy && { submittedBy: row.assistedBy }), sandboxTest: true, currency: 'AUD', totalCents: row.totalCents, lines,
      paymentState: 'paid', paidAt, createdAt: row.createdAt,
      ...(refundDecisionId && { dispatchHold: { refundDecisionId } }) }, { session });
    await db.collection('paymentAttempts').insertOne({ _id: orderId, venueId, orderId,
      status: 'succeeded', mode: 'stripe-sandbox', currency: 'AUD', amountCents: row.totalCents,
      stripeSessionId: sessionId, paymentIntentId, refundableReservedCents: 0, refundedCents: 0, paidAt }, { session });
    if (refundDecisionId) {
      await db.collection('refundDecisions').insertOne({ _id: refundDecisionId, venueId, orderId,
        source: 'routing_hold', suggestedCents: row.totalCents, state: 'awaiting_decision', version: 0, createdAt: now }, { session });
    } else {
      // Menu publication and live availability take the same venue write lock above.
      // Read inside that transaction so a concurrent sale decision cannot use stale stock.
      const menu = await db.collection('menus').findOne({ _id: venueId, venueId }, { session, projection: { items: 1 } });
      const work = settlementWork(row, menu);
      await db.collection('tickets').insertMany(work.map(({ ticket }) => ticket), { session });
      for (const { ticket, cancelled, suggestedCents } of work) {
        if (!cancelled) continue;
        const cancellationId = createHash('sha256').update(JSON.stringify([
          'checkout-availability:v1', String(venueId), String(orderId), ticket.lineId, ticket.componentId,
        ])).digest('hex');
        await recordCancellation(db, { _id: cancellationId, venueId, orderId, ticketId: ticket._id,
          sourceStage: 'before_dispatch', quantity: ticket.purchasedQty, reason: 'stock', roleAtAction: 'system',
          source: 'checkout_availability', suggestedCents, versionAfter: ticket.version, at: now }, row.reference, session);
      }
      dispatchState = work.some(item => item.cancelled) ? 'review' : 'sent';
    }
    // Paid marker, order, tickets and refund review all commit or all roll back.
    await bills.updateOne(key, { $set: { dispatchState } }, { session });
    return { kind: 'paid', dispatch: dispatchState };
  });
}
