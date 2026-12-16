import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import {
  createVenue, readVenueSettings, readWorkspaceDestinations, saveVenueSettings, validateVenueSettings,
} from '../src/server/venue-settings.mjs';

const draft = () => ({
  name: 'Test venue',
  timeZone: 'Australia/Sydney',
  serviceHours: [{ day: 0, opensAt: '11:00', closesAt: '15:00' }, { day: 0, opensAt: '18:00', closesAt: '23:00' }],
  floors: [{ id: 'ground', name: 'Ground floor' }, { id: 'upstairs', name: 'Upstairs' }],
  tables: [{ id: 'test-venue-table-1', floorId: 'ground', label: 'Table 1' },
    { id: 'test-venue-table-2', floorId: 'upstairs', label: 'Table 1' }],
  stations: [{ id: 'grill', name: 'Grill', type: 'kitchen' }, { id: 'bar', name: 'Bar', type: 'bar' }],
  feedbackRecipient: 'pilot@example.test',
});

test('venue settings normalise labels and allow split shifts and floor-local table names', () => {
  const input = draft();
  input.floors[0].name = '  Ground   floor ';
  input.serviceHours.reverse();
  assert.deepEqual(validateVenueSettings(input), draft());
  for (const value of [2, 5])
    assert.equal(validateVenueSettings({ ...draft(), acknowledgementWarningMinutes: value }).acknowledgementWarningMinutes, value);
});

test('venue settings reject invalid references, duplicate display names, unsafe fields, and invalid recipients', () => {
  const variants = [
    { acknowledgementWarningMinutes: 3 }, { acknowledgementWarningMinutes: '5' }, { acknowledgementWarningMinutes: null },
    { name: '' }, { timeZone: 'Australian/Nowhere' }, { timeZone: '+11:00' }, { version: 7 },
    { tables: [{ id: 't', floorId: 'missing', label: 'Lost table' }] },
    { tables: [{ id: 'a', floorId: 'ground', label: 'Table 1' }, { id: 'b', floorId: 'ground', label: ' table 1' }] },
    { floors: [{ id: 'one', name: 'Café' }, { id: 'two', name: 'Cafe\u0301' }] },
    { stations: [{ id: 'a', name: 'Grill', type: 'runner' }] },
    { feedbackRecipient: 'pilot@example.test,other@example.test' },
    { feedbackRecipient: 'pilot@example.test\nBCC: other@example.test' },
    { feedbackRecipient: '.pilot@example.test' },
    { feedbackRecipient: 'pilot.@example.test' },
  ];
  for (const invalid of variants) assert.throws(() => validateVenueSettings({ ...draft(), ...invalid }), { status: 400 });
});

test('weekly service windows handle midnight and reject overlap including Sunday into Monday', () => {
  const window = (day, opensAt, closesAt) => ({ day, opensAt, closesAt });
  const sunday = window(6, '22:00', '02:00');
  assert.doesNotThrow(() => validateVenueSettings({
    ...draft(), serviceHours: [sunday, window(0, '02:00', '11:00')],
  }));
  for (const serviceHours of [
    [sunday, window(0, '01:59', '11:00')],
    [window(1, '22:00', '02:00'), window(2, '00:30', '01:00')],
    [window(1, '11:00', '11:00')],
    [window(1, '24:00', '01:00')],
  ]) assert.throws(() => validateVenueSettings({ ...draft(), serviceHours }), { status: 400 });
});

test('venue settings use the verified user, enforce scope and never return private settings to workspaces', async () => {
  const venueId = new ObjectId(), staffId = new ObjectId();
  const venue = { _id: venueId, ...draft(), settingsVersion: 4 };
  const identity = { issuer: 'unit-test', subject: 'member' };
  let role = 'manager';
  const db = {
    client: { withSession: run => run({ withTransaction: runTransaction => runTransaction() }) },
    collection(name) {
      if (name === 'venues') return { findOne: query => query.publicId === 'pilot' || query._id === venueId ? venue : null };
      if (name === 'staffIdentities') return { findOne: match => match.identityIssuer === identity.issuer &&
        match.identitySubject === identity.subject ? { _id: staffId } : null };
      if (name === 'memberships') return { findOne: match => match.active === true &&
        match.venueId === venueId && match.staffId === staffId && role ? { role } : null };
      if (name === 'diningTables') return { find: match => {
        assert.equal(match.venueId, venueId);
        assert.deepEqual(match.active, { $ne: false });
        return { sort: () => ({ toArray: () => draft().tables.map(row => ({ ...row, publicId: row.id })) }) };
      } };
      assert.fail(`Unexpected collection: ${name}`);
    },
  };
  assert.equal((await readVenueSettings(db, identity, 'pilot')).version, 4);
  await assert.rejects(saveVenueSettings(db, identity, 'pilot', draft(), 4), { status: 403 });
  await assert.rejects(readVenueSettings(db, identity, 'other'), { status: 403 });
  await assert.rejects(readVenueSettings(db, { ...identity, subject: 'different' }, 'pilot'), { status: 403 });
  role = 'cook';
  await assert.rejects(readVenueSettings(db, identity, 'pilot'), { status: 403 });
  assert.equal(await readWorkspaceDestinations(db, identity, 'pilot', 'management'), null);
  const kitchen = await readWorkspaceDestinations(db, identity, 'pilot', 'kitchen');
  assert.equal(kitchen.stations.length, 2);
  assert.deepEqual(kitchen.tables, []);
  assert.equal(Object.hasOwn(kitchen, 'feedbackRecipient'), false);
  role = 'runner';
  const runner = await readWorkspaceDestinations(db, identity, 'pilot', 'runner');
  assert.equal(runner.tables.length, 2);
  assert.deepEqual(runner.stations, []);
  assert.equal(Object.hasOwn(runner, 'feedbackRecipient'), false);
});

