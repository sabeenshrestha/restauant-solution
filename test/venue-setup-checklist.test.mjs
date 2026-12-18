import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ObjectId } from 'mongodb';
import { readVenueSetupChecklist, venueSetupChecks } from '../src/server/venue-settings.mjs';

const hours = [{ day: 4, opensAt: '18:00', closesAt: '02:00' }];
const ready = { name: 'Test venue', timeZone: 'Australia/Sydney', serviceHours: hours,
  floors: [{ id: 'upstairs', name: 'Upstairs' }], stations: [{ id: 'bar', name: 'Bar', type: 'bar' }] };
const tables = [{ floorId: 'upstairs', label: 'Table 12' }];

test('checks saved configuration, including overnight service; never infers that the venue is open', () => {
  assert.deepEqual(venueSetupChecks({ ...ready, orderingPaused: true }, tables), {
    scheduleValid: true, serviceHours: 1, floorTables: 1, unlinkedTables: 0, validStations: 1, invalidStations: 0,
  });
  assert.deepEqual(venueSetupChecks({}, []), {
    scheduleValid: false, serviceHours: 0, floorTables: 0, unlinkedTables: 0, validStations: 0, invalidStations: 0,
  });
  for (const changes of [
    { timeZone: 'not-a-time-zone' }, { timeZone: '' }, { serviceHours: null },
    { serviceHours: [...hours, { day: 5, opensAt: '01:00', closesAt: '04:00' }] },
  ]) assert.equal(venueSetupChecks({ ...ready, ...changes }, tables).scheduleValid, false);
  assert.deepEqual(venueSetupChecks({ ...ready, stations: [ready.stations[0], ready.stations[0], { ...ready.stations[0], type: 'other' }] },
    [...tables, { floorId: 'missing', label: 'Table 13' }, { floorId: 'upstairs', label: ' ' }]), {
    scheduleValid: true, serviceHours: 1, floorTables: 1, unlinkedTables: 2, validStations: 1, invalidStations: 2,
  });
});

test('checklist delegates venue authorization, reads only active tables and uses a limited projection', async () => {
  const venueId = new ObjectId(), staffId = new ObjectId(), session = {};
  const tableReads = [];
  let role = 'manager', active = true, assigned = true;
  const db = { client: { withSession: work => work({ withTransaction: run => run(session) }) }, collection(name) {
    if (name === 'venues') return { findOne: async (query, options) => {
      if (query.publicId) {
        assert.deepEqual(Object.keys(options.projection), ['name', 'timeZone', 'serviceHours', 'floors', 'stations']);
        return query.publicId === 'bistro' ? { _id: venueId, ...ready } : null;
      }
      assert.deepEqual(query, { _id: venueId, active: { $ne: false } });
      return active ? { _id: venueId } : null;
    } };
    if (name === 'staffIdentities') return { findOne: async () => ({ _id: staffId }) };
    if (name === 'memberships') return { findOne: async query => {
      assert.deepEqual(query, { staffId, venueId, active: true });
      return assigned ? { role } : null;
    } };
    assert.equal(name, 'diningTables');
    return { find: query => { tableReads.push(query); return { sort: () => ({ toArray: async () => tables }) }; } };
  } };
  const staff = { issuer: 'fixture', subject: 'manager' };
  for (const allowed of ['manager', 'super_admin']) {
    role = allowed;
    assert.equal((await readVenueSetupChecklist(db, staff, 'bistro')).role, allowed);
  }
  for (const denied of ['runner', 'cook']) {
    role = denied;
    assert.equal(await readVenueSetupChecklist(db, staff, 'bistro'), null);
  }
  role = 'manager';
  active = false;
  assert.equal(await readVenueSetupChecklist(db, staff, 'bistro'), null);
  active = true;
  assigned = false;
  assert.equal(await readVenueSetupChecklist(db, staff, 'bistro'), null);
  assert.equal(await readVenueSetupChecklist(db, staff, 'unknown'), null);
  assert.equal(await readVenueSetupChecklist(db, null, 'bistro'), null);
  assert.deepEqual(tableReads, Array.from({ length: 2 }, () => ({ venueId, active: { $ne: false } })));
});
