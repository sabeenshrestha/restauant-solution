import { syncModes, syncReasons } from '../state/sync-conflict-reasons.mjs';
import { closeReasons, refundStates } from '../state/refund-decision-rules.mjs';
import { createHash } from 'node:crypto';
import { cancellationReasons } from '../state/cancellation-reasons.mjs';
import { ObjectId } from 'mongodb';
import { staffVenueAccess } from './staff-access.mjs';
import { acknowledgementWarningMinutes } from '../state/acknowledgement-warning.mjs';
import { MAX_VENUE_TABLES } from './venue-settings.mjs';

const accessRoles = ['manager', 'super_admin'];
const labels = { manager: 'Manager', super_admin: 'Super Admin', cook: 'Cook', runner: 'Runner' };
const actions = new Map([
  ['shift-in', { category: 'staff', resource: 'membership', title: 'Shift Clock-In Logged' }],
  ['shift-out', { category: 'staff', resource: 'membership', title: 'Shift Clock-Out Logged' }],
  ['shift-ended', { category: 'staff', resource: 'membership', title: 'Shift ended on deactivation' }],
  ['directory-renamed', { category: 'staff', resource: 'membership', title: 'Venue directory name updated' }],
  ['venue-created', { category: 'settings', resource: 'venue', title: 'Venue created' }],
  ['venue-settings-updated', { category: 'settings', resource: 'venue', title: 'Venue settings updated' }],
  ['ordering-paused', { category: 'ordering', resource: 'venue', title: 'Ordering paused' }],
  ['ordering-resumed', { category: 'ordering', resource: 'venue', title: 'Ordering resumed' }],
  ['staff-invited', { category: 'staff', resource: 'membership', title: 'Staff invitation created' }],
  ['membership-updated', { category: 'staff', resource: 'membership', title: 'Staff access updated' }],
  ['replacement-confirmed', { category: 'staff', resource: 'membership', title: 'Replacement invitation confirmed' }],
  ['invitation-closed-on-reactivation', { category: 'staff', resource: 'membership', title: 'Invitation closed on reactivation' }],
  ['duplicate-invitation-closed', { category: 'staff', resource: 'membership', title: 'Duplicate invitation closed' }],
  ['invitation-accepted', { category: 'staff', resource: 'membership', title: 'Invitation accepted' }],
  ['menu-availability-changed', { category: 'menu', resource: 'menu', title: 'Menu availability changed' }],
  ['menu-published', { category: 'menu', resource: 'menu', title: 'Menu published' }],
  ['refund-decision-updated', { category: 'refunds', resource: 'order', title: 'Refund decision updated' }],
  ['unserved-quantity-cancelled', { category: 'cancellations', resource: 'order', title: 'Unserved quantity cancelled' }],
  ['offline-conflict-resolved', { category: 'orders', resource: 'ticket', title: 'Offline conflict resolved' }],
  ['order-transferred', { category: 'orders', resource: 'order', title: 'Order transferred' }],
  ['runner-assignment-changed', { category: 'assignments', resource: 'table', title: 'Runner assignment changed' }],
  ['feedback-qr-issued', { category: 'qr', resource: 'venue', title: 'Feedback QR issued or replaced' }],
  ['table-ordering-qr-issued', { category: 'qr', resource: 'table', title: 'Table ordering QR issued or replaced' }],
]);
export function directoryAuditTitles() {
  return new Map(Array.from(actions, ([key, spec]) => [key, spec.title]));
}

const categories = new Set([...actions.values()].map(spec => spec.category));
const pageSize = 20;
const ref = value => value?._bsontype === 'ObjectId' ? value.toHexString() : '';
const snapshotFields = ['name', 'timeZone', 'acknowledgementWarningMinutes', 'serviceHours.day', 'serviceHours.opensAt', 'serviceHours.closesAt',
  'floors.id', 'floors.name', 'tables.id', 'tables.label', 'tables.floorId', 'stations.id', 'stations.name',
  'stations.type', 'role', 'active', 'pending'];
