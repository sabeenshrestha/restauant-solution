import { createHash } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { acknowledgementWarningMinutes } from '../state/acknowledgement-warning.mjs';
import { activeVenue, staffVenueAccess } from './staff-access.mjs';
import { runnerCanDeliver } from './runner-assignments.mjs';
import { tableAuditLocation } from './table-audit-location.mjs';
import { MAX_VENUE_TABLES } from './venue-settings.mjs';

const stages = ['awaitingDispatch', 'sent', 'preparing', 'ready', 'served', 'cancelled'];
export const outstanding = stages.slice(0, 4);
const actions = { acknowledge: null, start: ['sent', 'preparing'], ready: ['preparing', 'ready'], serve: ['ready', 'served'] };
const id = /^[0-9a-f]{24}$/;
const actionId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const revision = value => Number.isSafeInteger(value) && value >= 0 && value < Number.MAX_SAFE_INTEGER;
const qty = value => revision(value) && value <= 9999;
export const hex = value => value?.toHexString?.();
export const same = (left, right) => Boolean(hex(left) && hex(left) === hex(right));
const validDate = value => value instanceof Date && Number.isFinite(value.getTime());
export const paid = { paymentState: 'paid', paidAt: { $type: 'date' } };
const cap = 240;
export const run = (db, fn) => db.client.withSession(session =>
  session.withTransaction(() => fn(session), { readConcern: { level: 'snapshot' } }));

export class ServiceQueueError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const denied = () => new ServiceQueueError(403, 'You do not have access to this service action or queue.');
const stale = () => new ServiceQueueError(409, 'This ticket or its destination changed. Refresh before trying again.');

export function balances(ticket) {
  const result = Object.fromEntries(stages.map(stage => [stage, ticket.stages?.[stage] ?? 0]));
  return stages.every(stage => qty(result[stage])) && qty(ticket.purchasedQty) && ticket.purchasedQty > 0 &&
    stages.reduce((sum, stage) => sum + result[stage], 0) === ticket.purchasedQty ? result : null;
}

export async function grant(db, identity, publicId, session) {
  const venue = await db.collection('venues').findOne({ publicId, active: activeVenue },
    { session, projection: { floors: 1, stations: 1, acknowledgementWarningMinutes: 1, settingsVersion: 1, timeZone: 1 } });
  const access = venue && await staffVenueAccess(db, identity, venue._id, session);
  if (!access) throw denied();
  // Pending and unclaimed staff cannot view service details or mutate tickets.
  const member = await db.collection('memberships').findOne({
    venueId: venue._id, staffId: access.staffId, role: access.role, active: true,
    pending: { $ne: true }, unclaimed: { $ne: true },
  }, { session, projection: { _id: 1 } });
  if (!member) throw denied();
  return { venue, access, member };
}

const stationPresenceId = (venueId, station) => createHash('sha256')
  .update(JSON.stringify([hex(venueId), station])).digest('hex');

export async function reportStationHeartbeat(db, identity, publicId, stationId, now = new Date()) {
  if (typeof stationId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(stationId))
    throw new ServiceQueueError(400, 'Choose a valid station.');
  return run(db, async session => {
    const { venue, access, member } = await grant(db, identity, publicId, session);
    if (access.role !== 'cook') throw denied();
    // Serialize with station removal, venue deactivation and membership revocation.
    const v = await db.collection('venues').updateOne({ _id: venue._id, active: activeVenue, 'stations.id': stationId },
      { $inc: { stationPresenceSequence: 1 } }, { session });
    if (!v.matchedCount) throw new ServiceQueueError(404, 'This station is unavailable.');
    const m = await db.collection('memberships').updateOne({ _id: member._id, role: 'cook', active: true,
      pending: { $ne: true }, unclaimed: { $ne: true } }, { $inc: { administrationSequence: 1 } }, { session });
    if (!m.matchedCount) throw denied();
    const row = await db.collection('stationPresence').findOneAndUpdate(
      { _id: stationPresenceId(venue._id, stationId) },
      { $setOnInsert: { venueId: venue._id, stationId }, $max: { lastSeenAt: now } },
      { upsert: true, returnDocument: 'after', session },
    );
    return { lastSeenAt: row.lastSeenAt.toISOString() };
  });
}

