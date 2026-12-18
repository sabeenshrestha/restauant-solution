import { createHash, randomUUID } from 'node:crypto';
import { acknowledgementWarningMinutes } from '../state/acknowledgement-warning.mjs';
import { activeVenue, staffVenueAccess } from './staff-access.mjs';

export class VenueSettingsError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const fail = (status, message) => { throw new VenueSettingsError(status, message); };
const compareName = value => value.normalize('NFC').toLowerCase();
const idPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const days = 7;
const dayMinutes = 1440;
const weekMinutes = days * dayMinutes;
export const MAX_VENUE_TABLES = 300;

function record(value, keys, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== keys.length ||
      !keys.every(key => Object.hasOwn(value, key))) fail(400, `Invalid ${label}.`);
}

function list(value, max, label) {
  if (!Array.isArray(value) || value.length < 1 || value.length > max)
    fail(400, `Enter between 1 and ${max} ${label}.`);
  return value;
}

function text(value, max, label) {
  if (typeof value !== 'string' || /\p{Cc}/u.test(value))
    fail(400, `Enter a valid ${label}.`);
  const clean = value.trim().replace(/\s+/gu, ' ').normalize('NFC');
  if (!clean || clean.length > max) fail(400, `Enter a ${label} of up to ${max} characters.`);
  return clean;
}

function identifier(value, label) {
  if (typeof value !== 'string' || !idPattern.test(value)) fail(400, `Invalid ${label}.`);
  return value;
}

function unique(rows, getKey, message) {
  if (new Set(rows.map(getKey)).size !== rows.length) fail(400, message);
}

function minutes(time) {
  const [hours, mins] = time.split(':').map(Number);
  return hours * 60 + mins;
}

function serviceWindows(input) {
  const rows = list(input, 28, 'service windows').map(row => {
    record(row, ['day', 'opensAt', 'closesAt'], 'service window');
    const { day, opensAt, closesAt } = row;
    if (!Number.isInteger(day) || day < 0 || day >= days ||
        typeof opensAt !== 'string' || typeof closesAt !== 'string' ||
        !timePattern.test(opensAt) || !timePattern.test(closesAt) || opensAt === closesAt)
      fail(400, 'Choose a day and distinct opening and closing times for every service window.');
    return { day, opensAt, closesAt };
  });
  const segments = rows.flatMap(({ day, opensAt, closesAt }) => {
    const start = day * dayMinutes + minutes(opensAt);
    const end = day * dayMinutes + minutes(closesAt) + (closesAt < opensAt ? dayMinutes : 0);
    return end > weekMinutes ? [[start, weekMinutes], [0, end - weekMinutes]] : [[start, end]];
  }).sort((a, b) => a[0] - b[0]);
  if (segments.some(([start], i) => i > 0 && start < segments[i - 1][1]))
    fail(400, 'Service windows cannot overlap, including after midnight.');
  return rows.sort((a, b) => a.day - b.day || a.opensAt.localeCompare(b.opensAt));
}