test('venue settings persist atomically, preserve tables, and reject stale and cross-venue writes on MongoDB', {
  skip: !process.env.STAFF_TEST_MONGO_URI,
}, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`venue_settings_test_${new ObjectId().toHexString()}`);
  const pilot = new ObjectId(), other = new ObjectId();
  const seed = async (subject, role, venueId = pilot) => {
    const staffId = new ObjectId();
    await db.collection('staffIdentities').insertOne({ _id: staffId, identityIssuer: 'test', identitySubject: subject });
    await db.collection('memberships').insertOne({ venueId, staffId, role, active: true });
    return { issuer: 'test', subject };
  };
  try {
    await db.collection('venues').insertMany([
      { _id: pilot, publicId: 'pilot', name: 'Pilot', orderingPaused: true, feedbackTokenDigest: 'synthetic-digest' },
      { _id: other, publicId: 'other', name: 'Other', feedbackRecipient: 'other@example.test' },
    ]);
    const admin = await seed('admin', 'super_admin');
    const manager = await seed('manager', 'manager');
    const cook = await seed('cook', 'cook');
    const otherAdmin = await seed('other-admin', 'super_admin', other);
    assert.equal((await readVenueSettings(db, manager, 'pilot')).version, 0);
    await assert.rejects(saveVenueSettings(db, manager, 'pilot', draft(), 0), { status: 403 });
    await assert.rejects(saveVenueSettings(db, otherAdmin, 'pilot', draft(), 0), { status: 403 });
    await assert.rejects(readVenueSettings(db, cook, 'pilot'), { status: 403 });
    const saved = await saveVenueSettings(db, admin, 'pilot', draft(), 0);
    assert.equal(saved.version, 1);
    const reread = await readVenueSettings(db, manager, 'pilot');
    assert.deepEqual(reread, saved);
    assert.equal(reread.acknowledgementWarningMinutes, 2);
    assert.equal((await readVenueSettings(db, otherAdmin, 'other')).feedbackRecipient, 'other@example.test');
    const storedVenue = await db.collection('venues').findOne({ _id: pilot });
    assert.equal(storedVenue.name, 'Test venue');
    assert.equal(storedVenue.orderingPaused, true);
    assert.equal(storedVenue.feedbackTokenDigest, 'synthetic-digest');

    const tables = db.collection('diningTables');
    await tables.updateOne({ venueId: pilot, publicId: draft().tables[0].id },
      { $set: { orderingTokenDigest: 'synthetic-table-digest' } });
    await db.collection('stationPresence').insertOne({ venueId: pilot, stationId: 'bar', lastSeenAt: new Date() });
    const update = { ...draft(), acknowledgementWarningMinutes: 5 };
    update.stations = update.stations.filter(station => station.id !== 'bar');
    update.tables = [{ ...update.tables[0], label: 'Renamed table' }];
    const attempts = await Promise.allSettled([
      saveVenueSettings(db, admin, 'pilot', update, 1),
      saveVenueSettings(db, admin, 'pilot', { ...update, feedbackRecipient: 'updated@example.test' }, 1),
    ]);
    assert.equal(attempts.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(attempts.find(result => result.status === 'rejected')?.reason.status, 409);
    const renamed = await tables.findOne({ venueId: pilot, publicId: draft().tables[0].id });
    assert.equal(renamed.orderingTokenDigest, 'synthetic-table-digest');
    assert.equal(renamed.label, 'Renamed table');
    assert.equal((await tables.findOne({ venueId: pilot, publicId: draft().tables[1].id })).active, false);
    assert.equal((await readVenueSettings(db, manager, 'pilot')).tables.length, 1);
    assert.equal((await readWorkspaceDestinations(db, cook, 'pilot', 'kitchen')).stations.length, 1);
    assert.equal(await db.collection('stationPresence').countDocuments({ venueId: pilot, stationId: 'bar' }), 0);
    const audits = await db.collection('auditEvents').find({ venueId: pilot }).toArray();
    assert.equal(audits.length, 2);
    assert.equal((await readVenueSettings(db, manager, 'pilot')).acknowledgementWarningMinutes, 5);
    assert.equal(audits[1].safeChange.before.acknowledgementWarningMinutes, 2);
    assert.equal(audits[1].safeChange.after.acknowledgementWarningMinutes, 5);
    assert.ok(audits.every(row => row.roleAtAction === 'super_admin' &&
      row.action === 'venue-settings-updated' && typeof row.safeChange.feedbackRecipientChanged === 'boolean'));
    assert.doesNotMatch(JSON.stringify(audits), /@example\.test/);
    const venues = db.collection('venues');
    await venues.updateOne({ _id: pilot }, { $set: { active: false } });
    await assert.rejects(readVenueSettings(db, manager, 'pilot'), { status: 403 });
    await assert.rejects(readVenueSettings(db, admin, 'pilot'), { status: 403 });
    await assert.rejects(saveVenueSettings(db, admin, 'pilot', update, 2), { status: 403 });
    assert.equal(await readWorkspaceDestinations(db, cook, 'pilot', 'kitchen'), null);
    assert.equal((await venues.findOne({ _id: pilot })).settingsVersion, 2);
    assert.equal(await db.collection('auditEvents').countDocuments({ venueId: pilot }), 2);
    assert.equal((await readVenueSettings(db, otherAdmin, 'other')).version, 0);
    await venues.updateOne({ _id: pilot }, { $set: { active: true } });
    assert.equal((await readVenueSettings(db, manager, 'pilot')).version, 2);
    const legacySave = await saveVenueSettings(db, admin, 'pilot', draft(), 2);
    assert.equal(legacySave.acknowledgementWarningMinutes, 5);
  } finally {
    await db.dropDatabase();
    await client.close();
  }
});