async function runnerForTable(db, table, session) {
  if (!hex(table?.assignedRunnerMembershipId) || !hex(table?.assignedRunnerId)) return null;
  const member = await db.collection('memberships').findOne({
    _id: table.assignedRunnerMembershipId, venueId: table.venueId, staffId: table.assignedRunnerId,
    active: true, role: 'runner', pending: { $ne: true }, unclaimed: { $ne: true },
  }, { session, projection: { staffId: 1, version: 1 } });
  return member && (member.version ?? 0) === table.assignedRunnerMembershipVersion ? member.staffId : null;
}

function describeTicket(ticket, row, venue, access, assigned, now, warning) {
  const quantities = balances(ticket);
  const station = venue.stations?.find(x => x.id === ticket.stationId);
  const line = Array.isArray(row.lines) && row.lines.find(x => x.id === ticket.lineId);
  const component = Array.isArray(line?.components) && line.components.find(x => x.id === ticket.componentId);
  const floor = venue.floors?.find(x => x.id === row.table?.floorId);
  const hasDestination = Boolean(row.table && floor && row.table.active !== false);
  if (!quantities || !revision(ticket.version) || !hex(ticket._id) || !validDate(row.paidAt)) return null;
  const runner = access.role === 'runner';
  return {
    ticketId: hex(ticket._id), version: ticket.version,
    ...(ticket.ticketNumber && { ticketNumber: ticket.ticketNumber }),
    orderId: typeof row.publicId === 'string' ? row.publicId : hex(row._id),
    reference: typeof row.reference === 'string' && row.reference ? row.reference : 'Paid order',
    destination: hasDestination ? { id: row.table.publicId ?? hex(row.table._id), floor: floor.name, label: row.table.label,
      assignmentVersion: row.table.assignmentVersion ?? 0 } : null,
    stationId: ticket.stationId, station: station?.name ?? 'Station unavailable',
    stationAvailable: Boolean(station),
    name: component?.name ?? line?.name ?? 'Paid dish',
    // Do not expose order notes or modifiers to a runner from other stages.
    modifiers: runner ? [] : (Array.isArray(line?.modifiers) ? line.modifiers.map(x =>
      typeof x === 'string' ? x : x?.label).filter(x => typeof x === 'string').slice(0, 20) : []),
    note: !runner && typeof line?.note === 'string' ? line.note.slice(0, 160) : '',
    quantities, purchasedQty: ticket.purchasedQty, paidAt: row.paidAt.toISOString(),
    acknowledged: validDate(ticket.acknowledgedAt),
    ...(validDate(ticket.acknowledgedAt) && { acknowledgedAt: ticket.acknowledgedAt.toISOString() }),
    overdue: !validDate(ticket.acknowledgedAt) && quantities.sent > 0 && now - row.paidAt >= warning * 60_000,
    ...(runner && { assignment: !assigned ? 'unassigned' : same(assigned, access.staffId) ? 'mine' : 'assigned' }),
  };
}

// Seek by the full sort key so a ticket leaving page one cannot shift page two.
function afterTicket(cursor, cook) {
  if (cursor == null) return [];
  const match = /^([01]):(-?\d{1,16}):([a-f0-9]{24})$/.exec(cursor);
  const paidAt = new Date(Number(match?.[2]));
  if (!match || !validDate(paidAt) || (!cook && match[1] === '1'))
    throw new ServiceQueueError(400, 'Invalid service queue cursor.');
  const later = { $or: [
    { 'order.paidAt': { $gt: paidAt } },
    { 'order.paidAt': paidAt, _id: { $gt: new ObjectId(match[3]) } },
  ] };
  if (!cook) return [{ $match: later }];
  // Cooks receive active work before recently completed tickets.
  return [{ $match: match[1] === '1' ? { $or: [{ working: false }, later] } : { working: false, ...later } }];
}