const eventProjection = { action: 1, at: 1, actorId: 1, roleAtAction: 1, resourceType: 1, resourceId: 1,
  'safeChange.assignmentChange': 1, 'safeChange.tableLabel': 1,
  'safeChange.tableFloorName': 1, 'safeChange.tableFloorNumber': 1,
  'safeChange.orderReference': 1, 'safeChange.cancelledQuantity': 1, 'safeChange.cancellationReason': 1,
  'safeChange.refundDecisionState': 1, 'safeChange.refundDecisionCents': 1,
  'safeChange.refundCloseReason': 1, 'safeChange.conflictResolution': 1, 'safeChange.conflictReason': 1, 'safeChange.correctedQuantity': 1, 'safeChange.refundSimulation': 1,
  ...Object.fromEntries(['fromTable', 'toTable'].flatMap(side =>
    ['id', 'tableLabel', 'tableFloorName', 'tableFloorNumber'].map(field => [`safeChange.${side}.${field}`, 1]))),
  'safeChange.feedbackRecipientChanged': 1, 'safeChange.previousVersion': 1, 'safeChange.version': 1, 'safeChange.role': 1,
  'safeChange.availabilityItem': 1, 'safeChange.availabilityOption': 1,
  'safeChange.beforeSoldOut': 1, 'safeChange.afterSoldOut': 1,
  'safeChange.previousRevision': 1, 'safeChange.revision': 1, 'safeChange.priceChanges.itemName': 1,
  'safeChange.priceChanges.beforeCents': 1, 'safeChange.priceChanges.afterCents': 1,
  ...Object.fromEntries(['before', 'after'].flatMap(side =>
    snapshotFields.map(field => [`safeChange.${side}.${field}`, 1]))),
};
const validInt = value => Number.isSafeInteger(value) && value >= 0;
const scheduleClock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const run = (db, work) => db.client.withSession(session =>
  session.withTransaction(() => work(session), { readConcern: { level: 'snapshot' } }));

export class VenueAuditError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function visibleName(value) {
  if (typeof value !== 'string') return '';
  const name = value.trim().replace(/\s+/gu, ' ');
  if (!/^[\p{L}\p{N}\p{M} .,'’&()-]{1,100}$/u.test(name) ||
      /[A-Za-z0-9_-]{32,}/.test(name) || /(?:\d[\s()-]*){7}/.test(name)) return '';
  return name;
}

function recordedVenueName(value) {
  if (typeof value !== 'string' || /\p{Cc}/u.test(value)) return '';
  const name = value.trim().replace(/\s+/gu, ' ').normalize('NFC');
  return name.length <= 100 ? name : '';
}

function venueNameChange(details, previous, latest) {
  // Determine whether the saved name changed before hiding unsafe display text.
  const before = recordedVenueName(previous), after = recordedVenueName(latest);
  if (before === after) return;
  const visibleBefore = visibleName(before), visibleAfter = visibleName(after);
  details.push({
    label: 'Venue name',
    before: visibleBefore || (before ? 'Name hidden' : 'Not recorded'),
    after: visibleAfter || (after ? (before && !visibleBefore ? 'Changed (name hidden)' : 'Name hidden') : 'Not recorded'),
  });
}

function timeZone(value) {
  if (typeof value !== 'string' || !/^(?:UTC|[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+)$/.test(value)) return '';
  try { return new Intl.DateTimeFormat('en-AU', { timeZone: value }).resolvedOptions().timeZone; }
  catch { return ''; }
}

const role = value => typeof value === 'string' && Object.hasOwn(labels, value) ? labels[value] : '';
const bool = (value, yes, no) => typeof value === 'boolean' ? (value ? yes : no) : '';
const change = (collection, label, before, after) => {
  if (before !== after && (before !== '' || after !== '')) collection.push({ label, before: before || 'Not recorded', after: after || 'Not recorded' });
};
const integer = value => validInt(value) ? String(value) : '';
const aud = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });
const validPrice = value => value === null || (validInt(value) && value <= 10000000);

function menuChanges(details, safe) {
  change(details, 'Menu revision', integer(safe?.previousRevision), integer(safe?.revision));
  if (!Array.isArray(safe?.priceChanges)) return;
  // A publish can replace all 150 old items with 150 new ones.
  for (const [index, row] of safe.priceChanges.slice(0, 300).entries()) {
    const before = row?.beforeCents, after = row?.afterCents;
    if (!validPrice(before) || !validPrice(after) || before === after) continue;
    details.push({
      label: visibleName(row?.itemName) || `Menu item ${index + 1}`,
      before: before === null ? 'Not on menu' : aud.format(before / 100),
      after: after === null ? 'Removed from menu' : aud.format(after / 100),
    });
  }
}

