import { grant, run, applyServiceAction, parseServiceAction, ServiceQueueError } from './service-queue.mjs';

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const day = 86400000;
export function parseReplay(input, now) {
  const invalid = () => new ServiceQueueError(400, 'Send a bounded offline service batch with valid action IDs and times.');
  if (!input || typeof input !== 'object' || Object.keys(input).length !== 2 || typeof input.deviceId !== 'string' ||
      !uuid.test(input.deviceId) || !Array.isArray(input.actions) || !input.actions.length || input.actions.length > 12) throw invalid();
  const seen = new Set();
  return input.actions.map(row => {
    if (!row || typeof row !== 'object' || Object.keys(row).some(k => !['body', 'occurredAt', 'dependsOn'].includes(k)) ||
        typeof row.occurredAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(row.occurredAt)) throw invalid();
    const body = parseServiceAction(row.body);
    const time = new Date(row.occurredAt);
    if (!Number.isFinite(time.getTime()) || time.toISOString() !== row.occurredAt || time - now > 300000 ||
        now - time > 7 * day || seen.has(body.actionId) ||
        (row.dependsOn !== undefined && (typeof row.dependsOn !== 'string' || !uuid.test(row.dependsOn) ||
          row.dependsOn.toLowerCase() === body.actionId))) throw invalid();
    seen.add(body.actionId);
    return { body, deviceId: input.deviceId.toLowerCase(), occurredAt: row.occurredAt,
      ...(row.dependsOn !== undefined && { dependsOn: row.dependsOn.toLowerCase() }) };
  });
}

export async function replayOfflineActions(db, identity, venue, input, now = new Date()) {
  // Resolution checks are read-only. Never resubmit a terminal action to discover its status.
  if (input && typeof input === 'object' && Object.hasOwn(input, 'conflictIds')) {
    const { deviceId, conflictIds } = input;
    if (Object.keys(input).length !== 2 || typeof deviceId !== 'string' || !uuid.test(deviceId) ||
        !Array.isArray(conflictIds) || !conflictIds.length || conflictIds.length > 80 ||
        conflictIds.some(id => typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)))
      throw new ServiceQueueError(400, 'Choose up to 80 saved conflict references.');
    return run(db, async session => {
      const { venue: current, access } = await grant(db, identity, venue, session);
      const rows = await db.collection('syncConflicts').find({
        _id: { $in: conflictIds }, venueId: current._id, originalActorId: access.staffId,
        roleAtReport: access.role, deviceId: deviceId.toLowerCase(), state: 'resolved',
      }, { session, projection: { _id: 1 } }).toArray();
      return { results: [], resolvedIds: rows.map(row => row._id) };
    });
  }
  const actions = parseReplay(input, now);
  const results = [];
  for (const { body, ...report } of actions) {
    try {
      const outcome = await applyServiceAction(db, identity, venue, body, now, report);
      results.push('status' in outcome
        ? { actionId: body.actionId, status: outcome.status, conflictId: outcome.conflictId }
        : { actionId: body.actionId, status: 'applied', ticketVersion: outcome.version });
    } catch (error) {
      if (error instanceof ServiceQueueError && [403, 409].includes(error.status))
        results.push({ actionId: body.actionId, status: 'blocked' });
      else throw error;
    }
  }
  return { results };
}