/** @param {string | null} [cursor] */
export async function readServiceQueue(db, identity, publicId, now = new Date(), cursor = null) {
  return run(db, async session => {
    const { venue, access } = await grant(db, identity, publicId, session);
    const role = access.role;
    const warning = acknowledgementWarningMinutes(venue.acknowledgementWarningMinutes);
    const seek = afterTicket(cursor, role === 'cook');
    const selectedStages = role === 'cook' ? ['sent', 'preparing', 'ready', 'cancelled'] : outstanding;
    const rows = await db.collection('tickets').aggregate([
      { $match: { venueId: venue._id, $or: selectedStages.map(stage => ({ [`stages.${stage}`]: { $gt: 0 } })) } },
      { $lookup: { from: 'orders', localField: 'orderId', foreignField: '_id', as: 'order',
        pipeline: [{ $match: { venueId: venue._id, ...paid } },
          { $project: { publicId: 1, reference: 1, tableId: 1, paidAt: 1, lines: 1 } }] } },
      { $unwind: '$order' },
      ...(role === 'cook' ? [
        { $set: { working: { $or: [{ $gt: ['$stages.sent', 0] }, { $gt: ['$stages.preparing', 0] }] } } },
        { $match: { $or: [{ working: true }, { 'order.paidAt': { $gte: new Date(now.getTime() - 43200000) } }] } },
        ...seek,
        { $sort: { working: -1, 'order.paidAt': 1, _id: 1 } },
      ] : [...seek, { $sort: { 'order.paidAt': 1, _id: 1 } }]),
      { $limit: cap + 1 },
      { $lookup: { from: 'diningTables', localField: 'order.tableId', foreignField: '_id', as: 'table',
        pipeline: [{ $match: { venueId: venue._id } }, { $project: { venueId: 1, publicId: 1, floorId: 1, label: 1, active: 1, assignmentVersion: 1,
          assignedRunnerId: 1, assignedRunnerMembershipId: 1, assignedRunnerMembershipVersion: 1 } }] } },
      { $set: { 'order.table': { $first: '$table' } } },
    ], { session }).toArray();
    const owners = new Map();
    const result = [];
    for (const ticket of rows.slice(0, cap)) {
      const table = ticket.order.table;
      const key = hex(table?._id);
      if (role === 'runner' && key && !owners.has(key)) owners.set(key, await runnerForTable(db, table, session));
      const row = describeTicket(ticket, ticket.order, venue, access, owners.get(key), now, warning);
      if (row) result.push(row);
    }
    const last = rows.length > cap ? rows[cap - 1] : null;
    const manages = role === 'manager' || role === 'super_admin';
    const stations = venue.stations ?? [];
    const presence = manages && stations.length ? await db.collection('stationPresence').find(
      { _id: { $in: stations.map(station => stationPresenceId(venue._id, station.id)) }, venueId: venue._id },
      { session, projection: { stationId: 1, lastSeenAt: 1 } },
    ).toArray() : [];
    const seen = new Map(presence.filter(x => validDate(x.lastSeenAt)).map(x => [x.stationId, x.lastSeenAt.toISOString()]));
    return { role, asOf: now.toISOString(), acknowledgementWarningMinutes: warning, truncated: Boolean(last),
      ...(last && { nextCursor: `${last.working ? 1 : 0}:${last.order.paidAt.getTime()}:${hex(last._id)}` }),
      stations: stations.map(({ id, name }) => ({ id, name, ...(manages && { lastSeenAt: seen.get(id) ?? null }) })), rows: result };
  });
}

export const expediterLimit = 1200; // 150 cart lines times the maximum of 8 components per fixed deal.

const exactReference = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export async function orderByReference(db, venueId, reference, session) {
  if (typeof reference !== 'string' || !exactReference.test(reference))
    throw new ServiceQueueError(400, 'Enter the exact order reference.');
  const matches = await db.collection('orders').find({ venueId, reference, ...paid },
    { session, projection: { reference: 1, tableId: 1, originalTableId: 1, originalTableLocation: 1,
      transferVersion: 1, paidAt: 1, lines: 1, currency: 1, totalCents: 1 } }).limit(2).toArray();
  if (!matches.length) throw new ServiceQueueError(404, 'No paid order with that reference in this venue.');
  if (matches.length !== 1) throw new ServiceQueueError(409, 'This reference matches more than one order. Check with support.');
  return matches[0];
}

