import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import { auditChanges, readVenueAudit } from '../src/server/venue-audit.mjs';
import { saveVenueSettings } from '../src/server/venue-settings.mjs';

const beforeName = 'Bistro #1 / Garden';
const afterName = 'Bistro #2: Garden 🪴';
const hiddenRename = { label: 'Venue name', before: 'Name hidden', after: 'Changed (name hidden)' };
const rename = (before, after) => auditChanges('venue-settings-updated', {
  before: { name: before },
  after: { name: after },
});

test('venue name changes are counted before display redaction', () => {
  assert.deepEqual(rename(beforeName, afterName), [hiddenRename]);
  assert.deepEqual(rename(beforeName, beforeName), []);
  assert.deepEqual(rename(' Cafe\u0301 ', 'Café'), []);
  assert.deepEqual(rename('Bistro', 'Garden Bistro'), [
    { label: 'Venue name', before: 'Bistro', after: 'Garden Bistro' },
  ]);
  assert.deepEqual(rename('Bistro', afterName), [
    { label: 'Venue name', before: 'Bistro', after: 'Name hidden' },
  ]);
  assert.deepEqual(rename(null, afterName), [
    { label: 'Venue name', before: 'Not recorded', after: 'Name hidden' },
  ]);
  assert.deepEqual(rename('private@example.test', '0412 345 678'), [hiddenRename]);
});

test('Manager history shows a saved venue rename when neither name can be displayed', {
  skip: !process.env.STAFF_TEST_MONGO_URI,
}, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`venue_name_audit_${new ObjectId().toHexString()}`);
  const settings = {
    name: beforeName,
    timeZone: 'Australia/Sydney',
    feedbackRecipient: 'private@example.test',
    serviceHours: [{ day: 0, opensAt: '09:00', closesAt: '17:00' }],
    floors: [{ id: 'ground', name: 'Ground' }],
    tables: [{ id: 'table-1', floorId: 'ground', label: 'Table 1' }],
    stations: [{ id: 'kitchen', name: 'Kitchen', type: 'kitchen' }],
  };
  try {
    const { insertedId: venueId } = await db.collection('venues').insertOne({
      publicId: 'bistro', name: 'Bistro', active: true,
    });
    const admin = { issuer: 'test', subject: 'admin' };
    const manager = { issuer: 'test', subject: 'manager' };
    for (const [account, role] of [[admin, 'super_admin'], [manager, 'manager']]) {
      const { insertedId: staffId } = await db.collection('staffIdentities').insertOne({
        identityIssuer: account.issuer, identitySubject: account.subject,
      });
      await db.collection('memberships').insertOne({ venueId, staffId, active: true, role });
    }

    const first = await saveVenueSettings(db, admin, 'bistro', settings, 0);
    assert.equal(first.name, beforeName);
    const second = await saveVenueSettings(db, admin, 'bistro', { ...settings, name: afterName }, first.version);
    assert.equal(second.name, afterName);
    const history = await readVenueAudit(db, manager, 'bistro', { category: 'settings' });
    assert.deepEqual(history.events[0].changes, [hiddenRename]);
    assert.doesNotMatch(JSON.stringify(history), /Bistro #|private@example\.test/);
  } finally {
    await db.dropDatabase();
    await client.close();
  }
});
