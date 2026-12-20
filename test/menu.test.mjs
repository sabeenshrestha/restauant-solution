import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import { changeMenuAvailability, publishMenu, readAssistedMenu, readGuestMenu, readGuestService, readMenuEditor, validateMenu, visibleMenu } from '../src/server/menu.mjs';
import { readVenueAudit } from '../src/server/venue-audit.mjs';
import { saveVenueSettings } from '../src/server/venue-settings.mjs';
import { orderableItems } from '../src/state/menu-availability.mjs';
import { reviewGuestCart } from '../src/server/cart-review.mjs';
import { issueTableQr } from '../src/server/table-qr.mjs';

const menu = {
  categories: [
    { id: 'main', name: 'All day' },
    { id: 'lunch', name: 'Lunch', windows: [{ days: ['Mon'], start: '11:00', end: '15:00' }] },
    { id: 'late', name: 'Late night', windows: [{ days: ['Sun'], start: '22:30', end: '02:00' }] },
  ],
  items: [
    { id: 'one', categoryId: 'main', name: 'Momo', priceCents: 1845, description: 'Steamed dumplings',
      photoUrl: 'https://images.example.test/momo.png', allergens: ['Wheat'], dietary: ['Vegan'] },
    { id: 'two', categoryId: 'lunch', name: 'Noodles', priceCents: 1350 },
    { id: 'three', categoryId: 'late', name: 'Soup', priceCents: 900 },
  ],
};

test('published menu accepts integer AUD cents and projects only validated catalogue fields', () => {
  const valid = validateMenu({ ...menu, secret: 'do not expose', items: [
    { ...menu.items[0], venueId: 'other', audit: 'internal' }, ...menu.items.slice(1),
  ] });
  assert.deepEqual(valid.items[0], menu.items[0]);
  assert.equal(valid.secret, undefined);
  assert.deepEqual(valid.categories[0].windows, []);
  assert.equal(valid.items[1].photoUrl, '');
  for (const changes of [
    { priceCents: 12.1 }, { priceCents: '1845' }, { priceCents: -1 }, { categoryId: 'wrong' },
    { photoUrl: 'http://images.example.test/momo.png' }, { photoUrl: 'javascript:alert(1)' },
    { photoUrl: 'https://name:password@images.example.test/momo.png' }, { allergens: ['Too,long'] },
    { id: 'two' }, { stationId: [] },
  ]) {
    assert.throws(() => validateMenu({ ...menu, items: [{ ...menu.items[0], ...changes }, ...menu.items.slice(1)] }), { status: 400 });
  }
  assert.throws(() => validateMenu({ ...menu, items: menu.items.slice(1) }), { status: 400 });
  assert.throws(() => validateMenu({ ...menu, categories: [
    { ...menu.categories[0], windows: [{ days: ['Mon'], start: '11:00', end: '11:00' }] },
    ...menu.categories.slice(1),
  ] }), { status: 400 });
});

test('venue-local windows switch exactly at start and end and span overnight, including during daylight saving', () => {
  const published = { ...validateMenu(menu), revision: 7 };
  function ids(instant, zone = 'Australia/Sydney') {
    return visibleMenu(published, zone, new Date(instant)).items.map(item => item.id);
  }
  assert.deepEqual(ids('2026-12-13T14:59:00Z'), ['one', 'three']); // Monday 01:59 Sydney
  assert.deepEqual(ids('2026-12-13T15:00:00Z'), ['one']);
  assert.deepEqual(ids('2026-12-13T23:59:00Z'), ['one']);
  assert.deepEqual(ids('2026-12-14T00:00:00Z'), ['one', 'two']);
  assert.deepEqual(ids('2026-12-14T03:59:00Z'), ['one', 'two']);
  assert.deepEqual(ids('2026-12-14T04:00:00Z'), ['one']);
  assert.deepEqual(ids('2026-12-14T00:00:00Z', 'UTC'), ['one', 'three']);
  assert.deepEqual(ids('2026-07-13T01:00:00Z'), ['one', 'two']); // Monday 11:00 standard time
  assert.deepEqual(visibleMenu(published, 'UTC', new Date('2026-12-14T11:00Z')).categories,
    [{ id: 'main', name: 'All day' }, { id: 'lunch', name: 'Lunch' }]);
});