export async function readExpediterOrder(db, identity, publicId, reference, now = new Date()) {
  return run(db, async session => {
    const { venue, access } = await grant(db, identity, publicId, session);
    if (access.role !== 'manager' && access.role !== 'super_admin') throw denied();
    const order = await orderByReference(db, venue._id, reference, session);
    const table = order.tableId?._bsontype === 'ObjectId' ? await db.collection('diningTables').findOne(
      { _id: order.tableId, venueId: venue._id, active: activeVenue }, { session, projection: { floorId: 1, label: 1 } }) : null;
    const floor = table && venue.floors?.find(row => row.id === table.floorId);
    const tickets = await db.collection('tickets').find({ venueId: venue._id, orderId: order._id },
      { session, projection: { lineId: 1, componentId: 1, stationId: 1, version: 1, purchasedQty: 1,
        stages: 1, acknowledgedAt: 1 } }).sort({ stationId: 1, _id: 1 }).limit(expediterLimit + 1).toArray();
    if (tickets.length > expediterLimit)
      throw new ServiceQueueError(409, 'This order is too large to display as a complete station view.');
    const rows = tickets.map(ticket => {
      const match = describeTicket(ticket, order, venue, access, undefined, now,
        acknowledgementWarningMinutes(venue.acknowledgementWarningMinutes));
      if (!match || typeof match.stationId !== 'string')
        throw new ServiceQueueError(409, 'This order has an incomplete station record. Refresh or check with support.');
      return { id: match.ticketId, stationId: match.stationId, station: match.station,
        name: match.name, quantities: match.quantities };
    });
    return { reference: order.reference, paidAt: order.paidAt.toISOString(), asOf: now.toISOString(),
      destination: floor && table?.label ? { floor: floor.name, label: table.label } : null, rows };
  });
}

export function parseServiceAction(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      !Object.hasOwn(actions, input.kind) || typeof input.actionId !== 'string' || !actionId.test(input.actionId) ||
      typeof input.ticketId !== 'string' || !id.test(input.ticketId) || !revision(input.expectedVersion) ||
      !qty(input.quantity) || (input.kind === 'acknowledge' ? input.quantity !== 0 : input.quantity < 1) ||
      Object.keys(input).length !== (input.kind === 'serve' ? 7 : 5) ||
      (input.kind === 'serve' && (typeof input.tableId !== 'string' || input.tableId.length < 1 ||
        input.tableId.length > 150 || !revision(input.assignmentVersion)))) {
    throw new ServiceQueueError(400, 'Choose a valid ticket action and quantity.');
  }
  const { kind, ticketId, expectedVersion, quantity } = input;
  return { actionId: input.actionId.toLowerCase(), kind, ticketId, expectedVersion, quantity,
    ...(kind === 'serve' && { tableId: input.tableId, assignmentVersion: input.assignmentVersion }) };
}

