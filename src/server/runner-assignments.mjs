import { activeVenue, staffVenueAccess } from './staff-access.mjs';
import { tableAuditLocation } from './table-audit-location.mjs';

const active = { $ne: false };
const managers = ['manager', 'super_admin'];
const roles = [...managers, 'runner'];
const run = (db, action) => db.client.withSession(session =>
  session.withTransaction(() => action(session), { readConcern: { level: 'snapshot' } }));
const tableRef = row => row.publicId ?? row._id.toHexString();
const asId = value => value?.toHexString?.();
const revision = row => row.version ?? 0;

export class RunnerAssignmentError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const stale = () => new RunnerAssignmentError(409, 'This table or runner changed. Refresh assignments before saving.');

async function grantFor(db, identity, publicId, allowed, session) {
  const venue = await db.collection('venues').findOne({ publicId, active },
    { session, projection: { name: 1, floors: 1 } });
  const access = venue && await staffVenueAccess(db, identity, venue._id, session);
  if (!access || !allowed.includes(access.role))
    throw new RunnerAssignmentError(403, 'You do not have access to these table assignments.');
  return { venue, access };
}

// Include the venue document in the write transaction. A snapshot read alone
// does not serialize assignment writes with concurrent venue deactivation.
async function lockAssignmentVenue(db, venueId, floorId, session) {
  const venue = await db.collection('venues').updateOne(
    { _id: venueId, active: activeVenue, 'floors.id': floorId },
    { $inc: { runnerAssignmentSequence: 1 } },
    { session },
  );
  return venue.matchedCount === 1;
}

const activeRunners = (venueId) => ({ venueId, active: true, role: 'runner',
  pending: { $ne: true }, unclaimed: { $ne: true } });

async function venueRunners(db, venueId, revealNames, session) {
  return db.collection('memberships').aggregate([
    { $match: activeRunners(venueId) },
    { $lookup: { from: 'staffIdentities', localField: 'staffId', foreignField: '_id', as: 'staff',
      pipeline: [{ $project: { _id: 1, ...(revealNames && { displayName: 1 }) } }] } },
    { $unwind: '$staff' },
    { $project: { staffId: 1, version: 1, ...(revealNames && { name: '$staff.displayName' }) } },
  ], { session }).toArray();
}

const venueTables = (db, venueId, session) => db.collection('diningTables').find(
  { venueId, active }, { session, projection: { publicId: 1, floorId: 1, label: 1, assignmentVersion: 1,
    assignedRunnerId: 1, assignedRunnerMembershipId: 1, assignedRunnerMembershipVersion: 1 } },
).sort({ label: 1, _id: 1 }).toArray();

function effectiveRunner(row, catalog) {
  const candidate = catalog.get(asId(row.assignedRunnerMembershipId));
  return candidate && asId(candidate.staffId) === asId(row.assignedRunnerId) &&
    revision(candidate) === row.assignedRunnerMembershipVersion ? candidate : null;
}

/** Call only with a venue-authorised, active runner and resolved current assignment. */
export const runnerCanDeliver = (callerStaffId, assignedStaffId) =>
  Boolean(asId(callerStaffId)) && (!assignedStaffId || asId(callerStaffId) === asId(assignedStaffId));

function tableView(row, floors, catalog, access, manage) {
  const selected = effectiveRunner(row, catalog);
  const status = selected ? (runnerCanDeliver(access.staffId, selected.staffId) ? 'mine' : 'assigned') : 'unassigned';
  return {
    id: tableRef(row), label: row.label, floor: floors.get(row.floorId), version: row.assignmentVersion ?? 0, status,
    ...(manage && { runnerId: selected ? asId(selected._id) : null, previousRunnerUnavailable: Boolean(row.assignedRunnerId && !selected) }),
  };
}

