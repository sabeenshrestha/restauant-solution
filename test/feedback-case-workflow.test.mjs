import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import { readFeedbackInbox } from '../src/server/feedback-inbox.mjs';
import { revealFeedbackContact, updateFeedbackCase } from '../src/server/feedback-case-workflow.mjs';
import { feedbackContactQaEnabled } from '../src/server/feedback-contact-qa.mjs';
import { feedbackClosureConfigured } from '../src/server/feedback-erasure-ledger.mjs';

const ref = 'FB-000000000000000000000001';
const summary = 'The kitchen reviewed serving temperatures and adjusted its checks.';
const qaEnv = { VERCEL_ENV: 'preview', FEEDBACK_CONTACT_QA_ENABLED: 'true', FEEDBACK_CONTACT_QA_VENUE: 'bistro',
  FEEDBACK_ERASURE_LEDGER_VERIFIED: 'true', FEEDBACK_ERASURE_LEDGER_URI: 'mongodb://ledger.example.invalid' };
const close = { kind: 'close', summary, confirmed: true };

test('privacy closure config defaults off and rejects summaries with common identifiers before reaching storage', async () => {
  assert.equal(feedbackContactQaEnabled('bistro', {}), false);
  assert.equal(feedbackContactQaEnabled('bistro', qaEnv), true);
  assert.equal(feedbackContactQaEnabled('other', qaEnv), false);
  assert.equal(feedbackContactQaEnabled('bistro', { ...qaEnv, VERCEL_ENV: 'production' }), false);
  assert.equal(feedbackContactQaEnabled('bistro', { ...qaEnv, FEEDBACK_ERASURE_LEDGER_VERIFIED: 'false' }), false);
  for (const env of [
    { ...qaEnv, FEEDBACK_CONTACT_QA_ENABLED: 'false' },
    { ...qaEnv, FEEDBACK_CONTACT_QA_VENUE: '' },
    { ...qaEnv, FEEDBACK_ERASURE_LEDGER_URI: '' },
    { ...qaEnv, FEEDBACK_ERASURE_LEDGER_URI: 'https://ledger.example.invalid' },
    { ...qaEnv, VERCEL_ENV: 'development' },
  ]) {
    assert.equal(feedbackContactQaEnabled('bistro', env), false);
    await assert.rejects(revealFeedbackContact(null, null, 'bistro', ref, 0, new Date(), env), { status: 404 });
    await assert.rejects(updateFeedbackCase(null, null, 'bistro', ref, 0,
      { kind: 'follow_up', outcome: 'attempted' }, undefined, new Date(), env), { status: 404 });
  }
  await assert.rejects(revealFeedbackContact(null, null, 'bistro', ref, 0, new Date(), {}), { status: 404 });
  await assert.rejects(revealFeedbackContact(null, null, 'bistro', ref, -1), { status: 400 });
  await assert.rejects(updateFeedbackCase(null, null, 'bistro', ref, 0, { kind: 'follow_up', outcome: 'attempted' }), { status: 404 });
  await assert.rejects(updateFeedbackCase(null, null, 'bistro', ref, 0, { kind: 'follow_up', outcome: 'attempted', note: 'No free text' }), { status: 400 });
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

test('contact and follow-up are role scoped, versioned, redacted on closure and excluded from list/audit', {
  skip: !process.env.STAFF_TEST_MONGO_URI,
}, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`case_contact_${new ObjectId().toHexString()}`);
  const venueId = new ObjectId(), other = new ObjectId(), caseId = new ObjectId(), legacyId = new ObjectId();
  const at = new Date('2026-12-15T02:00:00Z'), email = 'sensitive-canary@example.invalid';
  const guestMessage = 'Guest text canary and identifying details.';
  const legacy = 'FB-000000000000000000000002';
  const followUp = { kind: 'follow_up', outcome: 'attempted' };
  async function staff(subject, role, venue = venueId, extra = {}) {
    const { insertedId: staffId } = await db.collection('staffIdentities')
      .insertOne({ identityIssuer: 'qa', identitySubject: subject, displayName: subject });
    const { insertedId: membershipId } = await db.collection('memberships')
      .insertOne({ venueId: venue, staffId, role, active: true, version: 1, ...extra });
    return { identity: { issuer: 'qa', subject }, membershipId, staffId };
  }
  try {
    await db.collection('venues').insertMany([
      { _id: venueId, publicId: 'bistro', name: 'Synthetic Bistro' },
      { _id: other, publicId: 'elsewhere', name: 'Other test venue' },
    ]);
    const manager = await staff('Manager', 'manager');
    const admin = await staff('Admin', 'super_admin');
    const denied = [await staff('Cook', 'cook'), await staff('Runner', 'runner'),
      await staff('Outside manager', 'manager', other), await staff('Pending manager', 'manager', venueId, { pending: true }),
      await staff('Inactive manager', 'manager', venueId, { active: false })];
    await db.collection('feedbackCases').insertMany([
      { _id: caseId, venueId, reference: ref, category: 'suggestion', state: 'new', receivedAt: at,
        emailState: 'failed', sensitive: { message: guestMessage, contactEmail: email, contactConsent: true } },
      { _id: legacyId, venueId, reference: legacy, category: 'compliment', state: 'new', receivedAt: at,
        sensitive: { message: 'Legacy report.', contactEmail: 'legacy@example.invalid' } },
    ]);
    const reveal = (actor, revision, reference = ref, env = qaEnv) =>
      revealFeedbackContact(db, actor, 'bistro', reference, revision, at, env);
    const edit = (actor, rev, body, ledger) => updateFeedbackCase(db, actor, 'bistro', ref, rev, body, ledger, at, qaEnv);
    const read = (reference = '', options = {}) => readFeedbackInbox(db, manager.identity, 'bistro', reference, { env: qaEnv, ...options });
    for (const actor of [...denied.map(row => row.identity), null]) {
      await assert.rejects(readFeedbackInbox(db, actor, 'bistro', ref, { env: qaEnv }), { status: 403 });
      await assert.rejects(reveal(actor, 0), { status: 403 });
      await assert.rejects(edit(actor, 0, followUp), { status: 403 });
    }
    await assert.rejects(reveal(manager.identity, 0, legacy), { status: 404 });
    for (const result of [await read(), await read('', { view: 'attention' })]) {
      const serialized = JSON.stringify(result);
      assert.doesNotMatch(serialized, /canary|contactAvailable|contactEmail|contactConsent|legacy@example/);
    }
    assert.equal((await read(legacy)).cases[0].contactAvailable, undefined);
    // Legacy/imported records may contain malformed, non-synthetic or missing addresses even with consent.
    for (const [index, sensitive] of [
      { contactConsent: true },
      { contactConsent: true, contactEmail: 123 },
      { contactConsent: true, contactEmail: 'not-an-email' },
      { contactConsent: true, contactEmail: 'guest@example.org' },
      { contactConsent: true, contactEmail: `${'a'.repeat(255)}@example.invalid` },
      { contactConsent: false, contactEmail: email },
      { contactConsent: 'true', contactEmail: email },
    ].entries()) {
      const invalidRef = `FB-${(10 + index).toString(16).padStart(24, '0').toUpperCase()}`;
      await db.collection('feedbackCases').insertOne({
        venueId, reference: invalidRef, state: 'new', receivedAt: at, category: 'suggestion',
        sensitive: { ...sensitive, latestFollowUp: { outcome: 'attempted', at } },
      });
      const detail = (await read(invalidRef)).cases[0];
      for (const field of ['contactAvailable', 'latestFollowUp', 'contactEmail', 'contactConsent'])
        assert.equal(field in detail, false);
      await assert.rejects(reveal(manager.identity, 0, invalidRef), { status: 404 });
      await assert.rejects(updateFeedbackCase(db, manager.identity, 'bistro', invalidRef, 0,
        followUp, undefined, at, qaEnv), { status: 404 });
    }
    const open = (await read(ref)).cases[0];
    assert.equal(open.contactAvailable, true);
    assert.equal(open.contactEmail, undefined);
    assert.doesNotMatch(JSON.stringify(open), /sensitive-canary@example\.invalid|contactEmail|contactConsent/);
    assert.equal((await read(ref, { env: {} })).cases[0].contactAvailable, undefined);
    await assert.rejects(reveal(manager.identity, 0, ref, { ...qaEnv, VERCEL_ENV: 'production' }), { status: 404 });
    assert.deepEqual(await reveal(manager.identity, 0), { email });
    assert.deepEqual(await reveal(admin.identity, 0), { email });
    assert.deepEqual(await edit(manager.identity, 0, followUp), { state: 'new', caseVersion: 1 });
    assert.deepEqual((await read(ref)).cases[0].latestFollowUp, { outcome: 'attempted', at: at.toISOString() });
    await assert.rejects(reveal(admin.identity, 0), { status: 409 });
    await assert.rejects(edit(admin.identity, 0, followUp), { status: 409 });

    await edit(manager.identity, 1, { kind: 'assign', assigneeId: manager.membershipId.toHexString(), assigneeVersion: 1 });
    await assert.rejects(edit(manager.identity, 2, close, () => { throw Error('test interruption'); }), { status: 503 });
    await assert.rejects(reveal(admin.identity, 3), { status: 404 });
    await assert.rejects(edit(admin.identity, 3, followUp), { status: 404 });
    const closing = (await read(ref)).cases[0];
    assert.equal(closing.state, 'closing');
    for (const field of ['message', 'contactAvailable', 'latestFollowUp']) assert.equal(field in closing, false);
    assert.deepEqual(await edit(manager.identity, 3, { kind: 'resume' }, () => {}), { state: 'resolved', caseVersion: 4 });
    await assert.rejects(reveal(manager.identity, 4), { status: 404 });
    assert.equal((await db.collection('feedbackCases').findOne({ _id: caseId })).sensitive, undefined);
    const closed = (await read(ref)).cases[0];
    assert.equal(closed.message, summary);
    assert.equal(closed.contactAvailable, undefined);
    assert.equal(closed.latestFollowUp, undefined);
    const audit = await db.collection('auditEvents').find({ resourceId: caseId }).toArray();
    assert.equal(audit.filter(row => row.action === 'feedback-contact-revealed').length, 2);
    assert.deepEqual(audit.find(row => row.action === 'feedback-follow-up-recorded')?.safeChange,
      { previousVersion: 0, version: 1, outcome: 'attempted' });
    assert.doesNotMatch(JSON.stringify(audit), /sensitive-canary|Guest text canary|example\\.invalid|contactEmail|contactConsent/);
    await db.collection('venues').updateOne({ _id: venueId }, { $set: { active: false } });
    await assert.rejects(reveal(manager.identity, 4), { status: 403 });
  } finally {
    try { await db.dropDatabase(); } finally { await client.close(); }
  }
});
