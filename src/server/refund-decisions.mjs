import { createHash } from 'node:crypto';
import { activeVenue } from './staff-access.mjs';
import { grant, hex, paid, revision, run, same } from './service-queue.mjs';
import { closeReasons, refundStates } from '../state/refund-decision-rules.mjs';

const pageSize = 25;
const decisionId = /^[a-f0-9]{64}$/;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const cents = n => Number.isSafeInteger(n) && n >= 0 && n <= 100_000_000;
const okDate = n => n instanceof Date && Number.isFinite(n.getTime());
const iso = n => okDate(n) ? n.toISOString() : null;
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const text = (n, max) => typeof n === 'string' ? n.trim().slice(0, max) : '';
export class RefundDecisionError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const stale = () => new RefundDecisionError(409, 'This decision or its refundable balance changed. Refresh before trying again.');
const denied = () => new RefundDecisionError(403, 'Only an active Manager or Super Admin can review refund decisions in this venue.');

export function localRefundSimulation(db, identity, origin, env = process.env) {
  return !env.VERCEL && env.STAFF_REFUND_SIMULATION === '1' && db.databaseName === 'restaurant_qa' &&
    identity.issuer === 'https://qa-identity.example.invalid' && /^http:\/\/127\.0\.0\.1:[1-9][0-9]{3,4}$/.test(origin);
}

async function managerGrant(db, identity, venue, session) {
  const access = await grant(db, identity, venue, session).catch(error => {
    if (error?.status === 403) throw denied();
    throw error;
  });
  if (access.access.role !== 'manager' && access.access.role !== 'super_admin') throw denied();
  return access;
}

function range(cursor) {
  if (cursor === null || cursor === '') return {};
  const match = /^(\d{13}):([a-f0-9]{64})$/.exec(cursor);
  if (!match) throw new RefundDecisionError(400, 'Reload the first page of refund decisions.');
  const at = new Date(Number(match[1]));
  return { $or: [{ createdAt: { $lt: at } }, { createdAt: at, _id: { $lt: match[2] } }] };
}

function financial(order, payment) {
  if (!payment || !order || payment.amountCents !== order.totalCents || order.currency !== 'AUD' ||
      !cents(payment.amountCents) || payment.amountCents < 1 || payment.currency !== 'AUD' ||
      !cents(payment.refundableReservedCents) || !cents(payment.refundedCents) ||
      payment.refundableReservedCents + payment.refundedCents > payment.amountCents) return null;
  return { paid: payment.amountCents, reserved: payment.refundableReservedCents,
    refunded: payment.refundedCents, remaining: payment.amountCents - payment.refundableReservedCents - payment.refundedCents };
}

function onlyPayment(rows, order) {
  const matches = rows.filter(payment => same(payment.orderId, order?._id));
  return matches.length === 1 ? matches[0] : null;
}