export async function readRunnerAssignments(db, identity, publicId) {
  return run(db, async session => {
    const { venue, access } = await grantFor(db, identity, publicId, roles, session);
    const manage = managers.includes(access.role);
    const runnerRows = await venueRunners(db, venue._id, manage, session);
    if (!manage && !runnerRows.some(row => asId(row.staffId) === asId(access.staffId)))
      throw new RunnerAssignmentError(403, 'Runner access is no longer active.');
    const catalog = new Map(runnerRows.map(row => [asId(row._id), row]));
    const floors = new Map((venue.floors ?? []).map(row => [row.id, row.name]));
    const rows = await venueTables(db, venue._id, session);
    const runners = !manage ? [] : runnerRows.map(row => ({ id: asId(row._id), version: revision(row),
      name: typeof row.name === 'string' ? row.name.trim() : '' }));
    const counts = new Map();
    for (const row of runners) {
      const name = row.name.replace(/\s+/g, ' ').toLowerCase();
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    for (const row of runners) {
      const original = row.name;
      if (!original || counts.get(original.replace(/\s+/g, ' ').toLowerCase()) > 1) {
        row.name = `${original ? `${original} · ` : ''}Runner ${row.id}`;
      }
    }
    runners.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    return { canManage: manage, venueName: venue.name, runners,
      tables: rows.filter(row => floors.has(row.floorId)).map(row => tableView(row, floors, catalog, access, manage)) };
  });
}

export async function updateRunnerAssignment(db, identity, publicId, tableId, input, version) {
  if (!Number.isSafeInteger(version) || version < 0 || version === Number.MAX_SAFE_INTEGER)
    throw new RunnerAssignmentError(400, 'Send a valid assignment revision.');
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== 2 ||
    !(input.runnerId === null && input.runnerVersion === null ||
      typeof input.runnerId === 'string' && /^[a-f0-9]{24}$/.test(input.runnerId) &&
      Number.isSafeInteger(input.runnerVersion) && input.runnerVersion >= 0))
    throw new RunnerAssignmentError(400, 'Choose an active runner or clear the assignment.');

  return run(db, async session => {
    const { venue, access } = await grantFor(db, identity, publicId, managers, session);
    const rows = await venueTables(db, venue._id, session);
    const table = rows.find(row => tableRef(row) === tableId && venue.floors?.some(floor => floor.id === row.floorId));
    if (!table) throw new RunnerAssignmentError(404, 'Table unavailable.');
    if ((table.assignmentVersion ?? 0) !== version) throw stale();
    const catalog = await venueRunners(db, venue._id, false, session);
    const selected = input.runnerId === null ? null : catalog.find(row => asId(row._id) === input.runnerId);
    if (input.runnerId !== null && (!selected || revision(selected) !== input.runnerVersion)) throw stale();
    if ((!selected && !table.assignedRunnerId) ||
        (selected && asId(selected._id) === asId(table.assignedRunnerMembershipId) &&
          asId(selected.staffId) === asId(table.assignedRunnerId) && revision(selected) === table.assignedRunnerMembershipVersion)) {
      return { version };
    }

    const memberships = db.collection('memberships');
    const actor = await memberships.updateOne({ venueId: venue._id, staffId: access.staffId, role: access.role, active: true },
      { $inc: { administrationSequence: 1 } }, { session });
    if (!actor.matchedCount) throw new RunnerAssignmentError(403, 'Your assignment access changed.');
    if (selected) {
      const target = await memberships.updateOne({ ...activeRunners(venue._id), _id: selected._id,
        staffId: selected.staffId, version: selected.version ?? { $exists: false } },
      { $inc: { administrationSequence: 1 } }, { session });
      if (!target.matchedCount) throw stale();
    }
    if (!(await lockAssignmentVenue(db, venue._id, table.floorId, session)))
      throw new RunnerAssignmentError(403, 'This venue is no longer available for assignments.');
    const next = version + 1;
    const set = { assignmentVersion: next, assignmentUpdatedAt: new Date() };
    const changes = selected
      ? { $set: { ...set, assignedRunnerId: selected.staffId, assignedRunnerMembershipId: selected._id,
        assignedRunnerMembershipVersion: revision(selected) } }
      : { $set: set, $unset: { assignedRunnerId: '', assignedRunnerMembershipId: '', assignedRunnerMembershipVersion: '' } };
    const saved = await db.collection('diningTables').updateOne({ _id: table._id, venueId: venue._id, active,
      assignmentVersion: table.assignmentVersion ?? { $exists: false } }, changes, { session });
    if (!saved.matchedCount) throw stale();
    await db.collection('auditEvents').insertOne({ venueId: venue._id, actorId: access.staffId, roleAtAction: access.role,
      resourceType: 'table', resourceId: table._id, action: 'runner-assignment-changed', at: set.assignmentUpdatedAt,
      safeChange: { before: table.assignedRunnerId ?? null, after: selected?.staffId ?? null, previousVersion: version, version: next,
        ...tableAuditLocation(venue, table),
        assignmentChange: selected ? (table.assignedRunnerId && asId(table.assignedRunnerId) !== asId(selected.staffId)
          ? 'handed-over' : 'assigned') : 'cleared' },
    }, { session });
    return { version: next };
  });
}

