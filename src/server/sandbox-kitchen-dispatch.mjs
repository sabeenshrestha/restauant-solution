import { ObjectId } from 'mongodb';
import { runSnapshot } from './table-qr.mjs';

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
      quantity: selection.quantity, unitPriceCents: confirmed.unitCents, totalCents, modifiers: confirmed.choices, components });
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
    tableId: table._id, floorId: table.floorId, location: { label: snapshot.table.tableLabel, floor: snapshot.table.floorName }, lines } : null;
}

const outcome = row => ({ kind: 'paid', ...(row.dispatchState ? { dispatch: row.dispatchState } : {}) });

export async function confirmSandboxPayment(db, scopedRow, sessionId, config, now = new Date()) {
  return runSnapshot(db, async session => {
    const bills = db.collection('guestCheckoutTests');
    const key = { _id: scopedRow._id, stripeSessionId: sessionId };
    const row = await bills.findOne(key, { session });
    if (!row) return { kind: 'checking' };
    if (row.paidConfirmedAt) return outcome(row);
    const snapshot = row.dispatchSnapshot;
    if (!snapshot) {
      await bills.updateOne(key, { $set: { paidConfirmedAt: now } }, { session });
      return { kind: 'paid' };
    }
    let dispatchState = 'held';
    if (config.dispatchVenue === snapshot.venuePublicId) {
      const stationIds = [...new Set(snapshot.lines.flatMap(line => line.components.map(part => part.stationId)))];
      // Use writes as guards: retirement or station/table changes must not race this release.
      const venue = await db.collection('venues').updateOne({ _id: snapshot.venueId, publicId: snapshot.venuePublicId,
        active, 'floors.id': snapshot.floorId, 'stations.id': { $all: stationIds } }, { $inc: { sandboxDispatchSequence: 1 } }, { session });
      const table = venue.matchedCount && await db.collection('diningTables').updateOne(
        { _id: snapshot.tableId, venueId: snapshot.venueId, floorId: snapshot.floorId, active }, { $inc: { sandboxDispatchSequence: 1 } }, { session });
      if (table?.matchedCount) {
        const { orderId, venueId, tableId, location, lines } = snapshot;
        await db.collection('orders').insertOne({ _id: orderId, publicId: orderId.toHexString(), venueId,
          reference: row.reference, tableId, originalTableId: tableId, originalTableLocation: location,
          origin: row.assistedBy ? 'staff' : 'guest', ...(row.assistedBy && { submittedBy: row.assistedBy }), sandboxTest: true, currency: 'AUD', totalCents: row.totalCents, lines,
          paymentState: 'paid', paidAt: now, createdAt: row.createdAt }, { session });
        await db.collection('tickets').insertMany(lines.flatMap(line => line.components.map(part => {
          const purchasedQty = line.quantity * part.quantity;
          return { venueId, orderId, lineId: line.id, componentId: part.id, stationId: part.stationId,
            version: 0, purchasedQty, stages: { sent: purchasedQty } };
        })), { session });
        dispatchState = 'sent';
      }
    }
    // Paid marker, order and initial tickets all commit or all roll back.
    await bills.updateOne(key, { $set: { paidConfirmedAt: now, dispatchState } }, { session });
    return { kind: 'paid', dispatch: dispatchState };
  });
}
