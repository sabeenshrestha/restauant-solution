import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import { ensureFeedbackIndexes } from '../scripts/feedback-index.mjs';
import { issueFeedbackQr, readFeedbackQr, resolveFeedbackQr, submitFeedback, validateFeedback } from '../src/server/feedback.mjs';

const anonymous = { category: 'suggestion', message: 'Please add another vegetarian option.' };
const contactable = { category: 'food_complaint', message: 'Synthetic food complaint.',
  contactEmail: 'tester@example.test', tableLabel: 'Table 12', orderReference: 'TEST-42' };
const tokenFrom = url => new URL(url).pathname.split('/').at(-1);

test('feedback validates categories, basic email and lengths; unknown fields are not stored', async () => {
  assert.deepEqual(validateFeedback({ ...anonymous, contactEmail: '', tableLabel: ' ', unrelatedData: 'discard' }),
    { category: 'suggestion', sensitive: { message: anonymous.message } });
  for (const input of [null, [], {}, { ...anonymous, category: 'other' }, { ...anonymous, message: ' ' },
    { ...anonymous, message: 'x'.repeat(2001) }, { ...anonymous, contactEmail: 'not-an-email' },
    { ...anonymous, tableLabel: {} }]) assert.throws(() => validateFeedback(input), { status: 400 });
  assert.equal(await resolveFeedbackQr(null, 'bad-code'), null);
  await assert.rejects(submitFeedback(null, 'bad-code', randomUUID(), anonymous), { status: 404 });
});

