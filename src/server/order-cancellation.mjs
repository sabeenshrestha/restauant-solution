import { createHash } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { activeVenue } from './staff-access.mjs';
import { cancellationReasons } from '../state/cancellation-reasons.mjs';
import { balances, expediterLimit, grant, hex, orderByReference, outstanding, paid, revision, run, same, ServiceQueueError } from './service-queue.mjs';

const id = /^[a-f0-9]{24}$/;
const key = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const positive = n => Number.isSafeInteger(n) && n > 0 && n <= 9999;
const cents = n => Number.isSafeInteger(n) && n >= 0 && n <= 100_000_000;
const stale = () => new ServiceQueueError(409, 'The ticket changed. Review refreshed quantities before cancelling.');
const denied = () => new ServiceQueueError(403, 'Only an active Manager or Super Admin can cancel dishes in this venue.');

export function parseCancellation(orderId, requestKey, input) {
  if (typeof orderId !== 'string' || !id.test(orderId) || typeof requestKey !== 'string' || !key.test(requestKey) ||
      !input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(field => !['ticketId', 'expectedVersion', 'sourceStage', 'quantity', 'reason', 'note'].includes(field)) ||
      typeof input.ticketId !== 'string' || !id.test(input.ticketId) ||
      !revision(input.expectedVersion) || input.expectedVersion >= Number.MAX_SAFE_INTEGER - 1 ||
      !outstanding.includes(input.sourceStage) || !positive(input.quantity) ||
      typeof input.reason !== 'string' || !Object.hasOwn(cancellationReasons, input.reason) ||
      (input.note !== undefined && (typeof input.note !== 'string' || input.note.length > 250 || /\p{Cc}/u.test(input.note))))
    throw new ServiceQueueError(400, 'Choose an unserved stage, quantity, and reason. Notes are limited to 250 characters.');
  return { orderId, requestKey: requestKey.toLowerCase(), ticketId: input.ticketId, expectedVersion: input.expectedVersion,
    sourceStage: input.sourceStage, quantity: input.quantity, reason: input.reason, note: input.note?.trim() ?? '' };
}

async function managerGrant(db, identity, publicId, session) {
  const result = await grant(db, identity, publicId, session);
  if (result.access.role !== 'manager' && result.access.role !== 'super_admin') throw denied();
  return result;
}

function componentOf(order, ticket) {
  const lines = Array.isArray(order.lines) ? order.lines.filter(row => row?.id === ticket.lineId) : [];
  const line = lines.length === 1 ? lines[0] : null;
  const parts = Array.isArray(line?.components) ? line.components : [];
  const matches = parts.filter(row => row?.id === ticket.componentId);
  return { line, parts, component: matches.length === 1 ? matches[0] : null };
}

function paidShare(order, ticket) {
  // Never substitute current menu prices or guess at a split after discounts.
  if (order.currency !== 'AUD' || !cents(order.totalCents) || !Array.isArray(order.lines) ||
      !order.lines.every(row => cents(row?.totalCents)) ||
      order.lines.reduce((sum, row) => sum + row.totalCents, 0) !== order.totalCents) return null;
  const { line, parts, component } = componentOf(order, ticket);
  if (!component || !positive(line.quantity) || !cents(line.unitPriceCents) ||
      line.quantity * line.unitPriceCents !== line.totalCents) return null;
  if (parts.length === 1 && line.kind !== 'deal' && component.shareCents == null)
    return ticket.purchasedQty === line.quantity ? line.unitPriceCents : null;
  if (parts.length > 8 || !parts.every(part => positive(part?.quantity) && cents(part?.shareCents)) ||
      new Set(parts.map(part => part.id)).size !== parts.length ||
      parts.reduce((sum, part) => sum + part.quantity * part.shareCents, 0) !== line.unitPriceCents ||
      ticket.purchasedQty !== line.quantity * component.quantity) return null;
  return component.shareCents;
}

function describe(order, ticket, venue) {
  const quantities = balances(ticket);
  if (!quantities || !revision(ticket.version) || !hex(ticket._id)) throw stale();
  const { line, parts, component } = componentOf(order, ticket);
  const label = component?.name ?? line?.name;
  return {
    id: hex(ticket._id), version: ticket.version, lineId: ticket.lineId, purchased: ticket.purchasedQty,
    name: typeof label === 'string' ? label.slice(0, 120) : 'Paid dish',
    deal: (parts.length > 1 || line?.kind === 'deal') && typeof line?.name === 'string' ? line.name.slice(0, 120) : null,
    station: venue.stations?.find(row => row.id === ticket.stationId)?.name ?? 'Station unavailable',
    quantities, unitCents: paidShare(order, ticket),
  };
}