/** @param {{deviceId: string, occurredAt: string, dependsOn?: string} | undefined} [offline] */
export async function applyServiceAction(db, identity, publicId, input, now = new Date(), offline = undefined) {
  const data = parseServiceAction(input);
  return run(db, async session => {
    const { venue, access, member } = await grant(db, identity, publicId, session);
    if (access.role !== (data.kind === 'serve' ? 'runner' : 'cook')) throw denied();
    const venueId = venue._id;
    // Serialize with venue deactivation and role changes, as with runner assignments.
    const sequence = await db.collection('venues').findOneAndUpdate({ _id: venueId, active: activeVenue },
      { $inc: { serviceSequence: 1 } }, { session, returnDocument: 'after', projection: { serviceSequence: 1 } });
    const m = await db.collection('memberships').updateOne({ _id: member._id, active: true, role: access.role,
      pending: { $ne: true }, unclaimed: { $ne: true } }, { $inc: { administrationSequence: 1 } }, { session });
    if (!sequence || !m.matchedCount) throw denied();
    const log = db.collection('serviceActions');
    const key = createHash('sha256').update(`${hex(venueId)}:${data.actionId}`).digest('hex');
    const fingerprint = JSON.stringify(data);
    const conflicts = db.collection('syncConflicts');
    const previousConflict = await conflicts.findOne({ _id: key, venueId }, { session });
    const reportFingerprint = offline && JSON.stringify([data, offline]);
    if (previousConflict) {
      if (!offline || !same(previousConflict.originalActorId, access.staffId) ||
          previousConflict.reportFingerprint !== reportFingerprint) throw stale();
      return { status: previousConflict.outcome, conflictId: key, replayed: true };
    }
    const prior = await log.findOne({ _id: key }, { session });
    if (prior) {
      if (!same(prior.actorId, access.staffId) || prior.fingerprint !== fingerprint ||
          (prior.reportFingerprint && prior.reportFingerprint !== reportFingerprint)) throw stale();
      return { version: prior.version, replayed: true };
    }
    async function conflict(reason, outcome = 'conflict', observed = null) {
      if (!offline) throw stale();
      await conflicts.insertOne({ _id: key, venueId, actionId: data.actionId, ticketId: new ObjectId(data.ticketId),
        originalActorId: access.staffId, roleAtReport: access.role, deviceId: offline.deviceId,
        occurredAt: new Date(offline.occurredAt), receivedAt: now, createdAt: now,
        state: 'open', outcome, reason, reportFingerprint,
        reportedFacts: { ...data, ...(offline.dependsOn && { dependsOn: offline.dependsOn }) },
        observedFacts: observed }, { session });
      return { status: outcome, conflictId: key, replayed: false };
    }
    if (offline?.dependsOn) {
      const dependency = createHash('sha256').update(`${hex(venueId)}:${offline.dependsOn}`).digest('hex');
      const accepted = await log.findOne({ _id: dependency, venueId, actorId: access.staffId,
        ticketId: new ObjectId(data.ticketId), version: data.expectedVersion }, { session, projection: { _id: 1 } });
      if (!accepted) return conflict('Earlier offline change did not apply.', 'blocked');
    }
    const tickets = db.collection('tickets');
    const ticket = await tickets.findOne({ _id: new ObjectId(data.ticketId), venueId }, { session });
    const quantities = ticket && balances(ticket);
    const observed = ticket ? { version: ticket.version, quantities, acknowledged: validDate(ticket.acknowledgedAt) } : null;
    if (!ticket || !quantities || ticket.version !== data.expectedVersion)
      return conflict('Ticket quantities or version changed.', 'conflict', observed);
    const orders = db.collection('orders');
    const order = await orders.findOne({ _id: ticket.orderId, venueId, ...paid }, { session, projection: { tableId: 1 } });
    if (!order) return conflict('Paid order is no longer available.', 'conflict', observed);
    if (data.kind === 'serve') {
      const tables = db.collection('diningTables');
      const table = await tables.findOne({ _id: order.tableId, venueId, active: activeVenue }, { session });
      if (!table || !venue.floors?.some(x => x.id === table.floorId) || (table.publicId ?? hex(table._id)) !== data.tableId ||
          (table.assignmentVersion ?? 0) !== data.assignmentVersion)
        return conflict('Table destination or assignment changed.', 'conflict', observed);
      if (!runnerCanDeliver(access.staffId, await runnerForTable(db, table, session))) {
        if (!offline) throw denied();
        return conflict('Delivery now belongs to another runner.', 'conflict', observed);
      }
      const locked = await tables.updateOne({ _id: table._id, venueId, active: activeVenue,
        assignmentVersion: table.assignmentVersion ?? { $exists: false } }, { $inc: { serviceSequence: 1 } }, { session });
      if (!locked.matchedCount) throw stale();
    } else if (!venue.stations?.some(x => x.id === ticket.stationId))
      return conflict('Station is no longer available.', 'conflict', observed);
    // A destination change contends on the same order before the quantities commit.
    const lockedOrder = await orders.updateOne({ _id: order._id, venueId, ...paid, tableId: order.tableId },
      { $inc: { serviceSequence: 1 } }, { session });
    if (!lockedOrder.matchedCount) throw stale();
    const transition = actions[data.kind];
    const update = { $inc: { version: 1 } };
    if (transition) {
      const [from, to] = transition;
      if (quantities[from] < data.quantity || (data.kind === 'start' && !validDate(ticket.acknowledgedAt)))
        return conflict('There are no longer enough units in that stage.', 'conflict', observed);
      update.$inc[`stages.${from}`] = -data.quantity;
      update.$inc[`stages.${to}`] = data.quantity;
    } else {
      if (validDate(ticket.acknowledgedAt) || quantities.sent === 0)
        return conflict('Acknowledgement is no longer available.', 'conflict', observed);
      update.$set = { acknowledgedAt: now };
    }
    // The existing venue write provides a unique number, including for concurrent first actions.
    const ticketNumber = ticket.ticketNumber ?? sequence.serviceSequence;
    update.$set = { ...update.$set, ticketNumber };
    const result = await tickets.updateOne({ _id: ticket._id, venueId, version: data.expectedVersion }, update, { session });
    if (!result.matchedCount) throw stale();
    const version = data.expectedVersion + 1;
    await log.insertOne({ _id: key, venueId, actionId: data.actionId, actorId: access.staffId,
      roleAtAction: access.role, ticketId: ticket._id, ticketNumber, kind: data.kind, quantity: data.quantity,
      expectedVersion: data.expectedVersion, version, fingerprint, receivedAt: now,
      ...(offline && { reportFingerprint, occurredAt: new Date(offline.occurredAt), deviceId: offline.deviceId,
        ...(offline.dependsOn && { dependsOn: offline.dependsOn }) }) }, { session });
    return { version, replayed: false };
  });
}

