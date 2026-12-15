import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import { readFeedbackInbox } from '../src/server/feedback-inbox.mjs';
import { updateFeedbackCase } from '../src/server/feedback-case-workflow.mjs';
import { feedbackClosureConfigured } from '../src/server/feedback-erasure-ledger.mjs';

const ref = 'FB-000000000000000000000001';
const summary = 'The kitchen reviewed serving temperatures and adjusted its checks.';
const close = { kind: 'close', summary, confirmed: true };

test('privacy closure config defaults off and rejects summaries with common identifiers before reaching storage', async () => {
  assert.equal(feedbackClosureConfigured({}), false);
  assert.equal(feedbackClosureConfigured({ FEEDBACK_ERASURE_LEDGER_URI: 'mongodb://separate.example.invalid' }), false);
  assert.equal(feedbackClosureConfigured({ FEEDBACK_ERASURE_LEDGER_URI: 'mongodb://separate.example.invalid', FEEDBACK_ERASURE_LEDGER_VERIFIED: 'true' }), true);
  await assert.rejects(updateFeedbackCase(null, null, 'bistro', ref, 0, close), { status: 503 });
  for (const text of ['Write to guest@example.invalid about the soup.', 'Call 0412 345 678 for the complaint.',
    'The dish for Table 12 was cold.', 'Review order #ORD-8821 in the app.']) {
    await assert.rejects(updateFeedbackCase(null, null, 'bistro', ref, 0,
      { ...close, summary: text }, () => {}), { status: 400 });
  }
  await assert.rejects(updateFeedbackCase(null, null, 'bistro', ref, 0,
    { ...close, confirmed: false }, () => {}), { status: 400 });
});

test('scoped assignment, metadata filtering, interrupted closure recovery and live erasure', { skip: !process.env.STAFF_TEST_MONGO_URI }, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`case_workflow_${new ObjectId().toHexString()}`);
  const venueId = new ObjectId(), otherVenue = new ObjectId(), caseId = new ObjectId();
  const at = new Date('2026-12-15T01:00:00Z');
  const now = new Date('2026-12-15T02:00:00Z');
  const text = 'Synthetic contact Full Name, example@fixture.invalid and Order H123';
  async function staff(subject, role, venue = venueId, extra = {}) {
    const { insertedId: staffId } = await db.collection('staffIdentities').insertOne({ identityIssuer: 'qa', identitySubject: subject, displayName: subject });
    const { insertedId: membershipId } = await db.collection('memberships').insertOne({ venueId: venue, staffId, role,
      active: true, version: 2, ...extra });
    return { identity: { issuer: 'qa', subject }, membershipId, staffId };
  }
  try {
    await db.collection('venues').insertMany([{ _id: venueId, publicId: 'bistro', name: 'QA Venue', timeZone: 'Australia/Sydney' },
      { _id: otherVenue, publicId: 'other', name: 'Other Venue' }]);
    const manager = await staff('First manager', 'manager');
    const lead = await staff('Second manager', 'super_admin');
    const runner = await staff('Runner', 'runner');
    const outsider = await staff('Outside manager', 'manager', otherVenue);
    const pending = await staff('Pending manager', 'manager', venueId, { pending: true });
    await db.collection('feedbackCases').insertOne({ _id: caseId, venueId, reference: ref, state: 'new', emailState: 'queued',
      receivedAt: at, category: 'suggestion', sensitive: {
        message: text, contactEmail: 'example@fixture.invalid', tableLabel: 'Table 12', orderReference: 'H123',
      } });
    await db.collection('feedbackCases').insertMany(Array.from({ length: 51 }, (_, i) => ({
      venueId, reference: `FB-${(i+10).toString(16).padStart(24, '0').toUpperCase()}`, state: 'resolved', emailState: 'sent',
      category: 'compliment', receivedAt: new Date(at.getTime() + i+100), summary: 'Synthetic closed case',
    })));
    const update = (actor, v, body, ledger) => updateFeedbackCase(db, actor, 'bistro', ref, v, body, ledger, now);
    const read = (actor, reference = '', options) => readFeedbackInbox(db, actor, 'bistro', reference, options);
    const select = person => ({ kind: 'assign', assigneeId: person.membershipId.toHexString(), assigneeVersion: 2 });
    assert.equal((await read(manager.identity)).cases.length, 50);
    const stateFiltered = (await read(manager.identity, '', { state: 'new' })).cases;
    assert.equal(stateFiltered.length, 1);
    assert.equal(stateFiltered[0].reference, ref);
    assert.equal('message' in stateFiltered[0], false);
    const before = await read(manager.identity, ref);
    assert.equal(before.cases[0].message, text);
    assert.equal(before.cases[0].contactEmail, undefined);
    assert.deepEqual(before.assignees.map(x => x.name), ['First manager', 'Second manager']);
    await assert.rejects(read(runner.identity, ref), { status: 403 });
    await assert.rejects(read(pending.identity, ref), { status: 403 });
    await assert.rejects(update(outsider.identity, 0, select(lead)), { status: 403 });
    await assert.rejects(update(manager.identity, 0, select(runner)), { status: 409 });
    assert.deepEqual(await update(manager.identity, 0, select(lead)), { state: 'assigned', caseVersion: 1 });
    await assert.rejects(update(manager.identity, 0, select(manager)), { status: 409 });
    assert.equal((await read(manager.identity, ref)).cases[0].assignee, 'Second manager');

    await assert.rejects(update(manager.identity, 1, close, () => { throw Error('ledger unavailable'); }), { status: 503 });
    const withheld = (await read(manager.identity, ref)).cases[0];
    assert.equal(withheld.state, 'closing');
    assert.equal('message' in withheld, false);
    assert.equal('tableLabel' in withheld, false);
    assert.equal((await db.collection('feedbackCases').findOne({ _id: caseId })).sensitive.contactEmail, 'example@fixture.invalid');
    await assert.rejects(update(manager.identity, 2, select(lead)), { status: 409 });

    const markers = [];
    assert.deepEqual(await update(lead.identity, 2, { kind: 'resume' }, marker => markers.push(marker)),
      { state: 'resolved', caseVersion: 3 });
    assert.deepEqual(markers, [{ venueId, caseId, resolvedAt: now }]);
    const stored = await db.collection('feedbackCases').findOne({ _id: caseId });
    assert.equal(stored.sensitive, undefined);
    assert.equal(stored.pendingClosure, undefined);
    assert.equal(stored.summary, summary);
    const after = (await read(manager.identity, ref)).cases[0];
    assert.equal(after.message, summary);
    assert.equal(after.resolvedBy, 'Second manager');
    assert.equal(after.tableLabel, undefined);
    assert.equal(after.orderReference, undefined);
    await assert.rejects(update(manager.identity, 3, select(manager)), { status: 409 });
    const audit = await db.collection('auditEvents').find({ resourceId: caseId }).toArray();
    assert.equal(audit.length, 2);
    assert.equal(JSON.stringify(audit).includes('example@fixture.invalid'), false);
    assert.equal(JSON.stringify(audit).includes(summary), false);
  } finally {
    try { await db.dropDatabase(); } finally { await client.close(); }
  }
});
