import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import { readFeedbackQueueHealth, runFeedbackCron } from '../src/server/feedback-cron.mjs';
import { ensureFeedbackIndexes } from '../scripts/feedback-index.mjs';
import { newFeedbackJob } from '../src/server/feedback-notifications.mjs';

const secret = 'synthetic-scheduler-fixture-for-tests-only';
const url = 'https://staff.example.test/api/internal/feedback-email';
const request = (key = secret, method = 'GET') => new Request(url, {
  method,
  headers: key ? { Authorization: `Bearer ${key}` } : {},
});
const healthSecret = 'different-synthetic-health-fixture-for-tests-only';
const enabled = {
  FEEDBACK_QUEUE_HEALTH_SECRET: healthSecret,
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
  const pauses = [];
  const opts = { env: enabled, pause: async ms => { pauses.push(ms); }, database: async () => db, sender: key => {
    assert.equal(key, 'synthetic');
    return async (message, idempotency) => {
      assert.ok(!sent.has(idempotency));
      sent.set(idempotency, message.text);
      return { ok: true };
    };
  } };
  try {
    await ensureFeedbackIndexes(db);
    await db.collection('venues').insertOne({ _id: venueId, publicId: 'pilot.v2', feedbackRecipient: 'manager@example.test' });
    for (let n = 0; n < 25; n++) {
      const caseId = new ObjectId();
      await db.collection('feedbackCases').insertOne({ _id: caseId, venueId, reference: `FB-${String(n).padStart(24, "0")}`,
        state: 'open', emailState: 'queued', sensitive: { message: 'Never mail this.' } });
      await db.collection('jobs').insertOne(newFeedbackJob(venueId, caseId, new Date(n < 24 ? n : Date.now() + 60_000)));
    }
    let ticks = 0;
    const stopped = await runFeedbackCron(request(), { ...opts, clock: () => ticks++ === 0 ? 0 : 36_000 });
    assert.deepEqual(await stopped.json(), { processed: 0 });
    let throttleAttempts = 0;
    const throttled = await runFeedbackCron(request(), { ...opts, sender: () => async () => {
      throttleAttempts++;
      return { code: 'provider_rate_limited', uncertain: false };
    } });
    assert.deepEqual(await throttled.json(), { processed: 1 });
    assert.equal(throttleAttempts, 1);
    const failed = await db.collection('jobs').findOne({ state: 'failed' });
    assert.equal(failed.lastErrorCode, 'provider_rate_limited');
    // Mimic the existing Manager retry, without changing that workflow.
    await db.collection('jobs').updateOne({ _id: failed._id }, { $set: { state: 'queued' } });
    const run = async () => {
      const result = await runFeedbackCron(request(), opts);
      assert.equal(result.status, 200);
      return result.json();
    };
    assert.deepEqual(await run(), { processed: 20 });
    assert.deepEqual(await run(), { processed: 4 });
    assert.ok(pauses.length >= 22);
    assert.ok(pauses.every(ms => ms >= 300));
    assert.deepEqual(await run(), { processed: 0 });
    assert.equal(sent.size, 24);
    assert.ok([...sent.values()].every(text => text.includes('/staff/venues/pilot.v2/') && !text.includes('Never mail this.')));
    assert.equal(await db.collection('feedbackCases').countDocuments({ emailState: 'sent' }), 24);
    assert.equal(await db.collection('jobs').countDocuments({ state: 'queued' }), 1);
  } finally {
    await db.dropDatabase();
    await client.close();
  }
});