const transferConflict = () => new ServiceQueueError(409, 'The order or venue layout changed. Reload the order before confirming.');
const tableView = (venue, table) => ({ id: hex(table._id), label: table.label,
  floor: venue.floors?.find(floor => floor.id === table.floorId)?.name ?? 'Previous floor' });

async function transferableTickets(db, venueId, orderId, session) {
  const tickets = await db.collection('tickets').find({ venueId, orderId },
    { session, projection: { stages: 1, version: 1, purchasedQty: 1, stationId: 1, lineId: 1, componentId: 1 } })
    .limit(expediterLimit + 1).toArray();
  if (tickets.length > expediterLimit || tickets.some(row => !balances(row) || !revision(row.version) ||
      row.version >= Number.MAX_SAFE_INTEGER - 1))
    throw new ServiceQueueError(409, 'This order has incomplete station records and cannot be moved.');
  return tickets;
}

const hasWork = rows => rows.some(row => outstanding.some(stage => (row.stages?.[stage] ?? 0) > 0));

export async function readOrderTransfer(db, identity, publicId, reference) {
  return run(db, async session => {
    const { venue, access } = await grant(db, identity, publicId, session);
    if (access.role !== 'manager' && access.role !== 'super_admin') throw denied();
    const order = await orderByReference(db, venue._id, reference, session);
    const tickets = await transferableTickets(db, venue._id, order._id, session);
    if (!hasWork(tickets)) throw new ServiceQueueError(409, 'Only orders with outstanding dishes can be moved.');
    const tables = db.collection('diningTables');
    const current = await tables.findOne({ _id: order.tableId, venueId: venue._id }, { session });
    if (!current) throw new ServiceQueueError(409, 'This order has no recorded source table.');
    const original = order.originalTableLocation ?? (same(order.originalTableId ?? order.tableId, order.tableId)
      ? tableView(venue, current) : await tables.findOne({ _id: order.originalTableId, venueId: venue._id }, { session })
        .then(table => table ? tableView(venue, table) : null));
    const destinations = await tables.find({ venueId: venue._id, active: activeVenue, _id: { $ne: order.tableId },
      floorId: { $in: (venue.floors ?? []).map(floor => floor.id) } }, { session, projection: { label: 1, floorId: 1 } })
      .sort({ floorId: 1, label: 1, _id: 1 }).limit(MAX_VENUE_TABLES + 1).toArray();
    if (destinations.length > MAX_VENUE_TABLES) throw transferConflict();
    const siblings = await db.collection('orders').find({ venueId: venue._id, tableId: order.tableId,
      _id: { $ne: order._id }, ...paid }, { session, projection: { reference: 1 } })
      .sort({ paidAt: -1, _id: -1 }).limit(11).toArray();
    return {
      orderId: hex(order._id), reference: order.reference, version: order.transferVersion ?? 0,
      settingsVersion: venue.settingsVersion ?? 0, original: original ? { floor: original.floor, label: original.label } : null,
      current: tableView(venue, current), destinations: destinations.map(table => tableView(venue, table)),
      otherReferences: siblings.slice(0, 10).flatMap(row =>
        typeof row.reference === 'string' && exactReference.test(row.reference) ? [row.reference] : []),
      moreOrders: siblings.length > 10,
      items: tickets.map(row => {
        const line = Array.isArray(order.lines) && order.lines.find(item => item.id === row.lineId);
        const component = Array.isArray(line?.components) && line.components.find(item => item.id === row.componentId);
        return { id: hex(row._id), name: component?.name ?? line?.name ?? 'Paid dish',
          station: venue.stations?.find(station => station.id === row.stationId)?.name ?? 'Station unavailable',
          remaining: outstanding.reduce((total, stage) => total + (row.stages?.[stage] ?? 0), 0) };
      }).filter(item => item.remaining > 0),
    };
  });
}

