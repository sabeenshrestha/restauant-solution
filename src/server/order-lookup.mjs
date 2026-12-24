import { listPage } from './list-page.mjs';
import { ObjectId } from 'mongodb';
import { activeVenue, staffVenueAccess } from './staff-access.mjs';
import { MAX_VENUE_TABLES } from './venue-settings.mjs';

const referencePattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const objectId = /^[a-f0-9]{24}$/;
const maxRows = 30;
const day = 86_400_000;
const dateOk = value => value instanceof Date && Number.isFinite(value.getTime());
const text = (value, limit) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
const cents = value => Number.isSafeInteger(value) && value >= 0 && value <= 100_000_000 ? value : null;

export class OrderLookupError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const invalid = () => new OrderLookupError(400, 'Enter an exact reference or choose a table and time window.');
const denied = () => new OrderLookupError(403, 'Order lookup is restricted to Managers and Super Admins for this venue.');

function instant(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) throw invalid();
  const date = new Date(value);
  if (!dateOk(date) || date.toISOString() !== value) throw invalid();
  return date;
}

export function parseLookup(params, now) {
  const keys = [...params.keys()];
  if (!keys.length) return null;
  if (keys.length === 1 && keys[0] === 'reference' && referencePattern.test(params.get('reference')))
    return { reference: params.get('reference') };
  const paging = new URLSearchParams(params);
  for (const key of ['table', 'from', 'to']) {
    if (params.getAll(key).length !== 1) throw invalid();
    paging.delete(key);
  }
  const { limit, offset, direction } = listPage(paging, { sort: 'createdAt', max: maxRows, invalid });
  const table = params.get('table');
  if (!objectId.test(table)) throw invalid();
  const from = instant(params.get('from')), to = instant(params.get('to'));
  if (to <= from || to - from > 3 * 60 * 60 * 1000 || to - now > 5 * 60 * 1000 || now - from > 90 * day)
    throw invalid();
  return { table: new ObjectId(table), from, to, limit, offset, direction };
}

function state(row) {
  if (row.paymentState === 'paid' && dateOk(row.paidAt)) return 'paid';
  if (['failed', 'payment_failed'].includes(row.paymentState)) return 'failed';
  if (['refunded', 'partially_refunded', 'cancelled', 'canceled', 'voided'].includes(row.paymentState)) return 'closed';
  return 'uncertain';
}

function timezone(value) {
  if (typeof value === 'string') {
    try { return new Intl.DateTimeFormat('en-AU', { timeZone: value }).resolvedOptions().timeZone; } catch { /* legacy venue */ }
  }
  return 'Australia/Sydney';
}

function safeRound(row, location) {
  const total = cents(row.totalCents), subtotal = cents(row.subtotalCents), tax = cents(row.taxCents);
  const status = state(row);
  const decisionId = row.dispatchHold?.refundDecisionId;
  const held = status === 'paid' && row.sandboxTest === true && typeof decisionId === 'string' && /^[a-f0-9]{64}$/.test(decisionId);
  const saved = held && row.originalTableLocation;
  const destination = location ?? (saved && { floor: text(saved.floor, 80), label: text(saved.label, 80) });
  return {
    ...(held && { heldRefundDecisionId: decisionId }),
    id: row._id.toHexString(), reference: row.reference, state: status,
    roundNumber: Number.isSafeInteger(row.roundNumber) && row.roundNumber > 0 ? row.roundNumber : null,
    at: dateOk(row.createdAt) ? row.createdAt.toISOString() : dateOk(row.paidAt) ? row.paidAt.toISOString() : null,
    paidAt: status === 'paid' ? row.paidAt.toISOString() : null,
    table: destination ? { floor: destination.floor, label: destination.label } : null,
    currency: row.currency === 'AUD' ? 'AUD' : null,
    totalCents: row.currency === 'AUD' ? total : null,
    breakdown: row.currency === 'AUD' && total !== null && subtotal !== null && tax !== null && subtotal + tax === total
      ? { subtotal, tax } : null,
    items: Array.isArray(row.lines) ? row.lines.slice(0, 150).flatMap((line, slot) => {
      const name = text(line?.name, 120);
      const quantity = line?.quantity;
      if (!name || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 9999) return [];
      return [{ slot, name, quantity, totalCents: row.currency === 'AUD' ? cents(line.totalCents) : null }];
    }) : [],
  };
}