function unchangedRunnerSave({ safeChange }) {
  const { before, after } = safeChange ?? {};
  return [before, after].every(state =>
    state?.role === 'runner' && state.active === true && state.pending === false
  ) && after.unclaimed === false;
}

// Older membership audit events have no revision number. Require one unchanged
// save per missing revision, strictly after the last recorded assignment.
async function repairTable(db, tableId, apply, session) {
  const tables = db.collection('diningTables');
  const table = await tables.findOne({ _id: tableId, active, assignedRunnerId: { $type: 'objectId' } }, { session });
  if (!table) return 'skipped';
  const { venueId, assignedRunnerId: staffId, assignedRunnerMembershipId: memberId,
    assignedRunnerMembershipVersion: previous, assignmentVersion: version, assignmentUpdatedAt: at } = table;
  const members = db.collection('memberships');
  const target = { ...activeRunners(venueId), _id: memberId, staffId };
  const runner = await members.findOne(target, { session });
  if (!runner || revision(runner) === previous) return 'skipped';
  if (!asId(memberId) || !Number.isSafeInteger(previous) || previous < 0 ||
      !Number.isSafeInteger(runner.version) || runner.version <= previous ||
      !Number.isSafeInteger(version) || version < 1 || version >= Number.MAX_SAFE_INTEGER ||
      !(at instanceof Date)) return 'unverified';
  const venue = await db.collection('venues').findOne({ _id: venueId, active, 'floors.id': table.floorId }, { session });
  if (!venue || !await db.collection('staffIdentities').findOne({ _id: staffId }, { session })) return 'unverified';
  const events = db.collection('auditEvents');
  const assignment = await events.findOne({ venueId, resourceType: 'table', resourceId: tableId,
    action: 'runner-assignment-changed', at, 'safeChange.version': version, 'safeChange.after': staffId }, { session });
  if (!assignment) return 'unverified';
  const saves = await events.find({ venueId, resourceType: 'membership', resourceId: memberId,
    action: 'membership-updated', at: { $gte: at } }, { session }).toArray();
  if (saves.length !== runner.version - previous ||
      !saves.every(event => event.at > at && unchangedRunnerSave(event))) return 'unverified';
  if (!apply) return 'eligible';

  const locked = await members.updateOne({ ...target, version: runner.version },
    { $inc: { administrationSequence: 1 } }, { session });
  if (!locked.matchedCount) throw stale();
  if (!(await lockAssignmentVenue(db, venueId, table.floorId, session)))
    throw new RunnerAssignmentError(403, 'This venue is no longer available for assignments.');
  const now = new Date();
  const saved = await tables.updateOne({ _id: tableId, venueId, active, assignmentVersion: version,
    assignedRunnerId: staffId, assignedRunnerMembershipId: memberId, assignedRunnerMembershipVersion: previous },
    { $set: { assignedRunnerMembershipVersion: runner.version, assignmentUpdatedAt: now },
      $inc: { assignmentVersion: 1 } }, { session });
  if (!saved.matchedCount) throw stale();
  await events.insertOne({ venueId, actorId: null, roleAtAction: 'system', resourceType: 'table',
    resourceId: tableId, action: 'runner-assignment-changed', at: now,
    safeChange: { before: staffId, after: staffId, previousVersion: version, version: version + 1,
      ...tableAuditLocation(venue, table), assignmentChange: 'recovered' } }, { session });
  return 'repaired';
}

export async function repairRunnerAssignments(db, apply = false) {
  const totals = { eligible: 0, repaired: 0, unverified: 0, skipped: 0 };
  const tables = db.collection('diningTables').find({ active, assignedRunnerId: { $type: 'objectId' } },
    { projection: { _id: 1 } });
  for await (const table of tables) {
    const outcome = await run(db, session => repairTable(db, table._id, apply, session));
    totals[outcome]++;
  }
  return totals;
}