function hours(value) {
  if (!Array.isArray(value) || value.length > 28) return '';
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const parts = value.flatMap(row => {
    if (!Number.isInteger(row?.day) || row.day < 0 || row.day > 6 ||
      typeof row.opensAt !== 'string' || !scheduleClock.test(row.opensAt) ||
      typeof row.closesAt !== 'string' || !scheduleClock.test(row.closesAt)) return [];
    return [`${days[row.day]} ${row.opensAt}–${row.closesAt}`];
  });
  return parts.join('; ') || 'None';
}

function layout(value, label, limit) {
  if (!Array.isArray(value)) return null;
  return value.slice(0, limit).flatMap(row => {
    const id = row?.id;
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(id)) return [];
    // Layout summaries return counts only. Compare stored labels before any
    // display redaction so punctuation and emoji cannot hide a real edit.
    const name = row?.[label];
    const comparableName = typeof name === 'string' && name.length <= 80 && !/\p{Cc}/u.test(name) ? name : '';
    const scope = row?.floorId ?? row?.type;
    return [[id, comparableName, typeof scope === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(scope) ? scope : '']];
  }).sort((a, b) => a[0].localeCompare(b[0]));
}
function layoutChange(out, label, before, after, nameKey, limit = 150) {
  const b = layout(before, nameKey, limit), a = layout(after, nameKey, limit);
  if (JSON.stringify(b) === JSON.stringify(a)) return;
  const previous = b ? new Map(b.map(([id, name, scope]) => [id, JSON.stringify([name, scope])])) : null;
  const latest = a ? new Map(a.map(([id, name, scope]) => [id, JSON.stringify([name, scope])])) : null;
  const details = [];
  if (previous && latest) {
    const added = [...latest.keys()].filter(id => !previous.has(id)).length;
    const removed = [...previous.keys()].filter(id => !latest.has(id)).length;
    const edited = [...latest].filter(([id, item]) => previous.has(id) && previous.get(id) !== item).length;
    if (added) details.push(`${added} added`);
    if (removed) details.push(`${removed} removed`);
    if (edited) details.push(`${edited} edited`);
  }
  out.push({ label, before: b ? `${b.length} configured` : 'Not recorded',
    after: a ? `${a.length} configured${details.length ? ` (${details.join(', ')})` : ''}` : 'Not recorded' });
}

