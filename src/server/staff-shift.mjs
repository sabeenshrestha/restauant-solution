import { activeVenue } from './staff-access.mjs';
import { grant, revision, run, ServiceQueueError } from './service-queue.mjs';

const conflict = () => new ServiceQueueError(409, 'Shift status changed. Review the current status before trying again.');

/** @param {any} [input] */
export async function staffShift(db, identity, publicId, input = undefined) {
  if (input !== undefined && (!input || !revision(input.version) || typeof input.clockedIn !== 'boolean' ||
      Object.keys(input).some(key => !['clockedIn', 'version'].includes(key))))
    throw new ServiceQueueError(400, 'Send a shift status and version.');
  return run(db, async session => {
    const { venue, member, access } = await grant(db, identity, publicId, session);
    const memberships = db.collection('memberships');
    const row = await memberships.findOne({ _id: member._id }, { session, projection: { shift: 1 } });
    const current = row.shift ?? { version: 0, clockedIn: false };
    if (input === undefined) return current;
    if (input.version !== current.version || input.clockedIn === current.clockedIn) throw conflict();
    const lock = await db.collection('venues').updateOne({ _id: venue._id, active: activeVenue },
      { $inc: { staffAdministrationSequence: 1 } }, { session });
    if (!lock.matchedCount) throw conflict();
    const at = new Date();
    const shift = { clockedIn: input.clockedIn, version: current.version + 1, at };
    await memberships.updateOne({ _id: member._id }, { $set: { shift } }, { session });
    await db.collection('auditEvents').insertOne({ venueId: venue._id, resourceType: 'membership', resourceId: member._id,
      actorId: access.staffId, roleAtAction: access.role, at, action: shift.clockedIn ? 'shift-in' : 'shift-out' }, { session });
    return shift;
  });
}
