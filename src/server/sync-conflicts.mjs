import { createHash } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { activeVenue } from './staff-access.mjs';
import { balances, grant, hex, paid, revision, run, ServiceQueueError } from './service-queue.mjs';
import { syncModes, syncReasons } from '../state/sync-conflict-reasons.mjs';

const key = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const stale = () => new ServiceQueueError(409, 'The ticket or conflict changed. Refresh and review again.');
const iso = value => value instanceof Date && Number.isFinite(+value) ? value.toISOString() : null;
const absent = () => new ServiceQueueError(404, 'Conflict not found.');

async function manager(db, identity, publicId, session) {
  const context = await grant(db, identity, publicId, session);
  if (!['manager', 'super_admin'].includes(context.access.role))
    throw new ServiceQueueError(403, 'Only a Manager or Super Admin can review these conflicts.');
  return context;
}

async function currentFacts(db, venue, report, session) {
  const options = { session };
  const ticket = await db.collection('tickets').findOne({ venueId: venue._id, _id: report.ticketId }, options);
  const order = ticket && await db.collection('orders').findOne({ venueId: venue._id, _id: ticket.orderId, ...paid },
    { session, projection: { reference: 1, tableId: 1, transferVersion: 1, lines: 1 } });
  const table = order && await db.collection('diningTables').findOne({
    venueId: venue._id, _id: order.tableId, active: activeVenue,
  }, { session, projection: { label: 1, floorId: 1, publicId: 1, assignmentVersion: 1 } });
  return { ticket, order, table, floor: venue.floors?.find(floor => floor.id === table?.floorId) };
}

function describe(row, { ticket, order, table, floor }) {
  const facts = row.reportedFacts;
  const line = Array.isArray(order?.lines) && order.lines.find(line => line.id === ticket?.lineId);
  const component = Array.isArray(line?.components) && line.components.find(item => item.id === ticket?.componentId);
  const dish = component?.name ?? line?.name;
  const observed = row.observedFacts?.quantities;
  const observedQuantities = observed && ['awaitingDispatch', 'sent', 'preparing', 'ready', 'served', 'cancelled']
    .every(field => revision(observed[field])) ? Object.fromEntries(
      ['awaitingDispatch', 'sent', 'preparing', 'ready', 'served', 'cancelled'].map(field => [field, observed[field]])) : null;
  const kind = ['acknowledge', 'start', 'ready', 'serve'].includes(facts?.kind) ? facts.kind : null;
  const quantity = revision(facts?.quantity) ? facts.quantity : 0;
  const quantities = ticket && balances(ticket);
  const version = revision(ticket?.version) ? ticket.version : null;
  const review = createHash('sha256').update(JSON.stringify([row._id, row.state, version, quantities,
    hex(order?._id), hex(order?.tableId), order?.transferVersion, hex(table?._id), table?.assignmentVersion,
    table?.label, table?.publicId, floor?.id, floor?.name])).digest('hex');
  // A confirmed delivery may only move existing ready units at the unchanged destination.
  // Never revive cancelled units, apply blocked dependencies, or change money.
  const canCorrect = row.state === 'open' && row.outcome === 'conflict' && row.roleAtReport === 'runner' &&
    kind === 'serve' && Boolean(order && table && floor) && (table?.publicId ?? hex(table?._id)) === facts?.tableId &&
    (table?.assignmentVersion ?? 0) === facts?.assignmentVersion && version !== null &&
    version < Number.MAX_SAFE_INTEGER - 1 && quantity > 0 && quantities?.ready >= quantity;
  const resolution = row.resolution && {
    mode: row.resolution.mode, reason: row.resolution.reason, at: iso(row.resolution.at),
    auditRef: hex(row.resolution.auditId)?.slice(-8).toUpperCase() ?? null,
    quantities: row.resolution.quantities,
  };
  return { id: row._id, review, state: row.state, outcome: row.outcome, reportedAt: iso(row.occurredAt),
    role: row.roleAtReport === 'runner' ? 'Runner' : 'Cook', kind, quantity,
    orderReference: order?.reference ?? null, table: table?.label ?? null, floor: floor?.name ?? null,
    dish: typeof dish === 'string' ? dish : null, observed: observedQuantities,
    canCorrect, quantities, resolution: resolution ?? null };
}