function visibleTableLabel(value) {
  if (typeof value !== 'string' || value.length > 80 || /\p{Cc}/u.test(value)) return '';
  const name = value.trim().replace(/\s+/gu, ' ');
  // Slashes and colons are allowed only as word separators, not in URLs.
  const text = name.replaceAll(' / ', ' ').replaceAll(': ', ' ');
  if (!/^[\p{L}\p{N}\p{M}\p{Extended_Pictographic}\p{Emoji_Modifier} .,'’&()#?!+–—-]+$/u.test(text) ||
      /(?:https?\s*:|\bwww\.)/i.test(name) || /[A-Za-z0-9_-]{32,}/.test(name) ||
      /(?:\d[\s().+-]*){7}/.test(name)) return '';
  return name;
}

function tableDisplayRef(venueId, tableId) {
  const venue = ref(venueId), table = ref(tableId);
  // The reference is for display only, never looked up or used for access.
  return venue && table ? createHash('sha256').update(`audit-table:${venue}:${table}`).digest('hex').slice(0, 16) : '';
}

function tableLocationChanges(details, safe, tableReference) {
  const table = visibleTableLabel(safe?.tableLabel);
  if (table) details.push({ label: 'Table', after: table });
  else if (tableReference) details.push({ label: 'Table reference', after: tableReference });
  const floor = visibleName(safe?.tableFloorName);
  const number = safe?.tableFloorNumber;
  if (floor) details.push({ label: 'Floor', after: floor });
  else if (Number.isSafeInteger(number) && number >= 1 && number <= 30)
    details.push({ label: 'Floor', after: `Floor ${number} (name hidden)` });
}

function transferLocation(location, venueId) {
  const floor = visibleName(location?.tableFloorName);
  const table = visibleTableLabel(location?.tableLabel);
  const reference = tableDisplayRef(venueId, location?.id);
  return [floor || (validInt(location?.tableFloorNumber) ? `Floor ${location.tableFloorNumber}` : ''),
    table, reference && `Table ref ${reference}`].filter(Boolean).join(' · ') || 'Location unavailable';
}

export function auditChanges(action, safe, tableReference = '', venueId = undefined) {
  const details = [];
  const before = safe?.before, after = safe?.after;
  if (action === 'venue-settings-updated' || action === 'venue-created') {
    venueNameChange(details, before?.name, after?.name);
    change(details, 'Time zone', timeZone(before?.timeZone), timeZone(after?.timeZone));
    if (after?.acknowledgementWarningMinutes === 2 || after?.acknowledgementWarningMinutes === 5)
      change(details, 'Kitchen acknowledgement warning',
        before ? `${acknowledgementWarningMinutes(before.acknowledgementWarningMinutes)} minutes` : '',
        `${after.acknowledgementWarningMinutes} minutes`);
    change(details, 'Service hours', hours(before?.serviceHours), hours(after?.serviceHours));
    layoutChange(details, 'Floors', before?.floors, after?.floors, 'name');
    layoutChange(details, 'Tables', before?.tables, after?.tables, 'label', MAX_VENUE_TABLES);
    layoutChange(details, 'Stations', before?.stations, after?.stations, 'name');
    if (safe?.feedbackRecipientChanged === true)
      details.push({ label: 'Feedback recipient', after: 'Changed (address hidden)' });
  } else if (action === 'ordering-paused' || action === 'ordering-resumed') {
    // These actions are emitted only for state changes, so no raw snapshot is needed.
    const paused = action === 'ordering-paused';
    change(details, 'Manual ordering pause', paused ? 'Not paused' : 'Paused', paused ? 'Paused' : 'Not paused');
    change(details, 'Ordering version', integer(safe?.previousVersion), integer(safe?.version));
  } else if (action === 'refund-decision-updated') {
    const reference = safe?.orderReference;
    if (typeof reference === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(reference))
      details.push({ label: 'Order reference', after: reference });
    if (typeof safe?.refundDecisionState === 'string' && Object.hasOwn(refundStates, safe.refundDecisionState))
      details.push({ label: 'Decision status', after: refundStates[safe.refundDecisionState] });
    if (validInt(safe?.refundDecisionCents) && safe?.refundSimulation === true)
      details.push({ label: 'Simulated amount', after: aud.format(safe.refundDecisionCents / 100) });
    if (typeof safe?.refundCloseReason === 'string' && Object.hasOwn(closeReasons, safe.refundCloseReason))
      details.push({ label: 'Closure reason', after: closeReasons[safe.refundCloseReason] });
  } else if (action === 'unserved-quantity-cancelled') {
    const reference = safe?.orderReference;
    if (typeof reference === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(reference))
      details.push({ label: 'Order reference', after: reference });
    if (validInt(safe?.cancelledQuantity) && safe.cancelledQuantity > 0)
      details.push({ label: 'Unserved quantity cancelled', after: String(safe.cancelledQuantity) });
    if (typeof safe?.cancellationReason === 'string' && Object.hasOwn(cancellationReasons, safe.cancellationReason))
      details.push({ label: 'Reason', after: cancellationReasons[safe.cancellationReason] });
  } else if (action === 'offline-conflict-resolved') {
    const reference = safe?.orderReference;
    if (typeof reference === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(reference))
      details.push({ label: 'Order reference', after: reference });
    if (Object.hasOwn(syncModes, safe?.conflictResolution))
      details.push({ label: 'Resolution', after: syncModes[safe.conflictResolution] });
    if (Object.hasOwn(syncReasons, safe?.conflictReason))
      details.push({ label: 'Resolution reason', after: syncReasons[safe.conflictReason] });
    if (validInt(safe?.correctedQuantity) && safe.correctedQuantity > 0)
      details.push({ label: 'Confirmed served quantity', after: String(safe.correctedQuantity) });
  } else if (action === 'order-transferred') {
    const reference = safe?.orderReference;
    if (typeof reference === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(reference))
      details.push({ label: 'Order reference', after: reference });
    details.push({ label: 'Table destination', before: transferLocation(safe?.fromTable, venueId),
      after: transferLocation(safe?.toTable, venueId) });
  } else if (action === 'runner-assignment-changed') {
    tableLocationChanges(details, safe, tableReference);
    const assignmentChanges = new Map([['assigned', 'Assigned'], ['handed-over', 'Handed over'], ['cleared', 'Cleared'], ['recovered', 'Recovered after unchanged save']]);
    const update = assignmentChanges.get(safe?.assignmentChange);
    if (update) details.push({ label: 'Assignment', after: update });
    change(details, 'Assignment version', integer(safe?.previousVersion), integer(safe?.version));
  } else if (action === 'menu-availability-changed') {
    const item = visibleTableLabel(safe?.availabilityItem);
    const option = visibleTableLabel(safe?.availabilityOption);
    if (item) details.push({ label: 'Dish', after: item });
    if (option) details.push({ label: 'Option', after: option });
    change(details, 'Availability', bool(safe?.beforeSoldOut, 'Sold out', 'Available'),
      bool(safe?.afterSoldOut, 'Sold out', 'Available'));
    change(details, 'Menu revision', integer(safe?.previousRevision), integer(safe?.revision));
  } else if (action === 'menu-published') {
    menuChanges(details, safe);
  } else if (action === 'feedback-qr-issued' || action === 'table-ordering-qr-issued') {
    if (action === 'table-ordering-qr-issued') tableLocationChanges(details, safe, tableReference);
    change(details, 'QR version', integer(safe?.previousVersion), integer(safe?.version));
  } else if (action === 'membership-updated') {
    change(details, 'Role', role(before?.role), role(after?.role));
    change(details, 'Access', bool(before?.active, 'Active', 'Inactive'), bool(after?.active, 'Active', 'Inactive'));
    change(details, 'Invitation', bool(before?.pending, 'Pending', 'Not pending'), bool(after?.pending, 'Pending', 'Not pending'));
  } else if (actions.get(action)?.category === 'staff' && role(safe?.role)) {
    details.push({ label: 'Role', after: role(safe.role) });
  }
  return details;
}

function actionTitle(action, safe) {
  if (action === 'table-ordering-qr-issued' && validInt(safe?.previousVersion)) {
    return safe.previousVersion === 0 ? 'Table ordering QR issued' : 'Table ordering QR replaced';
  }
  return actions.get(action).title;
}

function cursorFilter(cursor) {
  if (cursor === undefined || cursor === null || cursor === '') return {};
  if (typeof cursor !== 'string' || !/^[A-Za-z0-9_-]{20,180}$/.test(cursor))
    throw new VenueAuditError(400, 'Invalid audit page. Return to the latest events.');
  try {
    const data = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (!Array.isArray(data) || data.length !== 2 || typeof data[0] !== 'string' ||
      typeof data[1] !== 'string' || !/^[a-f0-9]{24}$/.test(data[1])) throw new Error();
    const at = new Date(data[0]);
    if (at.toISOString() !== data[0]) throw new Error();
    return { $or: [{ at: { $lt: at } }, { at, _id: { $lt: new ObjectId(data[1]) } }] };
  } catch {
    throw new VenueAuditError(400, 'Invalid audit page. Return to the latest events.');
  }
}

async function auditVenue(db, identity, publicId, session) {
  const venue = await db.collection('venues').findOne({ publicId, active: { $ne: false } },
    { session, projection: { name: 1, timeZone: 1 } });
  const grant = venue && await staffVenueAccess(db, identity, venue._id, session);
  if (!grant || !accessRoles.includes(grant.role)) throw new VenueAuditError(403, 'You do not have access to this audit history.');
  return venue;
}

export async function assertVenueAuditAccess(db, identity, publicId) {
  return run(db, async session => visibleName((await auditVenue(db, identity, publicId, session)).name));
}

function staffLabel(member, identities) {
  if (!member) return 'Staff identity unavailable';
  const label = identities.get(ref(member.staffId));
  const reference = ref(member._id);
  return `${label ? `${label} · ` : ''}Staff ref ${reference}`;
}

function auditDate(value) {
  if (value == null || value === '') return '';
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value))
    throw new VenueAuditError(400, 'Enter a valid audit date.');
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== value)
    throw new VenueAuditError(400, 'Enter a valid audit date.');
  return value;
}

