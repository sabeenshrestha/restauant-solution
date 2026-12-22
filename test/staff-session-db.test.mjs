import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { MongoClient, ObjectId } from 'mongodb';
import { issueStaffSession, readIdentity, revokeStaffSession, staffSessionStatus } from '../src/server/staff-session.mjs';
import { staffVenueAccess } from '../src/server/staff-access.mjs';

test('isolated Mongo revocation is durable across devices, concurrent activity cannot recreate a session, and role checks remain current', {
  skip: !process.env.STAFF_TEST_MONGO_URI,
}, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`staff_session_${new ObjectId()}`);
  const config = { origin: 'https://app.example.test', issuer: 'https://identity.example.test', key: randomBytes(32) };
  const venueId = new ObjectId();
  try {
    await db.collection('venues').insertOne({ _id: venueId });
    for (const role of ['manager', 'super_admin', 'cook', 'runner']) {
      const { insertedId: staffId } = await db.collection('staffIdentities').insertOne({ identityIssuer: config.issuer, identitySubject: role });
      await db.collection('memberships').insertOne({ venueId, staffId, role, active: true });
      const payload = { provider: config.issuer, subject: role };
      const active = await issueStaffSession(config, payload, 300, db);
      const secondDevice = await issueStaffSession(config, payload, 300, db);
      const identity = await readIdentity(config, active, db);
      assert.equal((await staffVenueAccess(db, identity, venueId)).role, role);
      await Promise.all([
        revokeStaffSession(config, active, db),
        ...Array.from({ length: 8 }, () => staffSessionStatus(config, active, { activity: true, db })),
      ]);
      assert.equal(await readIdentity(config, active, db), null);
      assert.equal(await staffSessionStatus(config, active, { activity: true, db }), null);
      assert.equal((await readIdentity(config, secondDevice, db)).subject, role);
      await db.collection('memberships').updateOne({ staffId }, { $set: { active: false } });
      assert.equal(await staffVenueAccess(db, await readIdentity(config, secondDevice, db), venueId), null);
      await revokeStaffSession(config, secondDevice, db);
      assert.equal(await db.collection('staffSessions').countDocuments({ subject: role }), 0);
    }
  } finally { await db.dropDatabase(); await client.close(); }
});
