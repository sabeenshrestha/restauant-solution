import { staffVenueAccess } from './staff-access.mjs';

const active = { $ne: false };
const managers = ['manager', 'super_admin'];
const days = /** @type {const} */ (['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const projection = { orderingPaused: 1, orderingPauseVersion: 1, timeZone: 1, serviceHours: 1 };
const run = (db, action) => db.client.withSession(session =>
  session.withTransaction(() => action(session), { readConcern: { level: 'snapshot' } }));

export class OrderingControlError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/** @returns {'open' | 'outside_hours' | 'hours_unavailable'} */
export function serviceAvailability(windows, timeZone, now) {
  if (!Array.isArray(windows) || windows.length === 0 || windows.some(row =>
    !row || !Number.isInteger(row.day) || row.day < 0 || row.day > 6 ||
    typeof row.opensAt !== 'string' || typeof row.closesAt !== 'string' ||
    !timePattern.test(row.opensAt) || !timePattern.test(row.closesAt) || row.opensAt === row.closesAt)) {
    return 'hours_unavailable';
  }
  let parts;
  try {
    parts = new Intl.DateTimeFormat('en-AU', { timeZone, weekday: 'short',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  } catch {
    return 'hours_unavailable';
  }
  const value = type => parts.find(part => part.type === type)?.value;
  const today = days.indexOf(value('weekday'));
  if (today < 0) return 'hours_unavailable';
  const previous = (today + 6) % 7;
  const wallClock = `${value('hour')}:${value('minute')}`;
  return windows.some(({ day, opensAt, closesAt }) => opensAt < closesAt
    ? day === today && wallClock >= opensAt && wallClock < closesAt
    : (day === today && wallClock >= opensAt) || (day === previous && wallClock < closesAt))
    ? 'open' : 'outside_hours';
}

export function orderingAvailability(venue, now = new Date()) {
  const timeZone = venue.timeZone || 'Australia/Sydney';
  const paused = venue.orderingPaused === true;
  const service = serviceAvailability(venue.serviceHours, timeZone, now);
  return { paused, timeZone, service, acceptingNewOrders: !paused && service === 'open',
    version: venue.orderingPauseVersion ?? 0 };
}

// Return the next nominal venue-local calendar window, not a guessed UTC timestamp.
export function guestServiceStatus(venue, now = new Date()) {
  const state = orderingAvailability(venue, now);
  const ordering = state.paused ? 'paused' : state.service;
  if (ordering !== 'outside_hours') return { ordering };
  const parts = new Intl.DateTimeFormat('en-AU', { timeZone: state.timeZone, weekday: 'short',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const part = type => parts.find(entry => entry.type === type)?.value;
  const today = days.indexOf(part('weekday'));
  const minutes = value => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
  const wallClock = minutes(`${part('hour')}:${part('minute')}`);
  let next, shortest = Number.POSITIVE_INFINITY;
  for (const window of venue.serviceHours) {
    let distance = ((window.day - today + 7) % 7) * 1440 + minutes(window.opensAt) - wallClock;
    if (distance <= 0) distance += 10080;
    if (distance < shortest) { shortest = distance; next = window; }
  }
  return { ordering, ...(next ? { nextService: { day: days[next.day], opensAt: next.opensAt,
    closesAt: next.closesAt, timeZone: state.timeZone } } : {}) };
}

function stale() {
  return new OrderingControlError(409, 'Ordering has changed. Review the latest status before trying again.');
}

async function venueGrant(db, identity, publicId, session) {
  const venue = await db.collection('venues').findOne({ publicId, active }, { session, projection });
  const access = venue && await staffVenueAccess(db, identity, venue._id, session);
  if (!access || !managers.includes(access.role)) {
    throw new OrderingControlError(403, 'Only authorised venue managers and Super Admins can manage ordering.');
  }
  return { venue, access };
}

export async function readOrderingControl(db, identity, publicId) {
  return run(db, async session => {
    const { venue } = await venueGrant(db, identity, publicId, session);
    return orderingAvailability(venue);
  });
}

export async function updateOrderingControl(db, identity, publicId, input, expectedVersion) {
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0 || expectedVersion === Number.MAX_SAFE_INTEGER) {
    throw new OrderingControlError(400, 'Send a valid ordering version.');
  }
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).length !== 1 || !Object.hasOwn(input, 'paused') || typeof input.paused !== 'boolean') {
    throw new OrderingControlError(400, 'Send paused as true or false.');
  }
  return run(db, async session => {
    const { venue, access } = await venueGrant(db, identity, publicId, session);
    const previous = venue.orderingPaused === true;
    const version = venue.orderingPauseVersion ?? 0;
    if (version !== expectedVersion) throw stale();
    if (previous === input.paused) return orderingAvailability(venue);

    const member = await db.collection('memberships').updateOne({
      venueId: venue._id, staffId: access.staffId, role: access.role, active: true,
    }, { $inc: { administrationSequence: 1 } }, { session });
    if (!member.matchedCount) throw new OrderingControlError(403, 'Your venue access changed.');

    const now = new Date();
    const next = version + 1;
    const result = await db.collection('venues').updateOne({
      _id: venue._id, active, orderingPauseVersion: venue.orderingPauseVersion ?? { $exists: false },
    }, { $set: { orderingPaused: input.paused, orderingPauseVersion: next, orderingPauseChangedAt: now } }, { session });
    if (!result.matchedCount) throw stale();
    await db.collection('auditEvents').insertOne({ venueId: venue._id, actorId: access.staffId, roleAtAction: access.role,
      resourceType: 'venue', resourceId: venue._id, action: input.paused ? 'ordering-paused' : 'ordering-resumed', at: now,
      safeChange: { before: previous, after: input.paused, previousVersion: version, version: next } }, { session });
    return orderingAvailability({ ...venue, orderingPaused: input.paused, orderingPauseVersion: next }, now);
  });
}