test('menu publication is scoped and atomic, protects against stale revisions, and serves the same menu to guest and runner', {
  skip: !process.env.STAFF_TEST_MONGO_URI,
}, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`menu_test_${new ObjectId().toHexString()}`);
  const venue = new ObjectId(), another = new ObjectId(), table = new ObjectId();
  const origin = 'https://restaurant.example.test';
  const tokenFrom = url => new URL(url).pathname.split('/').at(-1);
  async function staff(subject, role, venueId) {
    const { insertedId: staffId } = await db.collection('staffIdentities')
      .insertOne({ identityIssuer: 'test', identitySubject: subject });
    await db.collection('memberships').insertOne({ staffId, venueId, role, active: true });
    return { issuer: 'test', subject };
  }
  try {
    await db.collection('venues').insertMany([
      { _id: venue, publicId: 'pilot', name: 'Test Bistro', timeZone: 'Australia/Sydney', floors: [{ id: 'u', name: 'Upstairs' }], stations: [{ id: 'grill', name: 'Grill', type: 'kitchen' }] },
      { _id: another, publicId: 'other', name: 'Other Bistro', timeZone: 'UTC' },
    ]);
    await db.collection('diningTables').insertOne({ _id: table, venueId: venue, publicId: 't12', floorId: 'u', label: 'Table 12' });
    const admin = await staff('admin', 'super_admin', venue);
    const manager = await staff('manager', 'manager', venue);
    const runner = await staff('runner', 'runner', venue);
    const cook = await staff('cook', 'cook', venue);
    const outsider = await staff('outsider', 'manager', another);
    const token = tokenFrom((await issueTableQr(db, admin, 'pilot', 't12', 0, origin)).url);
    const instant = new Date('2026-12-14T00:00:00Z');
    assert.equal((await readGuestMenu(db, token, instant)).menu.revision, 0);
    assert.equal(Object.hasOwn(await readGuestMenu(db, token, instant), 'ordering'), false);
    assert.equal((await readGuestMenu(db, token, instant, true)).ordering, 'hours_unavailable');
    assert.deepEqual(await readGuestService(db, token, instant), { ordering: 'hours_unavailable' });
    await db.collection('venues').updateOne({ _id: venue }, { $set: { orderingPaused: true } });
    const pausedMenu = await readGuestMenu(db, token, instant, true);
    assert.equal(pausedMenu.ordering, 'paused');
    assert.deepEqual(await readGuestService(db, token, instant), { ordering: 'paused' });
    assert.equal(Object.hasOwn(pausedMenu, 'serviceHours'), false);
    await db.collection('venues').updateOne({ _id: venue }, { $unset: { orderingPaused: '' } });
    assert.equal((await readMenuEditor(db, manager, 'pilot')).revision, 0);
    for (const identity of [runner, cook, outsider, null]) {
      await assert.rejects(publishMenu(db, identity, 'pilot', menu, 0), { status: 403 });
      await assert.rejects(readMenuEditor(db, identity, 'pilot'), { status: 403 });
    }
    await assert.rejects(readAssistedMenu(db, cook, 'pilot'), { status: 403 });
    await assert.rejects(readAssistedMenu(db, outsider, 'pilot'), { status: 403 });

    const routed = { ...menu, items: [{ ...menu.items[0], stationId: 'grill' }, ...menu.items.slice(1)] };
    const invalidRoute = { ...menu, items: [{ ...menu.items[0], stationId: 'off-venue' }, ...menu.items.slice(1)] };
    await assert.rejects(publishMenu(db, manager, 'pilot', invalidRoute, 0), { status: 400 });
    assert.equal((await readMenuEditor(db, manager, 'pilot')).revision, 0);
    const attempts = await Promise.allSettled([
      publishMenu(db, manager, 'pilot', routed, 0),
      publishMenu(db, admin, 'pilot', routed, 0),
    ]);
    assert.equal(attempts.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(attempts.find(result => result.status === 'rejected').reason.status, 409);
    assert.equal(await db.collection('menus').countDocuments({ venueId: venue }), 1);
    assert.equal((await readMenuEditor(db, outsider, 'other')).revision, 0);
    const guest = await readGuestMenu(db, token, instant);
    assert.equal(guest.table.tableLabel, 'Table 12');
    assert.equal(guest.table.floorName, 'Upstairs');
    assert.deepEqual(guest.menu, (await readAssistedMenu(db, runner, 'pilot', instant)).menu);
    assert.equal(guest.menu.revision, 1);
    assert.equal(Object.hasOwn(guest.menu.items[0], 'stationId'), false);
    const editor = await readMenuEditor(db, manager, 'pilot');
    assert.deepEqual(editor.stations, [{ id: 'grill', name: 'Grill', type: 'kitchen' }]);
    assert.equal(editor.items[0].stationId, 'grill');
    const withoutGrill = { name: 'Test Bistro', timeZone: 'Australia/Sydney',
      serviceHours: [{ day: 0, opensAt: '09:00', closesAt: '18:00' }],
      floors: [{ id: 'u', name: 'Upstairs' }], tables: [{ id: 't12', floorId: 'u', label: 'Table 12' }],
      stations: [{ id: 'bar', name: 'Bar', type: 'bar' }], feedbackRecipient: 'qa@example.test' };
    await assert.rejects(saveVenueSettings(db, admin, 'pilot', withoutGrill, 0), {
      status: 400, message: /Move published menu items/,
    });
    assert.equal((await readMenuEditor(db, manager, 'pilot')).items[0].stationId, 'grill');
    assert.deepEqual(guest.menu.items.map(item => item.id), ['one', 'two']);
    assert.ok(!JSON.stringify(guest).includes(venue.toHexString()));

    const changed = { ...menu, items: [{ ...menu.items[0], priceCents: 1950 }, ...menu.items.slice(1)] };
    await assert.rejects(publishMenu(db, manager, 'pilot', changed, 0), { status: 409 });
    assert.equal((await readGuestMenu(db, token, instant)).menu.items[0].priceCents, 1845);
    assert.equal((await publishMenu(db, manager, 'pilot', changed, 1)).revision, 2);
    assert.equal((await readGuestMenu(db, token, instant)).menu.items[0].priceCents, 1950);
    assert.deepEqual((await saveVenueSettings(db, admin, 'pilot', withoutGrill, 0)).stations, withoutGrill.stations);
    const audits = await db.collection('auditEvents').find({ action: 'menu-published' }).sort({ 'safeChange.revision': 1 }).toArray();
    assert.equal(audits.length, 2);
    assert.equal(audits[1].roleAtAction, 'manager');
    assert.deepEqual(audits[1].safeChange.priceChanges, [{ itemId: 'one', itemName: 'Momo', beforeCents: 1845, afterCents: 1950 }]);

    const expectedPrice = { label: 'Momo', before: '$18.45', after: '$19.50' };
    for (const identity of [manager, admin]) {
      const history = await readVenueAudit(db, identity, 'pilot', { category: 'menu' });
      assert.equal(history.events.length, 2);
      const update = history.events.find(event => event.changes[0]?.after === '2');
      assert.equal(update.action, 'Menu published');
      assert.equal(update.role, 'Manager');
      assert.deepEqual(update.changes[1], expectedPrice);
      assert.doesNotMatch(JSON.stringify(update), /momo\.png|Steamed dumplings|priceCents|itemId/);
    }
    for (const identity of [runner, cook, outsider, null]) {
      await assert.rejects(readVenueAudit(db, identity, 'pilot', { category: 'menu' }), { status: 403 });
    }
    assert.deepEqual((await readVenueAudit(db, outsider, 'other', { category: 'menu' })).events, []);
    assert.equal((await readVenueAudit(db, manager, 'pilot', { category: 'settings' })).events.length, 1);
    assert.ok((await readVenueAudit(db, manager, 'pilot')).events.some(event => event.action === 'Menu published'));

    const nextToken = tokenFrom((await issueTableQr(db, admin, 'pilot', 't12', 1, origin)).url);
    assert.equal(await readGuestMenu(db, token, instant), null);
    assert.equal(await readGuestService(db, token, instant), null);
    assert.equal((await readGuestMenu(db, nextToken, instant)).menu.revision, 2);
    await db.collection('diningTables').updateOne({ _id: table }, { $set: { active: false } });
    assert.equal(await readGuestMenu(db, nextToken, instant), null);

    await publishMenu(db, manager, 'pilot', {
      ...changed, items: [{ ...changed.items[0], name: 'New menu name' }, ...changed.items.slice(1)],
    }, 2);
    const events = (await readVenueAudit(db, manager, 'pilot', { category: 'menu' })).events;
    const atRevision = revision => events.find(event => event.changes[0]?.after === revision).changes;
    assert.deepEqual(atRevision('3'), [{ label: 'Menu revision', before: '2', after: '3' }]);
    assert.deepEqual(atRevision('2')[1], expectedPrice);

    // The live control changes the published flag only and reuses the
    // existing checkout revision, including for options and kept draft items.
    await db.collection('diningTables').updateOne({ _id: table }, { $set: { active: true } });
    const configurable = { ...changed, items: [{ ...changed.items[0], choices: [
      { id: 'size', name: 'Size', kind: 'required', options: [
        { id: 'normal', name: 'Regular', priceCents: 0 }, { id: 'large', name: 'Large', priceCents: 200 },
      ] },
    ] }, ...changed.items.slice(1)] };
    const beforeStock = await publishMenu(db, manager, 'pilot', configurable, 3);
    const cart = { revision: 4, totalCents: 2150, lines: [{ id: 'one', optionIds: ['large'], quantity: 1, unitPriceCents: 2150 }] };
    assert.equal(reviewGuestCart(cart, (await readGuestMenu(db, nextToken, instant)).menu).kind, 'ready');
    for (const staff of [runner, cook, outsider, null])
      await assert.rejects(changeMenuAvailability(db, staff, 'pilot', 'one', { soldOut: true }, 4), { status: 403 });
    await assert.rejects(changeMenuAvailability(db, manager, 'pilot', 'one', { soldOut: true, optionId: 'missing' }, 4), { status: 404 });
    await assert.rejects(changeMenuAvailability(db, manager, 'pilot', 'missing', { soldOut: true }, 4), { status: 404 });
    assert.equal((await changeMenuAvailability(db, manager, 'pilot', 'one', { soldOut: false }, 4)).revision, 4);
    const results = await Promise.allSettled([
      changeMenuAvailability(db, manager, 'pilot', 'one', { soldOut: true, optionId: 'large' }, 4),
      changeMenuAvailability(db, admin, 'pilot', 'one', { soldOut: true, optionId: 'large' }, 4),
    ]);
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(results.find(result => result.status === 'rejected').reason.status, 409);
    await assert.rejects(publishMenu(db, manager, 'pilot', configurable, 4), { status: 409 });
    const optionUpdate = (await readGuestMenu(db, nextToken, instant)).menu;
    assert.deepEqual(optionUpdate, (await readAssistedMenu(db, runner, 'pilot', instant)).menu);
    assert.equal(reviewGuestCart(cart, optionUpdate).changes[0].kind, 'choices');
    assert.equal(optionUpdate.items.find(row => row.id === 'one').priceCents, 1950);
    assert.equal(optionUpdate.items.find(row => row.id === 'two').priceCents, beforeStock.items[1].priceCents);
    assert.equal((await changeMenuAvailability(db, manager, 'pilot', 'one', { soldOut: true }, 5)).revision, 6);
    assert.equal((await readGuestMenu(db, nextToken, instant)).menu.unavailableItems[0].id, 'one');
    assert.equal((await changeMenuAvailability(db, manager, 'pilot', 'one', { soldOut: false }, 6)).revision, 7);
    assert.equal((await changeMenuAvailability(db, manager, 'pilot', 'one', { soldOut: false, optionId: 'large' }, 7)).revision, 8);
    assert.equal(reviewGuestCart({ ...cart, revision: 8 }, (await readGuestMenu(db, nextToken, instant)).menu).kind, 'ready');
    const changes = (await readVenueAudit(db, manager, 'pilot', { category: 'menu' })).events.filter(event => event.action === 'Menu availability changed');
    assert.equal(changes.length, 4);
    assert.ok(changes.some(event => event.changes.some(change => change.label === 'Option' && change.after === 'Large')));
    assert.equal((await db.collection('venues').findOne({ _id: venue })).menuPublicationRevision, 8);

  } finally {
    await db.dropDatabase();
    await client.close();
  }
});

