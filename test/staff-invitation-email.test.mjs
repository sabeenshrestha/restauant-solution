import assert from 'node:assert/strict';
import test from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import { changeMember, deliverStaffInvitation, inviteMember, listDirectory } from '../src/server/staff-directory.mjs';
import { staffInvitationEmailConfig } from '../src/server/staff-invitation-email.mjs';

const fakeSettings = {
  VERCEL_ENV: 'preview', STAFF_INVITATION_EMAIL_ENABLED: 'true', RESEND_API_KEY: 'fake-not-a-secret',
  STAFF_APP_URL: 'https://venue.example.test', STAFF_INVITATION_EMAIL_FROM: 'staff@example.test',
  STAFF_INVITATION_PREVIEW_RECIPIENT: 'Approved@example.test',
};

test('staff mail configuration is opt-in, HTTPS-only and restricted to an explicit Preview recipient', () => {
  for (const env of [
    {}, { ...fakeSettings, STAFF_INVITATION_EMAIL_ENABLED: 'false' },
    { ...fakeSettings, STAFF_INVITATION_PREVIEW_RECIPIENT: '' }, { ...fakeSettings, STAFF_APP_URL: 'http://venue.example.test' },
    { ...fakeSettings, STAFF_APP_URL: 'https://embedded:password@venue.example.test' },
    { ...fakeSettings, RESEND_API_KEY: '' }, { ...fakeSettings, VERCEL_ENV: 'development' },
    { ...fakeSettings, STAFF_INVITATION_EMAIL_FROM: 'not a mailbox' },
  ]) assert.equal(staffInvitationEmailConfig(env), null);
  assert.equal(staffInvitationEmailConfig(fakeSettings).allowedRecipient, 'approved@example.test');
  assert.equal(staffInvitationEmailConfig({ ...fakeSettings, VERCEL_ENV: 'production' }).allowedRecipient, undefined);
});