function normalizedSearch(value) {
  return value.normalize('NFC').toLocaleLowerCase('en-AU').trim();
}

/** @param {{ category?: string, cursor?: string | null, search?: string, from?: string, to?: string }} [options] */
export async function readVenueAudit(db, identity, publicId, options = {}) {
  const { category = '', cursor, search = '' } = options;
  if (typeof search !== 'string' || search.length > 100 || /\p{Cc}/u.test(search))
    throw new VenueAuditError(400, 'Enter up to 100 characters to search audit history.');
  const term = normalizedSearch(search);
  const from = auditDate(options.from), to = auditDate(options.to);
  if (from && to && from > to) throw new VenueAuditError(400, 'The start date must be on or before the end date.');
  const filtered = Boolean(term || from || to);
  // Bound work per request, not the searchable history. Continuation preserves the last scanned row.
  const scanLimit = filtered ? 200 : pageSize;
  if (category !== '' && !categories.has(category)) throw new VenueAuditError(400, 'Unknown audit category.');
  const page = cursorFilter(cursor);
  return run(db, async session => {
    const venue = await auditVenue(db, identity, publicId, session);
    const match = [...actions].flatMap(([action, spec]) => (!category || category === spec.category)
      ? [{ action, resourceType: spec.resource }] : []);
    const zone = timeZone(venue.timeZone) || 'Australia/Sydney';
    const calendar = new Intl.DateTimeFormat('en-CA', { timeZone: zone,
      year: 'numeric', month: '2-digit', day: '2-digit' });
    const day = value => {
      const parts = Object.fromEntries(calendar.formatToParts(value).map(part => [part.type, part.value]));
      return `${parts.year}-${parts.month}-${parts.day}`;
    };
    const dayMs = 86_400_000;
    // Coarse indexed bounds include every possible venue-local time. Below, verify exact local dates.
    const bounds = { $type: 'date',
      ...(from && { $gte: new Date(Date.parse(from) - dayMs) }),
      ...(to && { $lt: new Date(Date.parse(to) + 2 * dayMs) }) };
    const results = await db.collection('auditEvents').find(
      { venueId: venue._id, at: bounds, _id: { $type: 'objectId' },
        $and: [{ $or: match }, page] },
      { session, projection: eventProjection },
    ).sort({ at: -1, _id: -1 }).limit(scanLimit + 1).toArray();
    const rows = results.slice(0, scanLimit);
    const staffIds = rows.map(row => row.actorId).filter(x => ref(x));
    const membershipIds = rows.filter(row => row.resourceType === 'membership').map(row => row.resourceId).filter(x => ref(x));
    const members = await db.collection('memberships').find({ venueId: venue._id,
      $or: [{ staffId: { $in: staffIds } }, { _id: { $in: membershipIds } }] },
    { session, projection: { staffId: 1 } }).toArray();
    const roster = await db.collection('staffIdentities').find({ _id: { $in: members.map(row => row.staffId).filter(x => ref(x)) } },
      { session, projection: { displayName: 1 } }).toArray();
    const identities = new Map(roster.map(row => [ref(row._id), visibleName(row.displayName)]));
    const actors = new Map(members.map(row => [ref(row.staffId), row]));
    const targets = new Map(members.map(row => [ref(row._id), row]));
    const events = [];
    let scanned = 0;
    for (const row of rows) {
      scanned += 1;
      if (from || to) {
        const date = day(row.at);
        if ((from && date < from) || (to && date > to)) continue;
      }
      const entry = {
        id: ref(row._id), at: row.at.toISOString(), action: actionTitle(row.action, row.safeChange),
        actor: row.roleAtAction === 'system'
          ? row.action === 'unserved-quantity-cancelled' ? 'Checkout availability check' : 'Assignment repair'
          : staffLabel(actors.get(ref(row.actorId)), identities),
        role: row.roleAtAction === 'system' ? 'System' : role(row.roleAtAction) || 'Role unavailable',
        ...(row.resourceType === 'membership' && { target: staffLabel(targets.get(ref(row.resourceId)), identities) }),
        changes: auditChanges(row.action, row.safeChange,
          row.resourceType === 'table' ? tableDisplayRef(venue._id, row.resourceId) : '', venue._id),
      };
      if (term && ![entry.action, entry.actor, entry.role, entry.target ?? '',
        ...entry.changes.flatMap(change => [change.label, change.before ?? '', change.after])]
        .some(value => normalizedSearch(value).includes(term))) continue;
      events.push(entry);
      if (events.length === pageSize) break;
    }
    const last = rows[scanned - 1];
    return { timeZone: zone, events,
      nextCursor: last && scanned < results.length
        ? Buffer.from(JSON.stringify([last.at.toISOString(), ref(last._id)])).toString('base64url') : null };
  });
}