const deal = { id: 'bundle', categoryId: 'main', name: 'Dumplings and noodles', priceCents: 2500,
  dealComponents: [
    { id: 'dumplings', itemId: 'one', quantity: 2, stationId: 'grill', shareCents: 1000 },
    { id: 'noodles', itemId: 'two', quantity: 1, stationId: 'bar', shareCents: 500 },
  ],
};
const withDeal = (dealFields = {}) => ({ ...menu, items: [...menu.items, { ...deal, ...dealFields }] });

test('fixed deal allocations reconcile exact quantities and reject nested or invalid components', () => {
  assert.deepEqual(validateMenu(withDeal()).items.at(-1).dealComponents, deal.dealComponents);
  for (const fields of [
    { priceCents: 2499 }, { stationId: 'grill' }, { soldOut: 'yes' },
    { dealComponents: [{ ...deal.dealComponents[0], itemId: 'bundle' }, deal.dealComponents[1]] },
    { dealComponents: [{ ...deal.dealComponents[0], quantity: 0 }, deal.dealComponents[1]] },
    { dealComponents: [{ ...deal.dealComponents[0], shareCents: 1000.5 }, deal.dealComponents[1]] },
    { dealComponents: [{ ...deal.dealComponents[0], itemId: 'two' }, deal.dealComponents[1]] },
    { dealComponents: [{ ...deal.dealComponents[0], stationId: '' }, deal.dealComponents[1]] },
    { dealComponents: [deal.dealComponents[0]] },
  ]) assert.throws(() => validateMenu(withDeal(fields)), { status: 400 });
});