export function validateVenueSettings(input) {
  const keys = ['name', 'timeZone', 'serviceHours', 'floors', 'tables', 'stations', 'feedbackRecipient'];
  const configured = input && Object.hasOwn(input, 'acknowledgementWarningMinutes');
  if (configured) keys.push('acknowledgementWarningMinutes');
  record(input, keys, 'venue settings');
  if (configured && input.acknowledgementWarningMinutes !== 2 && input.acknowledgementWarningMinutes !== 5)
    fail(400, 'Choose 2 or 5 minutes for the kitchen acknowledgement warning.');
  const name = text(input.name, 100, 'venue name');
  let timeZone = text(input.timeZone, 100, 'time zone');
  if (!/^(?:UTC|[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+)$/.test(timeZone))
    fail(400, 'Enter an IANA time zone, such as Australia/Sydney.');
  try {
    timeZone = new Intl.DateTimeFormat('en-AU', { timeZone }).resolvedOptions().timeZone;
  } catch {
    fail(400, 'Enter a valid IANA time zone.');
  }
  const feedbackRecipient = text(input.feedbackRecipient, 254, 'feedback email');
  if (!/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/.test(feedbackRecipient) ||
      feedbackRecipient.split('@')[0].length > 64 ||
      /^(?:\.|.*\.\.|[^@]*\.@)/.test(feedbackRecipient))
    fail(400, 'Enter one valid feedback email address.');

  const floors = list(input.floors, 30, 'floors').map(row => {
    record(row, ['id', 'name'], 'floor');
    return { id: identifier(row.id, 'floor ID'), name: text(row.name, 80, 'floor name') };
  });
  unique(floors, row => row.id, 'Floor IDs must be unique.');
  unique(floors, row => compareName(row.name), 'Floor names must be unique.');
  const floorIds = new Set(floors.map(row => row.id));

  const tables = list(input.tables, MAX_VENUE_TABLES, 'tables').map(row => {
    record(row, ['id', 'floorId', 'label'], 'table');
    const floorId = identifier(row.floorId, 'table floor');
    if (!floorIds.has(floorId)) fail(400, 'Every table must belong to a configured floor.');
    return { id: identifier(row.id, 'table ID'), floorId, label: text(row.label, 80, 'table label') };
  });
  unique(tables, row => row.id, 'Table IDs must be unique.');
  unique(tables, row => JSON.stringify([row.floorId, compareName(row.label)]), 'Table labels must be unique on each floor.');

  const stations = list(input.stations, 40, 'stations').map(row => {
    record(row, ['id', 'name', 'type'], 'station');
    if (row.type !== 'kitchen' && row.type !== 'bar') fail(400, 'Choose Kitchen or Bar for each station.');
    return { id: identifier(row.id, 'station ID'), name: text(row.name, 80, 'station name'), type: row.type };
  });
  unique(stations, row => row.id, 'Station IDs must be unique.');
  unique(stations, row => compareName(row.name), 'Station names must be unique.');
  return { name, timeZone, serviceHours: serviceWindows(input.serviceHours), floors, tables, stations, feedbackRecipient,
    ...(configured && { acknowledgementWarningMinutes: acknowledgementWarningMinutes(input.acknowledgementWarningMinutes) }) };
}

const projection = {
  timeZone: 1, serviceHours: 1, floors: 1, stations: 1, feedbackRecipient: 1, settingsVersion: 1, name: 1,
  acknowledgementWarningMinutes: 1,
};

async function scopedVenue(db, identity, venuePublicId, session, fields = projection) {
  if (!identity || typeof venuePublicId !== 'string') return null;
  const venue = await db.collection('venues').findOne({ publicId: venuePublicId }, { projection: fields, session });
  if (!venue) return null;
  const access = await staffVenueAccess(db, identity, venue._id, session);
  return access ? { venue, access } : null;
}

const tableId = row => row.publicId ?? row._id.toHexString();
const tableFields = { publicId: 1, floorId: 1, label: 1, active: 1 };
const activeTables = (db, venueId, session) => db.collection('diningTables')
  .find({ venueId, active: { $ne: false } }, { projection: tableFields, session })
  .sort({ label: 1, _id: 1 }).toArray();

function snapshot(venue, tables) {
  return {
    name: venue.name || '',
    timeZone: venue.timeZone || 'Australia/Sydney',
    serviceHours: venue.serviceHours ?? [],
    floors: venue.floors ?? [],
    tables: tables.map(row => ({ id: tableId(row), floorId: row.floorId, label: row.label })),
    stations: venue.stations ?? [],
    feedbackRecipient: venue.feedbackRecipient ?? '',
    acknowledgementWarningMinutes: acknowledgementWarningMinutes(venue.acknowledgementWarningMinutes),
    version: venue.settingsVersion ?? 0,
  };
}

const transaction = (db, run) => db.client.withSession(session =>
  session.withTransaction(() => run(session), { readConcern: { level: 'snapshot' } }));

export async function readVenueSettings(db, identity, venuePublicId) {
  return transaction(db, async session => {
    const grant = await scopedVenue(db, identity, venuePublicId, session);
    if (!grant || !['manager', 'super_admin'].includes(grant.access.role))
      fail(403, 'Venue settings access required.');
    return snapshot(grant.venue, await activeTables(db, grant.venue._id, session));
  });
}

// A setup check is about saved configuration, not whether service is open now.
export function venueSetupChecks(venue, tables) {
  let scheduleValid = false;
  try {
    if (typeof venue.timeZone === 'string' && venue.timeZone.trim() &&
        new Intl.DateTimeFormat('en-AU', { timeZone: venue.timeZone }).resolvedOptions().timeZone)
      scheduleValid = serviceWindows(venue.serviceHours).length > 0;
  } catch (error) {
    if (!(error instanceof VenueSettingsError || error instanceof RangeError)) throw error;
  }
  const serviceHours = Array.isArray(venue.serviceHours) ? venue.serviceHours.length : 0;
  const hasLabel = value => typeof value === 'string' && value.trim().length > 0;
  const floors = new Set((Array.isArray(venue.floors) ? venue.floors : [])
    .filter(row => hasLabel(row?.id) && hasLabel(row?.name)).map(row => row.id));
  const floorTables = tables.filter(table => floors.has(table.floorId) && hasLabel(table.label)).length;
  const stations = Array.isArray(venue.stations) ? venue.stations : [];
  const validStations = new Set(stations.filter(row =>
    hasLabel(row?.id) && hasLabel(row?.name) && ['kitchen', 'bar'].includes(row.type)).map(row => row.id)).size;
  return { scheduleValid, serviceHours, floorTables, unlinkedTables: tables.length - floorTables,
    validStations, invalidStations: stations.length - validStations };
}

export async function readVenueSetupChecklist(db, identity, venuePublicId) {
  return transaction(db, async session => {
    // Do not load feedback addresses, credentials or any ordering/payment state.
    const grant = await scopedVenue(db, identity, venuePublicId, session, {
      name: 1, timeZone: 1, serviceHours: 1, floors: 1, stations: 1,
    });
    if (!grant || !['manager', 'super_admin'].includes(grant.access.role)) return null;
    const tables = await activeTables(db, grant.venue._id, session);
    return { venueName: grant.venue.name || 'Venue', role: grant.access.role, ...venueSetupChecks(grant.venue, tables) };
  });
}

/**
 * @returns {Promise<{
 *   name: string,
 *   role: string,
 *   floors: import('../state/venue-settings-types').VenueFloor[],
 *   tables: import('../state/venue-settings-types').VenueTable[],
 *   stations: import('../state/venue-settings-types').VenueStation[],
 * } | null>}
 */
export async function readWorkspaceDestinations(db, identity, venuePublicId, workspace) {
  return transaction(db, async session => {
    const grant = await scopedVenue(db, identity, venuePublicId, session, { name: 1, floors: 1, stations: 1 });
    if (!grant || grant.access.workspace !== workspace) return null;
    const { venue, access } = grant;
    const result = { name: venue.name, role: access.role, floors: [], tables: [], stations: [] };
    if (workspace !== 'kitchen') {
      result.floors = (venue.floors ?? []).map(({ id, name }) => ({ id, name }));
      const rows = await activeTables(db, venue._id, session);
      result.tables = rows.map(row => ({ id: tableId(row), floorId: row.floorId, label: row.label }));
    }
    if (workspace !== 'runner') result.stations = (venue.stations ?? []).map(({ id, name, type }) => ({ id, name, type }));
    return result;
  });
}

function safeSettings({ name, timeZone, serviceHours, floors, tables, stations, version, acknowledgementWarningMinutes: warning }) {
  return { name, timeZone, serviceHours, floors, tables, stations, version,
    acknowledgementWarningMinutes: acknowledgementWarningMinutes(warning) };
}

export async function saveVenueSettings(db, identity, venuePublicId, input, expectedVersion) {
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0)
    fail(400, 'A valid settings version is required.');
  const next = validateVenueSettings(input);
  return transaction(db, async session => {
    const grant = await scopedVenue(db, identity, venuePublicId, session);
    if (!grant || grant.access.role !== 'super_admin') fail(403, 'Super admin access is required to save settings.');
    const { venue, access } = grant;
    const venueId = venue._id;
    // Serialize with membership updates so a concurrent revocation cannot leave an authorised write behind.
    const actor = await db.collection('memberships').updateOne({
      venueId, staffId: access.staffId, active: true, role: 'super_admin',
    }, { $inc: { administrationSequence: 1 } }, { session });
    if (!actor.matchedCount) fail(403, 'Super admin access is required to save settings.');

    const version = venue.settingsVersion ?? 0;
    if (version !== expectedVersion) fail(409, 'Settings changed. Reload the latest version before saving again.');
    const existing = await db.collection('diningTables')
      .find({ venueId }, { projection: tableFields, session }).toArray();
    const before = snapshot(venue, existing.filter(row => row.active !== false));
    const { tables, ...venueFields } = next;
    const nextStationIds = new Set(next.stations.map(station => station.id));
    const removedStations = (venue.stations ?? []).map(station => station.id).filter(id => !nextStationIds.has(id));
    if (removedStations.length && await db.collection('menus').findOne(
      { _id: venueId, venueId, $or: [
        { 'items.stationId': { $in: removedStations } },
        { 'items.dealComponents.stationId': { $in: removedStations } },
      ] },
      { session, projection: { _id: 1 } },
    )) fail(400, 'Move published menu items to another station or clear their routing before removing this station.');

    const now = new Date();
    const written = await db.collection('venues').updateOne({
      _id: venueId, active: activeVenue, settingsVersion: venue.settingsVersion ?? { $exists: false },
    }, { $set: { ...venueFields, settingsVersion: version + 1, updatedAt: now } }, { session });
    if (!written.matchedCount) fail(409, 'Settings changed. Reload the latest version before saving again.');
    if (removedStations.length)
      await db.collection('stationPresence').deleteMany({ venueId, stationId: { $in: removedStations } }, { session });

    const previous = new Map(existing.map(row => [tableId(row), row]));
    const targetIds = new Set(tables.map(row => row.id));
    const changes = [];
    for (const { id, floorId, label } of tables) {
      const found = previous.get(id);
      if (!found) {
        changes.push({ insertOne: { document: {
          venueId, publicId: id, floorId, label, active: true, version: 1, createdAt: now, updatedAt: now,
        } } });
      } else if (found.active === false || found.floorId !== floorId || found.label !== label) {
        changes.push({ updateOne: {
          filter: { _id: found._id, venueId },
          update: { $set: { floorId, label, active: true, updatedAt: now }, $inc: { version: 1 } },
        } });
      }
    }
    for (const row of existing) {
      if (row.active !== false && !targetIds.has(tableId(row))) changes.push({ updateOne: {
        filter: { _id: row._id, venueId },
        update: { $set: { active: false, updatedAt: now, assignmentUpdatedAt: now },
          $inc: { version: 1, assignmentVersion: 1 },
          $unset: { assignedRunnerId: '', assignedRunnerMembershipId: '', assignedRunnerMembershipVersion: '' } },
      } });
    }
    if (changes.length) await db.collection('diningTables').bulkWrite(changes, { session });

    const after = { ...next, acknowledgementWarningMinutes: next.acknowledgementWarningMinutes ?? before.acknowledgementWarningMinutes, version: version + 1 };
    await db.collection('auditEvents').insertOne({
      venueId, actorId: access.staffId, roleAtAction: access.role, resourceType: 'venue', resourceId: venueId,
      action: 'venue-settings-updated', at: now,
      safeChange: {
        before: safeSettings(before), after: safeSettings(after),
        feedbackRecipientChanged: before.feedbackRecipient !== after.feedbackRecipient,
      },
    }, { session });
    return after;
  });
}