test('automatic staff mail sends one committed, still-pending invitation and leaves failed invitations available for manual sharing', {
  skip: !process.env.STAFF_TEST_MONGO_URI,
}, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`invite_mail_${new ObjectId().toHexString()}`);
  const venueId = new ObjectId(), otherId = new ObjectId(), staffId = new ObjectId();
  const identity = { issuer: 'https://auth.example.test', subject: 'manager' };
  const sent = [];
  let outcome = { ok: true };
  const config = {
    ...staffInvitationEmailConfig({ ...fakeSettings, VERCEL_ENV: 'production' }),
    send: async (payload, key) => {
      const current = await db.collection('memberships').findOne({ venueId, inviteEmail: payload.to[0] });
      assert.equal(current?.pending, true, 'invitation must already be committed');
      assert.equal(current?.invitationEmail.state, 'sending', 'durable claim precedes provider call');
      sent.push({ payload, key });
      return outcome;
    },
  };
  try {
    await db.collection('venues').insertMany([{ _id: venueId, publicId: 'bistro' }, { _id: otherId, publicId: 'other' }]);
    await db.collection('staffIdentities').insertOne({ _id: staffId, identityIssuer: identity.issuer, identitySubject: identity.subject });
    await db.collection('memberships').insertOne({ venueId, staffId, role: 'manager', active: true, version: 1 });
    const body = { email: 'New.Joiner@example.test', role: 'cook' };
    const entry = await inviteMember(db, identity, 'bistro', body, 'one', config);
    assert.equal(entry.status, 'Invited');
    assert.equal(entry.invitationEmail, undefined);
    assert.equal(sent.length, 0);
    const replay = await inviteMember(db, identity, 'bistro', body, 'one', config);
    assert.deepEqual(replay, entry);
    const statuses = await Promise.all([deliverStaffInvitation(db, identity, 'bistro', entry, config),
      deliverStaffInvitation(db, identity, 'bistro', replay, config)]);
    assert.ok(statuses.includes('accepted'));
    assert.equal(sent.length, 1);
    assert.equal(await deliverStaffInvitation(db, identity, 'bistro', entry, config), 'accepted');
    assert.deepEqual(sent[0].payload.to, ['new.joiner@example.test']);
    assert.match(sent[0].payload.text, /https:\/\/venue\.example\.test\/staff\b/);
    assert.ok(!sent[0].payload.text.includes(entry.staffId), 'email includes no access token or internal member reference');
    assert.equal((await listDirectory(db, identity, 'bistro')).find(row => row.staffId === entry.staffId).invitationEmail, undefined);

    outcome = { uncertain: true };
    const timeout = await inviteMember(db, identity, 'bistro', { ...body, email: 'timeout@example.test' }, 'two', config);
    assert.equal(await deliverStaffInvitation(db, identity, 'bistro', timeout, config), 'unconfirmed');
    assert.equal(await deliverStaffInvitation(db, identity, 'bistro', timeout, config), 'unconfirmed');
    assert.equal((await listDirectory(db, identity, 'bistro')).find(row => row.staffId === timeout.staffId).status, 'Invited');
    outcome = { uncertain: false };
    const rejected = await inviteMember(db, identity, 'bistro', { ...body, email: 'rejected@example.test' }, 'three', config);
    assert.equal(await deliverStaffInvitation(db, identity, 'bistro', rejected, config), 'not_sent');
    assert.equal(await deliverStaffInvitation(db, identity, 'bistro', rejected, config), 'not_sent');
    assert.equal(sent.length, 3);

    for (const [label, mail] of [['preview-mismatch', { ...config, allowedRecipient: 'approved@example.test' }], ['flag-off', null]]) {
      const saved = await inviteMember(db, identity, 'bistro', { ...body, email: `${label}@example.test` }, label, mail);
      assert.equal(await deliverStaffInvitation(db, identity, 'bistro', saved, config), 'not_sent',
        'later configuration must not send an invite that was not opted in on creation');
    }
    const stopped = await inviteMember(db, identity, 'bistro', { ...body, email: 'cancel@example.test' }, 'cancel', config);
    await changeMember(db, identity, 'bistro', stopped.staffId, { active: false, role: 'cook' }, stopped.version);
    assert.equal(await deliverStaffInvitation(db, identity, 'bistro', stopped, config), 'not_sent');
    await assert.rejects(deliverStaffInvitation(db, identity, 'other', entry, config), { status: 403 });
    const inactive = await inviteMember(db, identity, 'bistro', { ...body, email: 'inactive@example.test' }, 'inactive', config);
    await db.collection('venues').updateOne({ _id: venueId }, { $set: { active: false } });
    await assert.rejects(deliverStaffInvitation(db, identity, 'bistro', inactive, config), { status: 403 });
    assert.equal(sent.length, 3);
  } finally {
    await db.dropDatabase();
    await client.close();
  }
});

test('invitation email adapter sends the exact link and stable provider key to the fake transport', async () => {
  const requests = [];
  const config = staffInvitationEmailConfig(fakeSettings, async (url, request) => {
    requests.push({ url, request });
    return { ok: true, json: async () => ({ id: 'synthetic-message' }) };
  });
  const key = 'staff-invite:fake-membership:4';
  const { invitationEmailPayload } = await import('../src/server/staff-invitation-email.mjs');
  const message = invitationEmailPayload(config, 'approved@example.test');
  assert.deepEqual(await config.send(message, key), { ok: true });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, 'https://api.resend.com/emails');
  assert.equal(requests[0].request.headers['Idempotency-Key'], key);
  assert.deepEqual(JSON.parse(requests[0].request.body).to, ['approved@example.test']);
  assert.match(message.text, /https:\/\/venue\.example\.test\/staff\b/);
  assert.ok(!/fake-membership|synthetic-message|fake-not-a-secret/.test(message.text));
});