async function staffName(db, venueId, staffId, session) {
  if (!hex(staffId)) return null;
  const member = await db.collection('memberships').findOne({ staffId, venueId }, { session, projection: { _id: 1 } });
  const staff = member && await db.collection('staffIdentities').findOne({ _id: staffId },
    { session, projection: { displayName: 1 } });
  const label = typeof staff?.displayName === 'string' ? staff.displayName.trim() : '';
  return /^[\p{L}\p{M} .,'’()-]{1,80}$/u.test(label) ? label : null;
}

function venueZone(value) {
  if (typeof value !== 'string') return 'Australia/Sydney';
  try { return new Intl.DateTimeFormat('en-AU', { timeZone: value }).resolvedOptions().timeZone; }
  catch { return 'Australia/Sydney'; }
}

function cursorPoint(value) {
  if (!value) return null;
  try {
    if (!/^[A-Za-z0-9_-]{20,160}$/.test(value)) throw new Error();
    const [time, id] = JSON.parse(Buffer.from(value, 'base64url').toString());
    const at = new Date(time);
    if (iso(at) !== time || !key(id)) throw new Error();
    return { at, id };
  } catch { throw new ServiceQueueError(400, 'Invalid conflict queue page.'); }
}

/** @param {{ id?: string | null, cursor?: string | null, state?: string | null }} [options] */
export async function listSyncConflicts(db, identity, publicId, options = {}) {
  const { id, cursor, state = 'open' } = options;
  if ((id && !key(id)) || !['open', 'resolved'].includes(state)) throw new ServiceQueueError(400, 'Choose a valid conflict.');
  const point = cursorPoint(cursor);
  return run(db, async session => {
    const { venue, access } = await manager(db, identity, publicId, session);
    const collection = db.collection('syncConflicts');
    const filter = { venueId: venue._id, state, createdAt: { $type: 'date' } };
    const rows = await collection.find({ ...filter, ...(point && {
      $or: [{ createdAt: { $gt: point.at } }, { createdAt: point.at, _id: { $gt: point.id } }],
    }) }, { session, projection: { _id: 1, occurredAt: 1, createdAt: 1, outcome: 1 } })
      .sort({ createdAt: 1, _id: 1 }).limit(31).toArray();
    const selectedId = id || rows[0]?._id;
    const selected = selectedId ? await collection.findOne({ _id: selectedId, venueId: venue._id }, { session }) : null;
    if (id && !selected) throw absent();
    const reviewer = await staffName(db, venue._id, access.staffId, session);
    const reporter = selected ? await staffName(db, venue._id, selected.originalActorId, session) : null;
    const facts = selected ? await currentFacts(db, venue, selected, session) : null;
    return { reviewer, timeZone: venueZone(venue.timeZone), rows: rows.slice(0, 30).map(row => ({ id: row._id, outcome: row.outcome, at: iso(row.occurredAt) })),
      next: rows.length > 30 ? Buffer.from(JSON.stringify([iso(rows[29].createdAt), rows[29]._id])).toString('base64url') : null,
      selected: selected && facts ? { ...describe(selected, facts), reporter } : null };
  });
}

export async function resolveSyncConflict(db, identity, publicId, data, now = new Date()) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).length !== 4 ||
      !key(data.id) || !key(data.review) || !Object.hasOwn(syncModes, data.mode) || !Object.hasOwn(syncReasons, data.reason) ||
      (data.mode === 'correct' && data.reason !== 'delivered'))
    throw new ServiceQueueError(400, 'Choose a valid resolution and reason.');
  return run(db, async session => {
    const { venue, access, member } = await manager(db, identity, publicId, session);
    const venueId = venue._id;
    const v = await db.collection('venues').updateOne({ _id: venueId, active: activeVenue },
      { $inc: { serviceSequence: 1 } }, { session });
    const m = await db.collection('memberships').updateOne({
      _id: member._id, active: true, role: access.role, pending: { $ne: true }, unclaimed: { $ne: true },
    }, { $inc: { administrationSequence: 1 } }, { session });
    if (!v.matchedCount || !m.matchedCount) throw stale();
    const conflicts = db.collection('syncConflicts');
    const row = await conflicts.findOne({ _id: data.id, venueId }, { session });
    if (!row) throw absent();
    const current = await currentFacts(db, venue, row, session);
    const view = describe(row, current);
    if (row.state !== 'open') {
      const last = row.resolution;
      if (last && hex(last.actorId) === hex(access.staffId) && last.review === data.review &&
          last.mode === data.mode && last.reason === data.reason) return view;
      throw stale();
    }
    if (view.review !== data.review) throw stale();
    let quantities = view.quantities;
    if (data.mode === 'correct') {
      if (!view.canCorrect || !current.ticket || !current.order || !current.table || !quantities) throw stale();
      const tableLock = await db.collection('diningTables').updateOne({
        _id: current.table._id, venueId, active: activeVenue, floorId: current.table.floorId,
        assignmentVersion: current.table.assignmentVersion ?? { $exists: false },
      }, { $inc: { serviceSequence: 1 } }, { session });
      const orderLock = await db.collection('orders').updateOne({
        _id: current.order._id, venueId, ...paid, tableId: current.order.tableId,
        transferVersion: current.order.transferVersion ?? { $exists: false },
      }, { $inc: { serviceSequence: 1 } }, { session });
      if (!tableLock.matchedCount || !orderLock.matchedCount) throw stale();
      const updated = await db.collection('tickets').updateOne({ _id: current.ticket._id, venueId,
        version: current.ticket.version, 'stages.ready': { $gte: view.quantity } },
      { $inc: { 'stages.ready': -view.quantity, 'stages.served': view.quantity, version: 1 } }, { session });
      if (!updated.matchedCount) throw stale();
      quantities = { ...quantities, ready: quantities.ready - view.quantity, served: quantities.served + view.quantity };
    }
    const auditId = new ObjectId();
    const resolution = { mode: data.mode, reason: data.reason, at: now, actorId: access.staffId, auditId,
      review: data.review, quantities };
    const saved = await conflicts.updateOne({ _id: data.id, venueId, state: 'open' },
      { $set: { state: 'resolved', resolution } }, { session });
    if (!saved.matchedCount) throw stale();
    await db.collection('auditEvents').insertOne({
      _id: auditId, venueId, actorId: access.staffId, roleAtAction: access.role, action: 'offline-conflict-resolved',
      resourceType: 'ticket', resourceId: row.ticketId, at: now,
      safeChange: { orderReference: view.orderReference, conflictResolution: data.mode, conflictReason: data.reason,
        correctedQuantity: data.mode === 'correct' ? view.quantity : 0 },
    }, { session });
    return describe({ ...row, state: 'resolved', resolution }, await currentFacts(db, venue, row, session));
  });
}
