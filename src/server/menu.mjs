import { createHash } from 'node:crypto';
import { displayMenuItems, hasMenuChoices, visibleMenu } from '../state/menu-availability.mjs';
import { guestServiceStatus } from './ordering-control.mjs';
import { staffVenueAccess } from './staff-access.mjs';
import { isTableQrToken, resolveTableQrInSnapshot, runSnapshot } from './table-qr.mjs';

export { visibleMenu };

export class MenuError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const publishers = ['manager', 'super_admin'];
const assistingRoles = [...publishers, 'runner'];
const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const fail = message => { throw new MenuError(400, message); };
const conflict = () => new MenuError(409, 'Another staff member published a newer menu. Reload before publishing again.');
const object = (value, label) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${label} is invalid.`);
  return value;
};
const list = (value, min, max, label) => {
  if (!Array.isArray(value) || value.length < min || value.length > max) {
    fail(`${label} must contain ${min} to ${max} entries.`);
  }
  return value;
};
const str = (value, max, label, optional = false) => {
  if (optional && value === undefined) return '';
  if (typeof value !== 'string' || value.trim().length > max || (!optional && !value.trim().length)) {
    fail(`${label} must be ${optional ? 'at most ' : '1 to '}${max} characters.`);
  }
  return value.trim();
};
function identifier(value, seen, label) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(value) || seen.has(value)) {
    fail(`${label} identifiers must be valid and unique.`);
  }
  seen.add(value);
  return value;
}
function photo(value) {
  const url = str(value, 1024, 'Photo URL', true);
  if (!url) return '';
  let parsed;
  try { parsed = new URL(url); } catch { fail('Photo URLs must be public HTTPS image links.'); }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    fail('Photo URLs must be public HTTPS image links without embedded credentials.');
  }
  return parsed.href;
}
function windows(value) {
  return list(value ?? [], 0, 14, 'Availability windows').map(entry => {
    const { days: weekdays, start, end } = object(entry, 'Availability window');
    const selection = list(weekdays, 1, 7, 'Availability days');
    if (selection.some(day => !days.includes(day)) || new Set(selection).size !== selection.length ||
        typeof start !== 'string' || typeof end !== 'string' || !clock.test(start) || !clock.test(end) || start === end) {
      fail('Select unique days and different start and end times (HH:MM).');
    }
    return { days: selection, start, end };
  });
}

function labels(value, max, label) {
  return list(value ?? [], 0, max, `${label}s`).map(entry => {
    const text = str(entry, 60, label);
    if (text.includes(',')) fail(`${label} cannot contain a comma.`);
    return text;
  });
}

function checkSoldOut(value) {
  if (value !== undefined && typeof value !== 'boolean') fail('Sold-out status must be true or false.');
  return value === true;
}

function choiceGroups(value) {
  const groups = new Set(), optionIds = new Set(), kinds = new Set();
  return list(value === undefined ? [] : value, 0, 2, 'Choice groups').map(entry => {
    const row = object(entry, 'Choice group');
    if (!['required', 'extras'].includes(row.kind) || kinds.has(row.kind))
      fail('Use at most one required choice group and one optional extras group per item.');
    kinds.add(row.kind);
    const names = new Set();
    const options = list(row.options, 1, 6, 'Options').map(entry => {
      const option = object(entry, 'Option');
      const name = str(option.name, 60, 'Option name');
      const display = name.toLowerCase().replace(/\s+/g, ' ');
      if (names.has(display)) fail('Option names must be unique within a choice group.');
      names.add(display);
      if (!Number.isSafeInteger(option.priceCents) || option.priceCents < 0 || option.priceCents > 10000000)
        fail('Option surcharges must be whole AUD cents between 0 and 10000000.');
      return { id: identifier(option.id, optionIds, 'Option'), name, priceCents: option.priceCents,
        ...(checkSoldOut(option.soldOut) ? { soldOut: true } : {}) };
    });
    return { id: identifier(row.id, groups, 'Choice group'), name: str(row.name, 60, 'Choice group name'), kind: row.kind, options };
  });
}

function dealComponents(value, priceCents) {
  const ids = new Set(), dishes = new Set();
  const components = list(value, 2, 8, 'Deal components').map(entry => {
    const row = object(entry, 'Deal component');
    if (!Number.isInteger(row.quantity) || row.quantity < 1 || row.quantity > 20 ||
        !Number.isSafeInteger(row.shareCents) || row.shareCents < 0 || row.shareCents > 10000000) {
      fail('Deal components need a quantity from 1 to 20 and a nonnegative whole-cent unit share.');
    }
    return { id: identifier(row.id, ids, 'Deal component'), itemId: identifier(row.itemId, dishes, 'Component item'),
      stationId: identifier(row.stationId, new Set(), 'Component station'), quantity: row.quantity, shareCents: row.shareCents };
  });
  if (components.reduce((sum, row) => sum + row.quantity * row.shareCents, 0) !== priceCents) {
    fail('Deal component shares multiplied by quantity must match the deal price in cents.');
  }
  return components;
}

export function validateMenu(input) {
  const body = object(input, 'Menu');
  const categoryIds = new Set(), itemIds = new Set();
  const categories = list(body.categories, 1, 24, 'Categories').map(entry => {
    const row = object(entry, 'Category');
    return { id: identifier(row.id, categoryIds, 'Category'), name: str(row.name, 80, 'Category name'),
      windows: windows(row.windows) };
  });
  const items = list(body.items, 1, 150, 'Menu items').map(entry => {
    const row = object(entry, 'Menu item');
    if (!categoryIds.has(row.categoryId)) fail('Each item must belong to a menu category.');
    if (!Number.isSafeInteger(row.priceCents) || row.priceCents < 0 || row.priceCents > 10000000) {
      fail('Prices must be whole AUD cents between 0 and 10000000.');
    }
    const choices = choiceGroups(row.choices);
    const stationId = row.stationId === undefined ? undefined : identifier(row.stationId, new Set(), 'Station');
    const components = row.dealComponents === undefined ? undefined : dealComponents(row.dealComponents, row.priceCents);
    if (components && (stationId || choices.length)) fail('Fixed deals use component stations and do not support choices yet.');
    return { id: identifier(row.id, itemIds, 'Item'), categoryId: row.categoryId,
      name: str(row.name, 100, 'Item name'), description: str(row.description, 500, 'Description', true),
      photoUrl: photo(row.photoUrl), priceCents: row.priceCents,
      dietary: labels(row.dietary, 12, 'Dietary label'),
      allergens: labels(row.allergens, 24, 'Allergen label'), ...(choices.length ? { choices } : {}), ...(stationId ? { stationId } : {}),
      ...(components ? { dealComponents: components } : {}), ...(checkSoldOut(row.soldOut) ? { soldOut: true } : {}) };
  });
  if (categories.some(category => !items.some(item => item.categoryId === category.id))) {
    fail('Add at least one item to every category before publishing.');
  }
  const standalone = new Map(items.filter(item => !item.dealComponents).map(item => [item.id, item]));
  for (const deal of items) {
    for (const component of deal.dealComponents ?? []) {
      const dish = standalone.get(component.itemId);
      if (!dish) fail('Each deal component must refer to a standalone dish in the same menu.');
      if (hasMenuChoices(dish)) {
        fail(`“${dish.name}” has choices or extras and cannot be used in “${deal.name}”. Select a dish without choices.`);
      }
    }
  }
  return { categories, items };
}

async function venueGrant(db, identity, venuePublicId, roles, session) {
  const venue = await db.collection('venues').findOne({ publicId: venuePublicId, active: { $ne: false } },
    { session, projection: { name: 1, timeZone: 1, stations: 1 } });
  const grant = venue && await staffVenueAccess(db, identity, venue._id, session);
  if (!grant || !roles.includes(grant.role)) throw new MenuError(403, 'You do not have access to this menu.');
  return { venue, grant };
}
const timeZoneOf = venue => venue.timeZone || 'Australia/Sydney';
const key = venue => ({ _id: venue._id, venueId: venue._id });
const readPublished = (db, venue, session) => db.collection('menus').findOne(key(venue), { session });
const stationOptions = venue => (venue.stations ?? []).map(({ id, name, type }) => ({ id, name, type }));
export const publicView = (menu, timeZone, now) => {
  const result = visibleMenu(menu, timeZone, now);
  const display = displayMenuItems(result.items);
  const visible = new Set(display.map(item => item.categoryId));
  const raw = new Map(result.items.map(item => [item.id, item]));
  const items = [], unavailableItems = [];
  for (const { id, categoryId, name, description, photoUrl, priceCents, dietary, allergens, choices, deal, unavailable } of display) {
    const base = { id, categoryId, name, description, photoUrl, priceCents, dietary, allergens };
    if (unavailable) {
      unavailableItems.push({ ...base, ...(deal ? { deal } : {}) });
      continue;
    }
    const dealKey = deal && createHash('sha256').update(JSON.stringify([
      name, description, dietary, allergens, deal.components,
      raw.get(id).dealComponents.map(component => component.itemId),
    ])).digest('hex');
    items.push({ ...base, ...(choices ? { choices } : {}), ...(deal ? { deal, dealKey } : {}) });
  }
  return { ...result, categories: result.categories.filter(category => visible.has(category.id)), items,
    ...(unavailableItems.length ? { unavailableItems } : {}) };
};

export async function readMenuEditor(db, identity, venuePublicId) {
  return runSnapshot(db, async session => {
    const { venue } = await venueGrant(db, identity, venuePublicId, publishers, session);
    const existing = await readPublished(db, venue, session);
    return { revision: existing?.revision ?? 0, categories: existing?.categories ?? [],
      items: existing?.items ?? [], timeZone: timeZoneOf(venue), stations: stationOptions(venue) };
  });
}

export async function publishMenu(db, identity, venuePublicId, input, expectedRevision) {
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 ||
      expectedRevision === Number.MAX_SAFE_INTEGER) throw new MenuError(400, 'Send a valid quoted menu revision.');
  const body = validateMenu(input);
  try {
    return await runSnapshot(db, async session => {
      const { venue, grant } = await venueGrant(db, identity, venuePublicId, publishers, session);
      // Lock both the authorised membership and active venue against concurrent retirement or role changes.
      const membership = await db.collection('memberships').updateOne({
        venueId: venue._id, staffId: grant.staffId, role: grant.role, active: true,
      }, { $inc: { administrationSequence: 1 } }, { session });
      if (!membership.matchedCount) throw new MenuError(403, 'You no longer have permission to publish this menu.');
      const existing = await readPublished(db, venue, session);
      if ((existing?.revision ?? 0) !== expectedRevision) throw conflict();
      const stations = stationOptions(venue);
      const available = new Set(stations.map(station => station.id));
      if (body.items.some(item => (item.stationId && !available.has(item.stationId)) ||
        item.dealComponents?.some(component => !available.has(component.stationId)))) {
        throw new MenuError(400, 'A selected routing station is no longer available in this venue. Refresh the station choices or clear the selection.');
      }
      const revision = expectedRevision + 1, now = new Date();
      const active = await db.collection('venues').updateOne({ _id: venue._id, active: { $ne: false } },
        { $set: { menuPublicationRevision: revision } }, { session });
      if (!active.matchedCount) throw new MenuError(403, 'This venue is no longer active.');
      if (existing) {
        const updated = await db.collection('menus').updateOne({ ...key(venue), revision: expectedRevision },
          { $set: { ...body, revision, updatedAt: now } }, { session });
        if (!updated.matchedCount) throw conflict();
      } else {
        await db.collection('menus').insertOne({ ...key(venue), ...body, revision, createdAt: now, updatedAt: now },
          { session });
      }
      const before = new Map(existing?.items.map(item => [item.id, item]));
      const after = new Map(body.items.map(item => [item.id, item]));
      const priceChanges = [...new Set([...before.keys(), ...after.keys()])]
        .filter(id => before.get(id)?.priceCents !== after.get(id)?.priceCents)
        .map(id => ({ itemId: id, itemName: (after.get(id) ?? before.get(id)).name,
          beforeCents: before.get(id)?.priceCents ?? null, afterCents: after.get(id)?.priceCents ?? null }));
      await db.collection('auditEvents').insertOne({
        venueId: venue._id, actorId: grant.staffId, roleAtAction: grant.role,
        resourceType: 'menu', resourceId: venue._id, action: 'menu-published', at: now,
        safeChange: { previousRevision: expectedRevision, revision, priceChanges },
      }, { session });
      return { ...body, revision, timeZone: timeZoneOf(venue), stations };
    });
  } catch (error) {
    if (error?.code === 11000) throw conflict();
    throw error;
  }
}

/** @param {{soldOut: boolean, optionId?: string}} input */
export async function changeMenuAvailability(db, identity, venuePublicId, itemId, input, expectedRevision) {
  const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value);
  if (!validId(itemId) || !input || typeof input.soldOut !== 'boolean' ||
      (Object.hasOwn(input, 'optionId') && !validId(input.optionId)) ||
      !Number.isSafeInteger(expectedRevision) || expectedRevision < 1 || expectedRevision >= Number.MAX_SAFE_INTEGER)
    fail('Send a valid dish, availability and published menu revision.');
  return runSnapshot(db, async session => {
    const { venue, grant } = await venueGrant(db, identity, venuePublicId, publishers, session);
    const existing = await readPublished(db, venue, session);
    if (existing?.revision !== expectedRevision)
      throw new MenuError(409, 'The live menu changed. Reload it before choosing availability again.');
    const index = existing.items.findIndex(row => row.id === itemId);
    if (index < 0) throw new MenuError(404, 'This dish is not in the published menu.');
    const item = existing.items[index];
    const option = input.optionId && item.choices?.flatMap(group => group.options).find(row => row.id === input.optionId);
    if (input.optionId && !option) throw new MenuError(404, 'This option is not in the published dish.');
    const before = (option || item).soldOut === true;
    const current = { revision: expectedRevision, itemId, soldOut: input.soldOut };
    if (before === input.soldOut) return current;
    const membership = await db.collection('memberships').updateOne({
      venueId: venue._id, staffId: grant.staffId, role: grant.role, active: true,
    }, { $inc: { administrationSequence: 1 } }, { session });
    if (!membership.matchedCount) throw new MenuError(403, 'You no longer have permission to change availability.');
    const revision = expectedRevision + 1, now = new Date();
    const active = await db.collection('venues').updateOne({ _id: venue._id, active: { $ne: false } },
      { $set: { menuPublicationRevision: revision } }, { session });
    if (!active.matchedCount) throw new MenuError(403, 'This venue is no longer active.');
    let field = `items.${index}.soldOut`;
    if (option) {
      const groupIndex = item.choices.findIndex(group => group.options.includes(option));
      const optionIndex = item.choices[groupIndex].options.indexOf(option);
      field = `items.${index}.choices.${groupIndex}.options.${optionIndex}.soldOut`;
    }
    const flag = input.soldOut ? { [field]: true } : {};
    const updated = await db.collection('menus').updateOne({ ...key(venue), revision: expectedRevision },
      { $set: { revision, updatedAt: now, ...flag }, ...(!input.soldOut && { $unset: { [field]: '' } }) }, { session });
    if (!updated.matchedCount) throw conflict();
    await db.collection('auditEvents').insertOne({
      venueId: venue._id, actorId: grant.staffId, roleAtAction: grant.role,
      resourceType: 'menu', resourceId: venue._id, action: 'menu-availability-changed', at: now,
      safeChange: { previousRevision: expectedRevision, revision, availabilityItem: item.name,
        ...(option && { availabilityOption: option.name }), beforeSoldOut: before, afterSoldOut: input.soldOut },
    }, { session });
    return { ...current, revision };
  });
}

export async function readGuestService(db, token, now = new Date()) {
  if (!isTableQrToken(token)) return null;
  return runSnapshot(db, async session => {
    const result = await resolveTableQrInSnapshot(db, token, session, true);
    return result ? guestServiceStatus(result.venue, now) : null;
  });
}

export async function readGuestMenuInSnapshot(db, token, now, session, includeOrdering) {
  const result = await resolveTableQrInSnapshot(db, token, session, includeOrdering);
  if (!result) return null;
  return { ...result, menu: publicView(await readPublished(db, result.venue, session),
    timeZoneOf(result.venue), now),
    ...(includeOrdering && guestServiceStatus(result.venue, now)) };
}

export async function readGuestMenu(db, token, now = new Date(), includeOrdering = false) {
  if (!isTableQrToken(token)) return null;
  return runSnapshot(db, async session => {
    const result = await readGuestMenuInSnapshot(db, token, now, session, includeOrdering);
    if (!result) return null;
    const { venue: _venue, ...publicResult } = result;
    return publicResult;
  });
}

export async function readAssistedMenu(db, identity, venuePublicId, now = new Date()) {
  return runSnapshot(db, async session => {
    const { venue, grant } = await venueGrant(db, identity, venuePublicId, assistingRoles, session);
    return { venueName: venue.name, role: grant.role, menu: publicView(await readPublished(db, venue, session), timeZoneOf(venue), now) };
  });
}