// The source venue proves authority. Only the creator gets access to the new venue.
export async function createVenue(db, identity, source, input, key) {
  if (typeof key !== 'string' || !key.trim() || key.length > 256)
    fail(400, 'An idempotency key is required.');
  const settings = validateVenueSettings(input);
  const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  return transaction(db, async session => {
    const grant = await scopedVenue(db, identity, source, session);
    if (grant?.access.role !== 'super_admin') fail(403, 'Super Admin access is required to create a venue.');
    const { staffId, venueId: sourceId } = grant.access;
    const members = db.collection('memberships');
    const actor = await members.updateOne({
      venueId: sourceId, staffId, active: true, role: 'super_admin',
      pending: { $ne: true }, unclaimed: { $ne: true },
    }, { $inc: { administrationSequence: 1 } }, { session });
    if (!actor.matchedCount) fail(403, 'Super Admin access is required to create a venue.');
    const venues = db.collection('venues');
    const sourceLock = await venues.updateOne({ _id: sourceId, active: activeVenue },
      { $inc: { administrationSequence: 1 } }, { session });
    if (!sourceLock.matchedCount) fail(403, 'The current venue is unavailable.');

    const keys = db.collection('operationKeys');
    const scope = [sourceId, staffId, 'createVenue', key];
    const _id = digest(scope);
    const requestDigest = digest(settings);
    const saved = await keys.findOne({ _id }, { session });
    if (saved) {
      if (saved.requestDigest !== requestDigest) fail(409, 'This request already created a different venue.');
      return saved.outcome;
    }

    const { tables, ...fields } = settings;
    const now = new Date();
    const publicId = randomUUID();
    const { insertedId: venueId } = await venues.insertOne({
      ...fields, publicId, active: true, settingsVersion: 1, orderingPaused: true, createdAt: now, updatedAt: now,
    }, { session });
    await members.insertOne({ venueId, staffId, role: 'super_admin', active: true, version: 1 }, { session });
    await db.collection('diningTables').insertMany(tables.map(({ id, floorId, label }) => ({
      venueId, publicId: id, floorId, label, active: true, version: 1, createdAt: now, updatedAt: now,
    })), { session });
    await db.collection('auditEvents').insertOne({
      venueId, actorId: staffId, roleAtAction: 'super_admin', resourceType: 'venue', resourceId: venueId,
      action: 'venue-created', at: now, safeChange: { after: safeSettings({ ...settings, version: 1 }) },
    }, { session });
    const outcome = { id: publicId };
    await keys.insertOne({ _id, scope, requestDigest, resourceId: venueId, outcome }, { session });
    return outcome;
  });
}
