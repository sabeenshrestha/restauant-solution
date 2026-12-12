import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import { retryFeedbackNotification } from '../src/server/feedback-inbox.mjs';
import { newFeedbackJob } from '../src/server/feedback-notifications.mjs';

test('feedback retries write only an active venue and preserve inactive cases and jobs', {
  skip: !process.env.STAFF_TEST_MONGO_URI,
}, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`feedback_retry_venue_${new ObjectId().toHexString()}`);
  const now = new Date();
  const venues = db.collection('venues');
  const cases = db.collection('feedbackCases');
  const jobs = db.collection('jobs');
  const keys = db.collection('operationKeys');
  const createVenue = async (publicId, active) => {
    const { insertedId: venueId } = await venues.insertOne({ publicId, name: publicId, ...active });
    const { insertedId: staffId } = await db.collection('staffIdentities').insertOne({
      identityIssuer: 'fixture', identitySubject: publicId,
    });
    const { insertedId: membershipId } = await db.collection('memberships').insertOne({
      staffId, venueId, role: 'manager', active: true,
    });
    const caseId = new ObjectId();
    const reference = `FB-${caseId.toHexString().toUpperCase()}`;
    await cases.insertOne({ _id: caseId, venueId, reference, state: 'open', emailState: 'failed' });
    const job = { ...newFeedbackJob(venueId, caseId, now), state: 'failed' };
    await jobs.insertOne(job);
    return { venueId, membershipId, caseId, reference, job, identity: { issuer: 'fixture', subject: publicId } };
  };
  try {
    // Legacy active venues can lack the flag; explicitly inactive venues must deny retries.
    const active = await createVenue('active-venue', {});
    const inactive = await createVenue('inactive-venue', { active: false });
    const key = randomUUID();
    const retry = () => retryFeedbackNotification(db, active.identity, 'active-venue', active.reference, key, now);
    assert.deepEqual(await retry(), { accepted: true });
    assert.deepEqual(await retry(), { accepted: true });
    assert.equal((await venues.findOne({ _id: active.venueId })).feedbackRetrySequence, 1);
    assert.equal((await cases.findOne({ _id: active.caseId })).emailState, 'queued');
    assert.equal((await jobs.findOne({ _id: active.job._id })).state, 'queued');
    assert.equal(await keys.countDocuments({ venueId: active.venueId }), 1, 'idempotent replay must not write again');

    await assert.rejects(
      retryFeedbackNotification(db, inactive.identity, 'inactive-venue', inactive.reference, randomUUID(), now),
      { status: 403 },
    );
    assert.equal((await venues.findOne({ _id: inactive.venueId })).feedbackRetrySequence, undefined);
    assert.equal((await db.collection('memberships').findOne({ _id: inactive.membershipId })).administrationSequence, undefined);
    assert.equal((await cases.findOne({ _id: inactive.caseId })).emailState, 'failed');
    assert.deepEqual(await jobs.findOne({ _id: inactive.job._id }), inactive.job);
    assert.equal(await keys.countDocuments({ venueId: inactive.venueId }), 0);
  } finally {
    await db.dropDatabase();
    await client.close();
  }
});