export async function readRefundDecisions(db, identity, publicId, params, origin = '') {
  const state = params.get('state') ?? 'awaiting_decision';
  const cursor = params.get('cursor');
  const selected = params.get('selected');
  if (!Object.hasOwn(refundStates, state) || (selected !== null && !decisionId.test(selected)))
    throw new RefundDecisionError(400, 'Choose a valid refund decision filter.');
  const query = range(cursor);
  return run(db, async session => {
    const { venue } = await managerGrant(db, identity, publicId, session);
    const venueId = venue._id, simulated = localRefundSimulation(db, identity, origin);
    const decisions = db.collection('refundDecisions');
    const visible = { venueId, _id: { $regex: decisionId }, state: { $in: Object.keys(refundStates) }, createdAt: { $type: 'date' } };
    const grouped = await decisions.aggregate([{ $match: visible }, { $group: { _id: '$state', count: { $sum: 1 } } }], { session }).toArray();
    const list = await decisions.find({ ...visible, state, ...query }, { session })
      .sort({ createdAt: -1, _id: -1 }).limit(pageSize + 1).toArray();
    const rows = list.slice(0, pageSize);
    const pinned = selected && await decisions.findOne({ ...visible, _id: selected }, { session });
    const target = pinned ?? (selected ? null : rows[0] ?? null);
    const needed = [...rows, ...(target && !rows.some(row => row._id === target._id) ? [target] : [])];
    const orderIds = needed.map(row => row.orderId).filter(item => item?._bsontype === 'ObjectId');
    const orders = await db.collection('orders').find({ _id: { $in: orderIds }, venueId, ...paid },
      { session, projection: { reference: 1, tableId: 1, currency: 1, totalCents: 1, 'lines.id': 1,
        'lines.name': 1, 'lines.components.id': 1, 'lines.components.name': 1 } }).toArray();
    const tableIds = orders.map(row => row.tableId).filter(item => item?._bsontype === 'ObjectId');
    const tables = await db.collection('diningTables').find({ _id: { $in: tableIds }, venueId },
      { session, projection: { label: 1, floorId: 1 } }).toArray();
    const payments = await db.collection('paymentAttempts').find({ venueId, orderId: { $in: orderIds }, status: 'succeeded' },
      { session, projection: { orderId: 1, amountCents: 1, currency: 1, refundableReservedCents: 1, refundedCents: 1, mode: 1 } })
      .toArray();
    function summary(row) {
      const order = orders.find(item => same(item._id, row.orderId));
      const table = tables.find(item => same(item._id, order?.tableId));
      const floor = venue.floors?.find(item => item.id === table?.floorId);
      const payment = onlyPayment(payments, order);
      const balance = financial(order, payment);
      const suggested = cents(row.suggestedCents) ? row.suggestedCents : null;
      const maximum = balance && suggested !== null && order ? Math.min(balance.remaining, suggested) : 0;
      return {
        id: row._id, version: row.version, reference: typeof order?.reference === 'string' ? order.reference : 'Order unavailable',
        table: [text(floor?.name, 80), text(table?.label, 80)].filter(Boolean).join(' • ') || 'Table unavailable',
        state: row.state, createdAt: iso(row.createdAt), suggestedCents: suggested,
        paidCents: order?.currency === 'AUD' && cents(order.totalCents) ? order.totalCents : null,
        remainingCents: balance?.remaining ?? null,
        approvedCents: cents(row.approvedCents) ? row.approvedCents : null,
        maximumCents: simulated && payment?.mode === 'local-simulation' && row.simulation === true ? maximum : 0,
      };
    }
    let detail = null;
    if (target) {
      const order = orders.find(item => same(item._id, target.orderId));
      const cancellation = target.cancellationId && await db.collection('cancellations').findOne(
        { _id: target.cancellationId, venueId, orderId: target.orderId }, { session, projection: { ticketId: 1, quantity: 1, at: 1 } });
      const ticketId = cancellation?.ticketId ?? target.serviceTicketId;
      const ticket = order && ticketId?._bsontype === 'ObjectId' && await db.collection('tickets').findOne(
        { _id: ticketId, venueId, orderId: order._id }, { session, projection: { lineId: 1, componentId: 1, 'stages.served': 1 } });
      const line = ticket && Array.isArray(order?.lines) && order.lines.find(row => row?.id === ticket.lineId);
      const component = Array.isArray(line?.components) && line.components.find(row => row?.id === ticket.componentId);
      const history = await db.collection('refunds').find({ venueId, orderId: target.orderId, decisionId: target._id },
        { session, projection: { status: 1, requestedCents: 1, createdAt: 1, updatedAt: 1, mode: 1 } })
        .sort({ createdAt: -1, _id: -1 }).limit(8).toArray();
      detail = { ...summary(target), item: text(component?.name ?? line?.name, 120) || null,
        cancelled: Number.isSafeInteger(cancellation?.quantity) ? cancellation.quantity : 0,
        served: Number.isSafeInteger(ticket?.stages?.served) ? ticket.stages.served : 0,
        actedAt: iso(target.actedAt), actor: target.actorRole === 'super_admin' ? 'Super Admin' : target.actorRole === 'manager' ? 'Manager' : null,
        closeReason: Object.hasOwn(closeReasons, target.closeReason) ? closeReasons[target.closeReason] : null,
        simulated: target.simulation === true, canCheck: simulated && target.simulation === true && target.state === 'pending',
        history: history.map(row => ({ id: String(row._id), state: row.status,
          at: iso(row.updatedAt) ?? iso(row.createdAt), cents: cents(row.requestedCents) ? row.requestedCents : null,
          simulated: row.mode === 'local-simulation' })),
      };
    }
    const last = rows.at(-1);
    return { simulated, counts: Object.fromEntries(grouped.map(row => [row._id, row.count])),
      rows: rows.map(summary), detail, nextCursor: list.length > pageSize && last ? `${last.createdAt.getTime()}:${last._id}` : null };
  });
}

