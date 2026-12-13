import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import { runFeedbackCron } from '../src/server/feedback-cron.mjs';
import { newFeedbackJob } from '../src/server/feedback-notifications.mjs';

const secret = 'synthetic-scheduler-fixture-for-tests-only';
const url = 'https://staff.example.test/api/internal/feedback-email';
const request = (key = secret, method = 'GET') => new Request(url, {
  method,
  headers: key ? { Authorization: `Bearer ${key}` } : {},
});
const enabled = {
  CRON_SECRET: secret, FEEDBACK_EMAIL_ENABLED: 'true', STAFF_APP_URL: 'https://staff.example.test',
  FEEDBACK_EMAIL_FROM: 'robot@example.test', RESEND_API_KEY: 'synthetic',
};

test('feedback scheduler denies unauthorized calls before touching the database or sender', async () => {
  let opened = 0;
  const database = async () => { opened++; };
  const sender = () => assert.fail('sender should not be created');
  for (const [incoming, env, status] of [
    [request(secret, 'HEAD'), enabled, 405],
    [request(), {}, 404],
    [request('short'), { ...enabled, CRON_SECRET: 'short' }, 404],
    [request(null), enabled, 404],
    [request('wrong'), enabled, 404],
    [request('x'.repeat(secret.length)), enabled, 404],
    [request(), { CRON_SECRET: secret }, 204],
    [request(), { CRON_SECRET: secret, FEEDBACK_EMAIL_ENABLED: 'true' }, 503],
  ]) {
    const result = await runFeedbackCron(incoming, { env, database, sender });
    assert.equal(result.status, status);
    assert.equal(result.headers.get('Cache-Control'), 'no-store');
    assert.equal(await result.text(), '');
  }
  assert.equal(opened, 0);
  const fault = await runFeedbackCron(request(), { env: enabled, sender, database: async () => {
    throw new Error('synthetic private diagnostic');
  } });
  assert.equal(fault.status, 503);
  assert.equal(await fault.text(), '');
});

test('authenticated scheduler drains bounded queued mail and ignores future jobs', {
  skip: !process.env.STAFF_TEST_MONGO_URI,
}, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`feedback_cron_${new ObjectId().toHexString()}`);
  const venueId = new ObjectId();
  const sent = new Map();
  const opts = { env: enabled, database: async () => db, sender: key => {
    assert.equal(key, 'synthetic');
    return async (message, idempotency) => {
      assert.ok(!sent.has(idempotency));
      sent.set(idempotency, message.text);
      return { ok: true };
    };
  } };
  try {
    await db.collection('venues').insertOne({ _id: venueId, publicId: 'pilot.v2', feedbackRecipient: 'manager@example.test' });
    for (let n = 0; n < 5; n++) {
      const caseId = new ObjectId();
      await db.collection('feedbackCases').insertOne({ _id: caseId, venueId, reference: `FB-${String(n).padStart(24, "0")}`,
        state: 'open', emailState: 'queued', sensitive: { message: 'Never mail this.' } });
      await db.collection('jobs').insertOne(newFeedbackJob(venueId, caseId, new Date(n < 4 ? n : Date.now() + 60_000)));
    }
    let ticks = 0;
    const stopped = await runFeedbackCron(request(), { ...opts, clock: () => ticks++ === 0 ? 0 : 21_000 });
    assert.deepEqual(await stopped.json(), { processed: 0 });
    const run = async () => {
      const result = await runFeedbackCron(request(), opts);
      assert.equal(result.status, 200);
      return result.json();
    };
    assert.deepEqual(await run(), { processed: 3 });
    assert.deepEqual(await run(), { processed: 1 });
    assert.deepEqual(await run(), { processed: 0 });
    assert.equal(sent.size, 4);
    assert.ok([...sent.values()].every(text => text.includes('/staff/venues/pilot.v2/') && !text.includes('Never mail this.')));
    assert.equal(await db.collection('feedbackCases').countDocuments({ emailState: 'sent' }), 4);
    assert.equal(await db.collection('jobs').countDocuments({ state: 'queued' }), 1);
  } finally {
    await db.dropDatabase();
    await client.close();
  }
});