export async function readOrderCancellation(db, identity, publicId, reference) {
  return run(db, async session => {
    const { venue } = await managerGrant(db, identity, publicId, session);
    const order = await orderByReference(db, venue._id, reference, session);
    const tickets = await db.collection('tickets').find({ venueId: venue._id, orderId: order._id },
      { session, projection: { purchasedQty: 1, lineId: 1, componentId: 1, stationId: 1, stages: 1, version: 1 } })
      .sort({ stationId: 1, _id: 1 }).limit(expediterLimit + 1).toArray();
    if (tickets.length > expediterLimit) throw stale();
    const table = await db.collection('diningTables').findOne({ _id: order.tableId, venueId: venue._id },
      { session, projection: { label: 1, floorId: 1 } });
    const floor = table && venue.floors?.find(row => row.id === table.floorId);
    const counts = new Map();
    for (const ticket of tickets) {
      const group = JSON.stringify([ticket.lineId, ticket.componentId]);
      counts.set(group, (counts.get(group) ?? 0) + 1);
    }
    return { orderId: hex(order._id), reference: order.reference,
      table: table?.label ?? 'Table unavailable', floor: floor?.name ?? '',
      items: tickets.map(ticket => {
        const item = describe(order, ticket, venue);
        return counts.get(JSON.stringify([ticket.lineId, ticket.componentId])) > 1 ? { ...item, unitCents: null } : item;
      }) };
  });
}

// The manager action and checkout settlement use the same append-only records.
export async function recordCancellation(db, cancellation, orderReference, session) {
  const { _id: cancellationId, venueId, orderId, suggestedCents, actorId, roleAtAction, at, quantity, reason } = cancellation;
  await db.collection('cancellations').insertOne(cancellation, { session });
  await db.collection('refundDecisions').insertOne({ _id: cancellationId, cancellationId, venueId, orderId,
    suggestedCents, state: 'awaiting_decision', version: 0, createdAt: at }, { session });
  await db.collection('auditEvents').insertOne({ venueId, ...(actorId && { actorId }), roleAtAction, at,
    action: 'unserved-quantity-cancelled', resourceType: 'order', resourceId: orderId,
    safeChange: { orderReference, cancelledQuantity: quantity, cancellationReason: reason } }, { session });
}

export async function cancelUnserved(db, identity, publicId, orderId, requestKey, input, now = new Date()) {
  const data = parseCancellation(orderId, requestKey, input);
  return run(db, async session => {
    const { venue, access, member } = await managerGrant(db, identity, publicId, session);
    const venueId = venue._id;
    const v = await db.collection('venues').updateOne({ _id: venueId, active: activeVenue },
      { $inc: { serviceSequence: 1 } }, { session });
    const m = await db.collection('memberships').updateOne({ _id: member._id, role: access.role, active: true,
      pending: { $ne: true }, unclaimed: { $ne: true } }, { $inc: { administrationSequence: 1 } }, { session });
    if (!v.matchedCount || !m.matchedCount) throw denied();

    const cancellationId = createHash('sha256').update(JSON.stringify(['cancellation', hex(venueId), data.requestKey])).digest('hex');
    const fingerprint = createHash('sha256').update(JSON.stringify(data)).digest('hex');
    const cancellations = db.collection('cancellations');
    const prior = await cancellations.findOne({ _id: cancellationId, venueId }, { session });
    if (prior) {
      if (!same(prior.actorId, access.staffId) || prior.fingerprint !== fingerprint)
        throw new ServiceQueueError(409, 'This cancellation request was already used. Reload before trying again.');
      return { ...prior.result, replayed: true };
    }

    const orders = db.collection('orders');
    const order = await orders.findOne({ _id: new ObjectId(data.orderId), venueId, ...paid },
      { session, projection: { tableId: 1, reference: 1, lines: 1, currency: 1, totalCents: 1 } });
    if (!order) throw new ServiceQueueError(404, 'Paid order not found in this venue.');
    const ticketId = new ObjectId(data.ticketId);
    const tickets = db.collection('tickets');
    const target = { _id: ticketId, venueId, orderId: order._id, version: data.expectedVersion };
    const ticket = await tickets.findOne(target, { session });
    const before = ticket && balances(ticket);
    if (!before || before[data.sourceStage] < data.quantity) throw stale();
    const orderLock = await orders.updateOne({ _id: order._id, venueId, ...paid, tableId: order.tableId },
      { $inc: { serviceSequence: 1 } }, { session });
    if (!orderLock.matchedCount) throw stale();

    const component = describe(order, ticket, venue);
    const duplicate = component.unitCents != null && await tickets.findOne({ _id: { $ne: ticketId }, venueId, orderId: order._id,
      lineId: ticket.lineId, componentId: ticket.componentId }, { session, projection: { _id: 1 } });
    const suggestedCents = duplicate || component.unitCents == null ? null : component.unitCents * data.quantity;
    const changed = await tickets.updateOne({ ...target, [`stages.${data.sourceStage}`]: { $gte: data.quantity } }, { $inc: {
      [`stages.${data.sourceStage}`]: -data.quantity, 'stages.cancelled': data.quantity, version: 1,
    } }, { session });
    if (!changed.matchedCount) throw stale();
    const result = { cancellationId, version: data.expectedVersion + 1, quantity: data.quantity, suggestedCents,
      ticketId: data.ticketId, refundState: 'awaiting_decision', replayed: false };
    await recordCancellation(db, { _id: cancellationId, venueId, orderId: order._id, ticketId, sourceStage: data.sourceStage,
      quantity: data.quantity, reason: data.reason, ...(data.note && { note: data.note }), actorId: access.staffId,
      roleAtAction: access.role, fingerprint, suggestedCents, versionAfter: result.version, at: now, result }, order.reference, session);
    return result;
  });
}