export function parseRefundAction(id, key, input) {
  const bad = () => new RefundDecisionError(400, 'Choose a valid refund action, amount or closure reason.');
  if (typeof id !== 'string' || !decisionId.test(id) || typeof key !== 'string' || !uuid.test(key) ||
      !input || typeof input !== 'object' || Array.isArray(input) ||
      !revision(input.version) || input.version >= Number.MAX_SAFE_INTEGER - 1) throw bad();
  const { action, version, amountCents, reason } = input;
  const keys = Object.keys(input).length;
  if (action === 'close' && keys === 3 && typeof reason === 'string' && Object.hasOwn(closeReasons, reason))
    return { id, key: key.toLowerCase(), action, version, reason };
  if (action === 'confirm' && keys === 3 && cents(amountCents) && amountCents > 0)
    return { id, key: key.toLowerCase(), action, version, amountCents };
  if (action === 'check' && keys === 2) return { id, key: key.toLowerCase(), action, version };
  throw bad();
}

export async function actOnRefundDecision(db, identity, publicId, id, key, input, origin = '', now = new Date()) {
  const data = parseRefundAction(id, key, input);
  return run(db, async session => {
    const { venue, access, member } = await managerGrant(db, identity, publicId, session);
    const venueId = venue._id, actorId = access.staffId;
    const v = await db.collection('venues').updateOne({ _id: venueId, active: activeVenue }, { $inc: { serviceSequence: 1 } }, { session });
    const m = await db.collection('memberships').updateOne({ _id: member._id, role: access.role, active: true,
      pending: { $ne: true }, unclaimed: { $ne: true } }, { $inc: { administrationSequence: 1 } }, { session });
    if (!v.matchedCount || !m.matchedCount) throw denied();
    const controls = db.collection('refundDecisionActions');
    const operation = digest(['s31', hex(venueId), data.key]);
    const fingerprint = digest(data);
    const previous = await controls.findOne({ _id: operation, venueId }, { session });
    if (previous) {
      if (!same(previous.actorId, actorId) || previous.fingerprint !== fingerprint) throw stale();
      return previous.result;
    }
    const ledger = db.collection('refundDecisions');
    const row = await ledger.findOne({ _id: id, venueId }, { session });
    if (!row) throw new RefundDecisionError(404, 'Refund decision not found in this venue.');
    if (row.version !== data.version) throw stale();
    const orders = db.collection('orders');
    const order = await orders.findOne({ _id: row.orderId, venueId, ...paid },
      { session, projection: { currency: 1, totalCents: 1, reference: 1 } });
    if (!order) throw stale();
    let status, updates = {}, auditAmount = null;
    const refunds = db.collection('refunds');
    if (data.action === 'close') {
      if (row.state !== 'awaiting_decision' && !(row.state === 'follow_up' && row.simulation === true &&
          localRefundSimulation(db, identity, origin))) throw stale();
      status = 'closed';
      updates = { closeReason: data.reason };
    } else {
      // There is deliberately no Stripe client, credential accessor, or live refund job in this release.
      if (!localRefundSimulation(db, identity, origin) || row.simulation !== true)
        throw new RefundDecisionError(403, 'Online refunds are disabled. This action is only available in disposable local QA.');
      const attempts = db.collection('paymentAttempts');
      const choices = await attempts.find({ venueId, orderId: order._id, status: 'succeeded' }, { session }).limit(2).toArray();
      const payment = choices.length === 1 && choices[0].mode === 'local-simulation' ? choices[0] : null;
      const balance = financial(order, payment);
      if (!balance) throw stale();
      const paymentMatch = { _id: payment._id, venueId, orderId: order._id, mode: 'local-simulation', status: 'succeeded',
        refundedCents: balance.refunded, refundableReservedCents: balance.reserved };
      if (data.action === 'confirm') {
        if (row.state !== 'awaiting_decision' && row.state !== 'follow_up') throw stale();
        if (row.state === 'follow_up' && data.amountCents !== row.approvedCents) throw stale();
        auditAmount = data.amountCents;
        if (!cents(row.suggestedCents) || auditAmount > Math.min(row.suggestedCents, balance.remaining))
          throw new RefundDecisionError(422, 'The amount exceeds the confirmed payment balance or this decision’s paid allocation.');
        const hold = await attempts.updateOne(paymentMatch, { $inc: { refundableReservedCents: auditAmount } }, { session });
        if (!hold.matchedCount) throw stale();
        await refunds.insertOne({ _id: operation, venueId, orderId: order._id, decisionId: id, paymentAttemptId: payment._id,
          requestedCents: auditAmount, confirmedBy: actorId, status: 'pending', mode: 'local-simulation', createdAt: now, updatedAt: now }, { session });
        status = 'pending';
        updates = { refundId: operation, approvedCents: auditAmount };
      } else {
        if (row.state !== 'pending') throw stale();
        const refundMatch = { _id: row.refundId, venueId, orderId: order._id, decisionId: id, status: 'pending',
          paymentAttemptId: payment._id, mode: 'local-simulation' };
        const refund = await refunds.findOne(refundMatch, { session });
        if (!refund || !cents(refund.requestedCents) || refund.requestedCents < 1 ||
            row.approvedCents !== refund.requestedCents || refund.requestedCents > balance.reserved) throw stale();
        if (payment.testOutcome !== 'completed' && payment.testOutcome !== 'failed')
          return { state: 'pending', version: row.version, id };
        const completed = payment.testOutcome === 'completed';
        auditAmount = refund.requestedCents;
        const release = await attempts.updateOne(paymentMatch,
          { $inc: { refundableReservedCents: -auditAmount, refundedCents: completed ? auditAmount : 0 } }, { session });
        if (!release.matchedCount) throw stale();
        status = completed ? 'completed' : 'follow_up';
        const recorded = await refunds.updateOne(refundMatch, { $set: { status, updatedAt: now } }, { session });
        if (!recorded.matchedCount) throw stale();
      }
    }
    const updated = await ledger.updateOne({ _id: id, venueId, state: row.state, version: row.version },
      { $set: { ...updates, state: status, actedAt: now, actorId, actorRole: access.role }, $inc: { version: 1 } }, { session });
    if (!updated.matchedCount) throw stale();
    await db.collection('auditEvents').insertOne({ venueId, actorId, roleAtAction: access.role,
      resourceType: 'order', resourceId: order._id, action: 'refund-decision-updated', at: now,
      safeChange: { orderReference: order.reference, refundDecisionState: status,
        ...(auditAmount !== null && { refundDecisionCents: auditAmount }),
        ...(data.reason && { refundCloseReason: data.reason }), ...(row.simulation && { refundSimulation: true }) } }, { session });
    const result = { id, state: status, version: row.version + 1 };
    await controls.insertOne({ _id: operation, venueId, actorId, fingerprint, result, createdAt: now }, { session });
    return result;
  });
}
