import { test } from 'node:test';
import assert from 'node:assert/strict';
import { staffVenueAccess } from '../src/server/staff-access.mjs';

const identity = { issuer: 'issuer', subject: 'subject' };
const venue = { _bsontype: 'ObjectId' };
const otherVenue = { _bsontype: 'ObjectId' };
function database(role, active = true) {
  const rows = {
    staffIdentities: [{ _id: 'staff1', identityIssuer: 'issuer', identitySubject: 'subject' }],
    memberships: [{ staffId: 'staff1', role, active, venueId: venue }],
    venues: [{ _id: venue }],
  };
  return { collection: name => ({
    findOne: query => rows[name].find(row =>
      Object.entries(query).every(([key, value]) => value?.$ne === false ? row[key] !== false : row[key] === value)),
  }) };
}

for (const [role, workspace, manager] of [
  ['cook', 'kitchen', false], ['runner', 'runner', false],
  ['manager', 'management', true], ['super_admin', 'management', true],
]) {
  test(role + ' has only its venue workspace and permissions', async () => {
    const db = database(role);
    assert.deepEqual(await staffVenueAccess(db, identity, venue), {
      staffId: 'staff1', venueId: venue, role, workspace,
      canIssueRefund: manager, canViewFeedbackContact: manager,
    });
    assert.equal(await staffVenueAccess(db, identity, otherVenue), null);
  });
}

test('rejects unknown identities, inactive memberships and unsupported roles', async () => {
  for (const user of [null, { ...identity, subject: 'other' }, { ...identity, issuer: 'other' }]) {
    assert.equal(await staffVenueAccess(database('manager'), user, venue), null);
  }
  assert.equal(await staffVenueAccess(database('runner', false), identity, venue), null);
  assert.equal(await staffVenueAccess(database('unknown'), identity, venue), null);
});