test('venue creation is scoped, isolated, audited and safe to retry', {
  skip: !process.env.STAFF_TEST_MONGO_URI,
}, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`venue_creation_${new ObjectId()}`);
  try {
    const venueId = new ObjectId();
    const identity = { issuer: 'test', subject: 'creator' };
    const staffId = new ObjectId();
    await db.collection('venues').insertOne({ _id: venueId, publicId: 'source', name: 'Source' });
    await db.collection('staffIdentities').insertOne({ _id: staffId, identityIssuer: 'test', identitySubject: 'creator' });
    const members = db.collection('memberships');
    await members.insertOne({ venueId, staffId, active: true, role: 'manager' });
    const create = (body = draft(), key = 'request') => createVenue(db, identity, 'source', body, key);
    for (const role of ['manager', 'cook', 'runner']) {
      await members.updateOne({ staffId }, { $set: { role } });
      await assert.rejects(create(), { status: 403 });
    }
    await members.updateOne({ staffId }, { $set: { role: 'super_admin' } });
    await assert.rejects(create(draft(), ''), { status: 400 });
    await assert.rejects(create({ ...draft(), tables: [] }), { status: 400 });
    await assert.rejects(createVenue(db, identity, 'other', draft(), 'request'), { status: 403 });
    const [first, repeated] = await Promise.all([create(), create()]);
    assert.deepEqual(first, repeated);
    await assert.rejects(create({ ...draft(), name: 'Different' }), { status: 409 });
    assert.equal(await db.collection('venues').countDocuments(), 2);
    const created = await db.collection('venues').findOne({ publicId: first.id });
    assert.equal(created.orderingPaused, true);
    assert.equal(await members.countDocuments({ venueId: created._id }), 1);
    assert.equal(await members.countDocuments({ venueId: created._id, staffId, role: 'super_admin', active: true }), 1);
    assert.equal(await db.collection('diningTables').countDocuments({ venueId: created._id }), 2);
    assert.equal((await readVenueSettings(db, identity, first.id)).name, draft().name);
    const events = await db.collection('auditEvents').find({ venueId: created._id }).toArray();
    assert.equal(events.length, 1);
    assert.equal(events[0].action, 'venue-created');
    assert.ok(!JSON.stringify(events).includes(draft().feedbackRecipient));
    await db.collection('venues').updateOne({ _id: venueId }, { $set: { active: false } });
    await assert.rejects(create(), { status: 403 });
  } finally {
    await db.dropDatabase();
    await client.close();
  }
});