export async function readOrderLookup(db, identity, publicId, params, now = new Date()) {
  const query = parseLookup(params, now);
  return db.client.withSession(session => session.withTransaction(async () => {
    const venue = await db.collection('venues').findOne({ publicId, active: activeVenue },
      { session, projection: { floors: 1, timeZone: 1 } });
    const grant = venue && await staffVenueAccess(db, identity, venue._id, session);
    if (!grant || !['manager', 'super_admin'].includes(grant.role)) throw denied();
    const member = await db.collection('memberships').findOne({ venueId: venue._id, staffId: grant.staffId,
      role: grant.role, active: true, pending: { $ne: true }, unclaimed: { $ne: true } }, { session, projection: { _id: 1 } });
    if (!member) throw denied();

    const timeZone = timezone(venue.timeZone);
    const tables = db.collection('diningTables');
    const tableProjection = { label: 1, floorId: 1, active: 1 };
    const view = row => ({ id: row._id.toHexString(), label: text(row.label, 80) || 'Unnamed table',
      floor: text(venue.floors?.find(floor => floor.id === row.floorId)?.name, 80) || 'Previous floor',
      retired: row.active === false });
    if (!query) {
      const list = await tables.find({ venueId: venue._id, _id: { $type: 'objectId' } }, { session, projection: tableProjection })
        .sort({ active: -1, floorId: 1, label: 1, _id: 1 }).limit(MAX_VENUE_TABLES + 1).toArray();
      return { timeZone, tables: list.slice(0, MAX_VENUE_TABLES).map(view), truncated: list.length > MAX_VENUE_TABLES };
    }

    const table = query.table && await tables.findOne({ _id: query.table, venueId: venue._id }, { session, projection: tableProjection });
    if (query.table && !table) return { timeZone, rows: [], truncated: false };
    const match = query.reference ? { reference: query.reference } : {
      tableId: table._id, $or: [
        { createdAt: { $gte: query.from, $lt: query.to } },
        { createdAt: { $not: { $type: 'date' } }, paidAt: { $gte: query.from, $lt: query.to } },
      ],
    };
    const { direction = 1, limit = maxRows, offset = 0 } = query;
    const rows = await db.collection('orders').find({ venueId: venue._id, _id: { $type: 'objectId' }, ...match },
      { session, projection: { reference: 1, roundNumber: 1, tableId: 1, paymentState: 1, createdAt: 1, paidAt: 1, currency: 1,
        totalCents: 1, subtotalCents: 1, taxCents: 1, sandboxTest: 1, 'originalTableLocation.floor': 1, 'originalTableLocation.label': 1,
        'dispatchHold.refundDecisionId': 1, 'lines.name': 1, 'lines.quantity': 1, 'lines.totalCents': 1 } })
      .sort({ createdAt: direction, paidAt: direction, _id: direction }).skip(offset).limit(query.reference ? 2 : limit + 1).toArray();
    if (query.reference && rows.length > 1) throw new OrderLookupError(409, 'More than one round has that reference. Ask a manager to check the ledger.');
    const linked = table ? [table] : await tables.find({ venueId: venue._id, _id: { $in: rows.map(row => row.tableId) } },
      { session, projection: tableProjection }).toArray();
    const locations = new Map(linked.map(row => [row._id.toHexString(), view(row)]));
    return { timeZone, truncated: rows.length > limit, ...(rows.length > limit && { nextOffset: offset + limit }),
      rows: rows.slice(0, limit)
      .filter(row => typeof row.reference === 'string' && referencePattern.test(row.reference))
      .map(row => safeRound(row, locations.get(row.tableId?.toHexString?.()))) };
  }, { readConcern: { level: 'snapshot' } }));
}