export async function transferOrder(db, identity, publicId, orderId, input, now = new Date()) {
  if (typeof orderId !== 'string' || !id.test(orderId) || !input || typeof input !== 'object' ||
      Object.keys(input).length !== 4 || typeof input.from !== 'string' || !id.test(input.from) ||
      typeof input.to !== 'string' || !id.test(input.to) || input.from === input.to ||
      !revision(input.version) || input.version >= Number.MAX_SAFE_INTEGER - 1 || !revision(input.settingsVersion))
    throw new ServiceQueueError(400, 'Choose a different destination and send the current order and layout versions.');
  return run(db, async session => {
    const { venue, access, member } = await grant(db, identity, publicId, session);
    if (access.role !== 'manager' && access.role !== 'super_admin') throw denied();
    if ((venue.settingsVersion ?? 0) !== input.settingsVersion) throw transferConflict();
    // Same venue and membership write guards as service actions. On retry all
    // reads below run again, including readiness, source and active destination.
    const v = await db.collection('venues').updateOne({ _id: venue._id, active: activeVenue },
      { $inc: { serviceSequence: 1 } }, { session });
    const m = await db.collection('memberships').updateOne({ _id: member._id, active: true, role: access.role,
      pending: { $ne: true }, unclaimed: { $ne: true } }, { $inc: { administrationSequence: 1 } }, { session });
    if (!v.matchedCount || !m.matchedCount) throw denied();
    const orders = db.collection('orders');
    const order = await orders.findOne({ _id: new ObjectId(orderId), venueId: venue._id, ...paid },
      { session, projection: { tableId: 1, originalTableId: 1, originalTableLocation: 1, reference: 1, transferVersion: 1 } });
    if (!order) throw new ServiceQueueError(404, 'Paid order not found in this venue.');
    if (hex(order.tableId) !== input.from || (order.transferVersion ?? 0) !== input.version) throw transferConflict();
    const tables = db.collection('diningTables');
    const source = await tables.findOne({ _id: order.tableId, venueId: venue._id }, { session });
    const target = await tables.findOne({ _id: new ObjectId(input.to), venueId: venue._id, active: activeVenue }, { session });
    if (!source || !target || !venue.floors?.some(floor => floor.id === target.floorId)) throw transferConflict();
    const tickets = await transferableTickets(db, venue._id, order._id, session);
    if (!hasWork(tickets)) throw new ServiceQueueError(409, 'There are no outstanding dishes left to move.');

    const originalId = order.originalTableId ?? source._id;
    const originalTable = same(originalId, source._id) ? source
      : await tables.findOne({ _id: originalId, venueId: venue._id }, { session });
    const from = tableView(venue, source), to = tableView(venue, target);
    const updated = await orders.updateOne({ _id: order._id, venueId: venue._id, ...paid, tableId: source._id,
      transferVersion: order.transferVersion ?? { $exists: false } }, {
      $set: { tableId: target._id, originalTableId: originalId,
        ...(!order.originalTableLocation && originalTable && { originalTableLocation: tableView(venue, originalTable) }) },
      $inc: { transferVersion: 1, serviceSequence: 1 },
    }, { session });
    if (!updated.matchedCount) throw transferConflict();
    // Invalidate stale delivery controls even if the order is later moved back.
    // Do not move, re-create or change a single station quantity.
    const changed = await db.collection('tickets').updateMany({ venueId: venue._id, orderId: order._id,
      _id: { $in: tickets.map(row => row._id) } }, { $inc: { version: 1 } }, { session });
    if (changed.matchedCount !== tickets.length) throw transferConflict();
    await db.collection('auditEvents').insertOne({ venueId: venue._id, action: 'order-transferred', resourceType: 'order',
      resourceId: order._id, actorId: access.staffId, roleAtAction: access.role, at: now,
      safeChange: { orderReference: order.reference,
        fromTable: { id: source._id, ...tableAuditLocation(venue, source) },
        toTable: { id: target._id, ...tableAuditLocation(venue, target) } } }, { session });
    return { reference: order.reference, from, to, at: now.toISOString() };
  });
}