test('the publisher rejects new choices on a deal component, and older incompatible deals are hidden', () => {
  const existing = validateMenu(withDeal());
  for (const kind of ['required', 'extras']) {
    const choices = [{ id: 'dip', name: 'Dip', kind, options: [{ id: 'dip0', name: 'Plain', priceCents: 0 }] }];
    const legacy = { ...existing, items: [{ ...existing.items[0], choices }, ...existing.items.slice(1)] };
    assert.throws(() => validateMenu(legacy), { status: 400, message: /Momo.*choices or extras.*Dumplings and noodles/ });
    assert.equal(orderableItems(legacy.items).some(item => item.id === 'bundle'), false);
  }
});

test('deal routing remains private and publication applies sell-outs to menu and cart review', {
  skip: !process.env.STAFF_TEST_MONGO_URI,
}, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`deal_test_${new ObjectId().toHexString()}`);
  const venueId = new ObjectId(), staffId = new ObjectId();
  const user = { issuer: 'test', subject: 'super' };
  const now = new Date('2026-12-14T00:30:00Z');
  try {
    const stations = [{ id: 'grill', name: 'Grill', type: 'kitchen' }, { id: 'bar', name: 'Bar', type: 'bar' }];
    const settings = {
      name: 'Deal Bistro', timeZone: 'Australia/Sydney', floors: [{ id: 'u', name: 'Upstairs' }],
      serviceHours: [{ day: 0, opensAt: '09:00', closesAt: '18:00' }], stations, feedbackRecipient: 'qa@example.test',
    };
    await db.collection('venues').insertOne({ _id: venueId, publicId: 'pilot', ...settings });
    await db.collection('staffIdentities').insertOne({ _id: staffId, identityIssuer: 'test', identitySubject: 'super' });
    await db.collection('memberships').insertOne({ venueId, staffId, role: 'super_admin', active: true });
    const table = { publicId: 't1', floorId: 'u', label: 'Table 1' };
    await db.collection('diningTables').insertOne({ venueId, ...table });
    const qr = await issueTableQr(db, user, 'pilot', 't1', 0, 'https://restaurant.example.test');
    const token = new URL(qr.url).pathname.split('/').at(-1);
    await assert.rejects(publishMenu(db, user, 'pilot', withDeal({
      dealComponents: [deal.dealComponents[0], { ...deal.dealComponents[1], stationId: 'invalid' }],
    }), 0), { status: 400 });
    const regular = { id: 'regular', name: 'Regular', priceCents: 0 };
    const large = { id: 'large', name: 'Large', priceCents: 200 };
    const input = { ...menu, items: [...menu.items] };
    input.items[0] = { ...input.items[0], choices: [{ id: 'size', name: 'Size', kind: 'required', options: [regular, large] }] };
    await assert.rejects(publishMenu(db, user, 'pilot', { ...input, items: [...input.items, deal] }, 0),
      { status: 400, message: /Momo.*has choices or extras.*Dumplings and noodles/ });
    assert.equal((await readMenuEditor(db, user, 'pilot')).revision, 0);
    await publishMenu(db, user, 'pilot', input, 0);
    assert.deepEqual((await readGuestMenu(db, token, now)).menu.items.map(row => row.id), ['one', 'two']);

    input.items[0].choices[0].options[1] = { ...large, soldOut: true };
    input.items[1] = { ...input.items[1], soldOut: true };
    await publishMenu(db, user, 'pilot', input, 1);
    const guest = (await readGuestMenu(db, token, now)).menu;
    assert.deepEqual(guest, (await readAssistedMenu(db, user, 'pilot', now)).menu);
    assert.deepEqual(guest.items.map(row => row.id), ['one']);
    assert.deepEqual(guest.unavailableItems.map(row => row.id), ['two']);
    assert.equal(guest.unavailableItems[0].choices, undefined);
    assert.deepEqual(guest.items[0].choices[0].options, [regular, { ...large, soldOut: true }]);
    const cart = { revision: 1, totalCents: 2045, lines: [{ id: 'one', quantity: 1, optionIds: ['large'], unitPriceCents: 2045 }] };
    assert.deepEqual(reviewGuestCart(cart, guest).changes.map(change => change.kind), ['choices']);
    input.items[0].choices[0].options[0] = { ...regular, soldOut: true };
    await publishMenu(db, user, 'pilot', input, 2);
    assert.deepEqual((await readGuestMenu(db, token, now)).menu.items, []);
    input.items[0].choices[0].options[0] = regular;
    await publishMenu(db, user, 'pilot', input, 3);
    assert.deepEqual((await readGuestMenu(db, token, now)).menu.items.map(row => row.id), ['one']);

    // Once the fixed components are available with no choices or extras, the deal appears under its own category.
    delete input.items[0].choices;
    delete input.items[1].soldOut;
    input.items.push(deal);
    await publishMenu(db, user, 'pilot', input, 4);
    assert.deepEqual((await readMenuEditor(db, user, 'pilot')).items.at(-1).dealComponents, deal.dealComponents);
    await assert.rejects(saveVenueSettings(db, user, 'pilot', { ...settings, tables: [{ id: 't1', floorId: 'u', label: 'Table 1' }],
      stations: [stations[0]],
    }, 0), { status: 400, message: /before removing/ });

    const released = (await readGuestMenu(db, token, now)).menu;
    const bundle = released.items.find(row => row.id === 'bundle');
    assert.equal(bundle.categoryId, 'main');
    assert.deepEqual(bundle.deal.components, [{ name: 'Momo', quantity: 2 }, { name: 'Noodles', quantity: 1 }]);
    assert.deepEqual(bundle.allergens, ['Wheat']);
    assert.match(bundle.dealKey, /^[0-9a-f]{64}$/);
    assert.doesNotMatch(JSON.stringify(bundle), /stationId|shareCents|itemId|dealComponents/);
    assert.deepEqual(released, (await readAssistedMenu(db, user, 'pilot', now)).menu);
    const selected = { revision: 5, totalCents: 2500, lines: [{ id: 'bundle', quantity: 1, unitPriceCents: 2500, dealKey: bundle.dealKey }] };
    assert.equal(reviewGuestCart(selected, released).kind, 'ready');
    const addExtrasToUsedDish = { ...input, items: input.items.map(item => item.id === 'one' ? {
      ...item, choices: [{ id: 'dip', name: 'Dip', kind: 'extras', options: [{ id: 'dip0', name: 'Plain', priceCents: 0 }] }],
    } : item) };
    await assert.rejects(publishMenu(db, user, 'pilot', addExtrasToUsedDish, 5), {
      status: 400, message: /Momo.*choices or extras.*Dumplings and noodles/,
    });
    assert.deepEqual((await readGuestMenu(db, token, now)).menu, released);
    assert.equal((await readGuestMenu(db, token, new Date('2026-12-14T05:00:00Z'))).menu.items.some(row => row.id === 'bundle'), false);

    // No substitution if a component changes at the same price.
    input.items[1] = { ...input.items[1], name: 'Different Noodles' };
    await publishMenu(db, user, 'pilot', input, 5);
    const revised = (await readGuestMenu(db, token, now)).menu;
    assert.notEqual(revised.items.find(row => row.id === 'bundle').dealKey, bundle.dealKey);
    assert.deepEqual(reviewGuestCart(selected, revised).changes, [{ id: 'bundle', kind: 'deal', name: deal.name }]);
    input.items[1].soldOut = true;
    await publishMenu(db, user, 'pilot', input, 6);
    const soldOut = (await readGuestMenu(db, token, now)).menu;
    assert.equal(soldOut.items.some(row => row.id === 'bundle'), false);
    const unavailable = soldOut.unavailableItems.find(row => row.id === 'bundle');
    assert.equal(unavailable.dealKey, undefined);
    assert.doesNotMatch(JSON.stringify(unavailable), /stationId|shareCents|itemId|dealComponents/);
  } finally {
    await db.dropDatabase();
    await client.close();
  }
});