test('independent queue monitor uses a different secret and does not expose database errors', async () => {
  const database = () => { throw new Error('private synthetic database diagnostic'); };
  assert.equal((await readFeedbackQueueHealth(request(), { env: enabled, database })).status, 404);
  const off = await readFeedbackQueueHealth(request(healthSecret), {
    env: { FEEDBACK_QUEUE_HEALTH_SECRET: healthSecret }, database,
  });
  assert.equal(off.status, 204);
  for (const CRON_SECRET of [undefined, 'short', ' '.repeat(40), 'ok-but-contains-a-space in-this-secret']) {
    let opened = false;
    const invalid = await readFeedbackQueueHealth(request(healthSecret), {
      env: { ...enabled, CRON_SECRET },
      database: async () => {
        opened = true;
        return { collection: () => ({ findOne: async () => null }) };
      },
    });
    assert.equal(invalid.status, 503);
    assert.deepEqual(await invalid.json(), { status: 'unavailable' });
    assert.equal(opened, false);
  }
  const failed = await readFeedbackQueueHealth(request(healthSecret), { env: enabled, database });
  assert.equal(failed.status, 503);
  assert.equal(failed.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await failed.json(), { status: 'unavailable' });
});

test('monitor signals old queued or abandoned work and recovers without changing any job', {
  skip: !process.env.STAFF_TEST_MONGO_URI,
}, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`feedback_health_${new ObjectId().toHexString()}`);
  const at = new Date('2026-12-13T00:00:00Z');
  const offset = minutes => new Date(at.getTime() + minutes * 60_000);
  const jobs = db.collection('jobs');
  const health = async (status, expected) => {
    const result = await readFeedbackQueueHealth(request(healthSecret), {
      env: enabled, database: async () => db, now: () => at,
    });
    assert.equal(result.status, status);
    assert.deepEqual(await result.json(), { status: expected });
  };
  try {
    await ensureFeedbackIndexes(db);
    await jobs.insertMany([
      { _id: 'recent', kind: 'feedback-email', state: 'queued', dueAt: offset(-9) },
      { _id: 'future', kind: 'feedback-email', state: 'queued', dueAt: offset(1) },
      { _id: 'active', kind: 'feedback-email', state: 'leased', dueAt: offset(-30), leaseUntil: offset(1) },
      { _id: 'other', kind: 'unrelated-job', state: 'queued', dueAt: offset(-60) },
      { _id: 'done', kind: 'feedback-email', state: 'sent', dueAt: offset(-60) },
    ]);
    await health(200, 'ok');
    await jobs.updateOne({ _id: 'recent' }, { $set: { dueAt: offset(-10) } });
    await health(503, 'backlog');
    assert.equal((await jobs.findOne({ _id: 'recent' })).state, 'queued');
    await jobs.updateOne({ _id: 'recent' }, { $set: { state: 'sent' } });
    await jobs.updateOne({ _id: 'active' }, { $set: { leaseUntil: offset(-10) } });
    await health(503, 'backlog');
    await jobs.updateOne({ _id: 'active' }, { $set: { state: 'sent' } });
    await health(200, 'ok');
  } finally {
    await db.dropDatabase();
    await client.close();
  }
});

test('scheduler and authenticated health report safe incident signals without sending mail', async t => {
  const lines = [];
  t.mock.method(console, 'warn', line => lines.push(line));
  const database = async () => { throw new Error('private diagnostic'); };
  const sender = () => assert.fail('no sender');
  assert.equal((await runFeedbackCron(request('wrong'), { env: enabled, database, sender })).status, 404);
  assert.equal((await runFeedbackCron(request(), { env: enabled, database, sender })).status, 503);
  assert.equal((await readFeedbackQueueHealth(request(healthSecret), { env: enabled, database })).status, 503);
  assert.equal((await readFeedbackQueueHealth(request(healthSecret), {
    env: { ...enabled, FEEDBACK_EMAIL_ENABLED: 'false' }, database,
  })).status, 204);
  assert.deepEqual(lines.map(line => JSON.parse(line).kind), ['feedback_scheduler_denied',
    'feedback_scheduler_failure', 'feedback_scheduler_failure', 'feedback_queue_disabled']);
  for (const line of lines) {
    assert.equal(line.includes(secret), false);
    assert.equal(line.includes(healthSecret), false);
    assert.equal(line.includes('private diagnostic'), false);
  }
});