test('feedback QR and private intake stay separate and venue-scoped, including retry and code replacement', {
  skip: !process.env.STAFF_TEST_MONGO_URI,
}, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`feedback_test_${new ObjectId().toHexString()}`);
  const first = new ObjectId(), second = new ObjectId(), origin = 'https://restaurant.example.test';
  const now = new Date(Date.now() + 3600000);
  const firstMinute = `${first.toHexString()}:${Math.floor(now.getTime() / 60000)}`;
  async function staff(subject, role, venueId) {
    const { insertedId: staffId } = await db.collection('staffIdentities')
      .insertOne({ identityIssuer: 'test', identitySubject: subject });
    await db.collection('memberships').insertOne({ venueId, staffId, role, active: true });
    return { issuer: 'test', subject };
  }
  try {
    await ensureFeedbackIndexes(db);
    await db.collection('venues').insertMany([
      { _id: first, publicId: 'venue-one', name: 'First Test Venue',
        feedbackRecipient: 'private@example.test', settingsVersion: 3 },
      { _id: second, publicId: 'venue-two', name: 'Second Test Venue' },
    ]);
    const admin = await staff('admin', 'super_admin', first);
    const manager = await staff('manager', 'manager', first);
    const cook = await staff('cook', 'cook', first);
    const runner = await staff('runner', 'runner', first);
    const other = await staff('other', 'super_admin', second);
    assert.deepEqual(await readFeedbackQr(db, admin, 'venue-one'), { name: 'First Test Venue', version: 0 });
    for (const person of [manager, cook, runner, other, null]) {
      await assert.rejects(issueFeedbackQr(db, person, 'venue-one', 0, origin), { status: 403 });
      await assert.rejects(readFeedbackQr(db, person, 'venue-one'), { status: 403 });
    }
    const issued = await Promise.allSettled([
      issueFeedbackQr(db, admin, 'venue-one', 0, origin), issueFeedbackQr(db, admin, 'venue-one', 0, origin),
    ]);
    assert.equal(issued.filter(row => row.status === 'fulfilled').length, 1);
    assert.equal(issued.find(row => row.status === 'rejected').reason.status, 409);
    const qr = issued.find(row => row.status === 'fulfilled').value;
    assert.match(qr.image, /^data:image\/png;base64,iVBOR/);
    assert.match(qr.url, /^https:\/\/restaurant\.example\.test\/feedback\//);
    const token = tokenFrom(qr.url);
    const otherToken = tokenFrom((await issueFeedbackQr(db, other, 'venue-two', 0, origin)).url);
    assert.equal(await resolveFeedbackQr(db, randomBytes(32).toString('base64url')), null);
    assert.deepEqual(await resolveFeedbackQr(db, token), { venueName: 'First Test Venue' });
    assert.deepEqual(await resolveFeedbackQr(db, otherToken), { venueName: 'Second Test Venue' });
    const venue = await db.collection('venues').findOne({ _id: first });
    assert.match(venue.feedbackTokenDigest, /^[a-f0-9]{64}$/);
    assert.equal(venue.settingsVersion, 3);
    assert.ok(!JSON.stringify(venue).includes(token));

    const key = randomUUID();
    const replay = await Promise.all([
      submitFeedback(db, token, key, anonymous, now), submitFeedback(db, token, key, anonymous, now),
    ]);
    assert.deepEqual(replay[0], replay[1]);
    assert.equal(replay[0].received, true);
    assert.match(replay[0].reference, /^FB-[A-F0-9]{24}$/);
    assert.equal(await db.collection('jobs').countDocuments({ venueId: first }), 1);
    assert.equal(await db.collection('feedbackCases').countDocuments({ venueId: first }), 1);
    const intakeSequence = async venueId => (await db.collection('venues').findOne({ _id: venueId })).feedbackIntakeSequence;
    assert.equal(await intakeSequence(first), 1, 'only the new case writes the active venue');
    await assert.rejects(submitFeedback(db, token, key, contactable, now), { status: 409 });
    assert.equal((await submitFeedback(db, otherToken, key, contactable, now)).received, true);
    const recorded = await db.collection('feedbackCases').findOne({ venueId: second });
    assert.deepEqual(recorded.sensitive, validateFeedback(contactable).sensitive);
    assert.equal(recorded.emailState, 'queued');
    assert.equal((await db.collection('feedbackIntakeWindows').findOne({ _id: firstMinute })).count, 1);
    await db.collection('feedbackIntakeWindows').updateOne({ _id: firstMinute }, { $set: { count: 60 } });
    await assert.rejects(submitFeedback(db, token, randomUUID(), anonymous, now), { status: 429 });
    assert.deepEqual(await submitFeedback(db, token, key, anonymous, now), replay[0]);
    assert.equal(await intakeSequence(first), 1, 'replays and rate-limited writes do not touch the venue');
    assert.equal((await submitFeedback(db, token, randomUUID(), anonymous, new Date(now.getTime() + 60000))).received, true);

    const rotated = tokenFrom((await issueFeedbackQr(db, admin, 'venue-one', 1, origin)).url);
    assert.equal(await resolveFeedbackQr(db, token), null);
    await assert.rejects(submitFeedback(db, token, randomUUID(), anonymous, now), { status: 404 });
    await db.collection('venues').updateOne({ _id: first }, { $set: { active: false } });
    assert.equal(await resolveFeedbackQr(db, rotated), null);
    await assert.rejects(submitFeedback(db, rotated, randomUUID(), anonymous, now), { status: 404 });
    assert.equal(await intakeSequence(first), 2, 'denied saves do not change the venue');
    assert.equal(await intakeSequence(second), 1);
    assert.equal(await db.collection('feedbackCases').countDocuments({ venueId: first }), 2);
    assert.equal((await db.collection('feedbackIntakeWindows').findOne({ _id: firstMinute })).count, 60);
    assert.equal(await db.collection('jobs').countDocuments({ kind: 'feedback-email', state: 'queued' }), 3);
    const audit = await db.collection('auditEvents').find({ venueId: first }).toArray();
    assert.equal(audit.length, 2);
    assert.ok(audit.every(event => event.action === 'feedback-qr-issued'));
    for (const secret of [token, rotated, contactable.contactEmail, anonymous.message]) assert.ok(!JSON.stringify(audit).includes(secret));
  } finally {
    await db.dropDatabase();
    await client.close();
  }
});
