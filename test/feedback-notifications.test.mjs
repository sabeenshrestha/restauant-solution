import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import { feedbackReturn } from '../src/server/staff-return.ts';
import { ensureFeedbackIndexes } from '../scripts/feedback-index.mjs';
import { issueFeedbackQr, submitFeedback } from '../src/server/feedback.mjs';
import { readFeedbackInbox, retryFeedbackNotification, sendPreviewFeedbackNotification } from '../src/server/feedback-inbox.mjs';
import { newFeedbackJob, notificationConfig, processFeedbackNotification, previewFeedbackRecipient, resendFeedback } from '../src/server/feedback-notifications.mjs';

test('feedback email defaults off and maps provider results without exposing their bodies', async () => {
  assert.equal(notificationConfig({}), null);
  assert.throws(() => notificationConfig({ FEEDBACK_EMAIL_ENABLED: 'true' }));
  const config = notificationConfig({ FEEDBACK_EMAIL_ENABLED: 'true', RESEND_API_KEY: 'synthetic',
    FEEDBACK_EMAIL_FROM: 'qa@example.test', STAFF_APP_URL: 'https://app.example.test' });
  assert.equal(config.origin, 'https://app.example.test');
  const results = [Response.json({ id: 'fake' }), Response.json({ secret: 'private' }, { status: 500 }),
    Response.json({ secret: 'private' }, { status: 422 }), Response.json({ secret: 'private' }, { status: 429 }),
    Response.json({ secret: 'private' }, { status: 409 })];
  const send = resendFeedback('synthetic', async (url, options) => {
    assert.equal(url, 'https://api.resend.com/emails');
    assert.equal(options.headers['Idempotency-Key'], 'test-key');
    assert.equal(options.redirect, 'error');
    return results.shift();
  });
  const message = { to: ['company@example.test'] };
  assert.deepEqual(await send(message, 'test-key'), { ok: true });
  assert.deepEqual(await send(message, 'test-key'), { uncertain: true, code: 'provider_unconfirmed' });
  assert.deepEqual(await send(message, 'test-key'), { uncertain: false, code: 'provider_rejected' });
  assert.deepEqual(await send(message, 'test-key'), { uncertain: false, code: 'provider_rate_limited' });
  assert.deepEqual(await send(message, 'test-key'), { uncertain: true, code: 'provider_unconfirmed' });
});

test('case and outbox are atomic; staff see retained failures and retry safely without mailing guest details', {
  skip: !process.env.STAFF_TEST_MONGO_URI,
}, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`fb02_${new ObjectId().toHexString()}`);
  const first = new ObjectId(), other = new ObjectId();
  const origin = 'https://app.example.test', company = 'venue@example.test', guest = 'guest@example.test';
  const now = new Date();
  const later = minutes => new Date(now.getTime() + minutes * 60000);
  const payload = { category: 'food_complaint', message: 'Private guest text.', contactEmail: guest, contactConsent: true,
    tableLabel: 'Upstairs T12', orderReference: 'TEST-123' };
  const env = { VERCEL_ENV: 'preview', FEEDBACK_QA_VENUE: 'pilot.v2', FEEDBACK_CONTACT_QA_ENABLED: 'true', FEEDBACK_CONTACT_QA_VENUE: 'pilot.v2',
    FEEDBACK_ERASURE_LEDGER_VERIFIED: 'true', FEEDBACK_ERASURE_LEDGER_URI: 'mongodb://ledger.example.invalid' };
  const submit = (token, key, input, at) => submitFeedback(db, token, key, input, at, env);
  async function staff(subject, role, venueId) {
    const { insertedId: staffId } = await db.collection('staffIdentities').insertOne({ identityIssuer: 'test', identitySubject: subject });
    await db.collection('memberships').insertOne({ venueId, staffId, role, active: true });
    return { issuer: 'test', subject };
  }
  const calls = [];
  let outcome = { uncertain: true, code: 'provider_unconfirmed' };
  const sender = { from: 'qa@example.test', origin, send: async (msg, key) => {
    calls.push({ msg, key });
    return outcome;
  } };
  try {
    await ensureFeedbackIndexes(db);
    await db.collection('venues').insertMany([{ _id: first, name: 'QA Bistro', publicId: 'pilot.v2', feedbackRecipient: company },
      { _id: other, name: 'Different venue', publicId: 'other' }]);
    const admin = await staff('admin', 'super_admin', first);
    const manager = await staff('manager', 'manager', first);
    const runner = await staff('runner', 'runner', first);
    const cook = await staff('cook', 'cook', first);
    const outsider = await staff('outsider', 'manager', other);
    const qr = await issueFeedbackQr(db, admin, 'pilot.v2', 0, origin);
    const token = new URL(qr.url).pathname.split('/').at(-1);

    // Force the outbox insert to conflict; the associated case must not survive the aborted transaction.
    const { createHash } = await import('node:crypto');
    const blockedKey = randomUUID();
    const blockedId = new ObjectId(createHash('sha256').update(`${first.toHexString()}:${blockedKey}`).digest('hex').slice(0, 24));
    const collision = newFeedbackJob(first, blockedId, now);
    await db.collection('jobs').insertOne({ ...collision, state: 'failed' });
    await assert.rejects(submit(token, blockedKey, payload, now), { code: 11000 });
    assert.equal(await db.collection('feedbackCases').countDocuments({ _id: blockedId }), 0);
    await db.collection('jobs').deleteOne({ _id: collision._id });

    const key = randomUUID();
    const submitted = await submit(token, key, payload, now);
    assert.deepEqual(await submit(token, key, payload, now), submitted);
    assert.match(submitted.reference, /^FB-[A-F0-9]{24}$/);
    assert.equal(await db.collection('jobs').countDocuments({ venueId: first }), 1);
    for (const forbidden of [null, runner, cook, outsider]) {
      await assert.rejects(readFeedbackInbox(db, forbidden, 'pilot.v2'), { status: 403 });
      await assert.rejects(retryFeedbackNotification(db, forbidden, 'pilot.v2', submitted.reference, randomUUID(), now), { status: 403 });
    }
    assert.deepEqual((await readFeedbackInbox(db, outsider, 'other', submitted.reference)).cases, []);
    const before = (await readFeedbackInbox(db, manager, 'pilot.v2', submitted.reference.toLowerCase())).cases[0];
    assert.equal(before.message, payload.message);
    const summary = (await readFeedbackInbox(db, manager, 'pilot.v2')).cases[0];
    assert.equal(summary.reference, submitted.reference);
    for (const key of ['message', 'contactEmail', 'tableLabel', 'orderReference']) {
      assert.equal(Object.hasOwn(summary, key), false);
    }
    assert.equal(before.emailState, 'queued');
    assert.equal(before.contactEmail, undefined);
    assert.ok(!JSON.stringify(before).includes(company));

    const claims = await Promise.all([processFeedbackNotification(db, sender, now), processFeedbackNotification(db, sender, now)]);
    assert.equal(claims.filter(Boolean).length, 1);
    assert.equal(calls.length, 1);
    const link = new URL(calls[0].msg.text.split(' ').at(-1));
    assert.deepEqual(feedbackReturn(link.pathname + link.search), { path: link.pathname + link.search, venue: 'pilot.v2' });
    assert.equal((await readFeedbackInbox(db, admin, 'pilot.v2')).cases[0].emailState, 'failed');
    assert.equal(calls[0].msg.to[0], company);
    assert.ok(calls[0].msg.text.includes(`/management/feedback?reference=${submitted.reference}`));
    for (const value of [guest, payload.message, payload.tableLabel, payload.orderReference, token])
      assert.ok(!JSON.stringify(calls[0]).includes(value));

    const retry = randomUUID();
    await Promise.all([
      retryFeedbackNotification(db, manager, 'pilot.v2', submitted.reference, retry, later(1)),
      retryFeedbackNotification(db, manager, 'pilot.v2', submitted.reference, retry, later(1)),
    ]);
    outcome = { ok: true };
    await processFeedbackNotification(db, sender, later(1));
    assert.deepEqual(calls[1], calls[0], 'uncertain delivery must replay the exact same provider key and payload');
    assert.equal((await readFeedbackInbox(db, admin, 'pilot.v2')).cases[0].emailState, 'sent');
    assert.deepEqual(await retryFeedbackNotification(db, manager, 'pilot.v2', submitted.reference, retry, later(2)), { accepted: true });
    assert.equal(await processFeedbackNotification(db, sender, later(2)), false);
    assert.equal(calls.length, 2);

    outcome = { uncertain: true, code: 'provider_unconfirmed' };
    const second = await submit(token, randomUUID(), { ...payload, category: 'compliment' }, later(2));
    await processFeedbackNotification(db, sender, later(2));
    await assert.rejects(retryFeedbackNotification(db, manager, 'pilot.v2', second.reference, retry, later(2)), { status: 409 });
    await retryFeedbackNotification(db, manager, 'pilot.v2', second.reference, randomUUID(), later(1440));
    await processFeedbackNotification(db, sender, later(1440));
    assert.equal(calls.length, 3);
    assert.equal((await readFeedbackInbox(db, admin, 'pilot.v2', second.reference)).cases[0].emailState, 'needs_review');
    await assert.rejects(retryFeedbackNotification(db, manager, 'pilot.v2', second.reference, randomUUID(), later(1441)), { status: 409 });

    // Missing history must not re-queue a notification whose earlier outcome can't be established.
    const lost = await submit(token, randomUUID(), payload, later(1442));
    const missing = await db.collection('feedbackCases').findOne({ reference: lost.reference });
    await db.collection('jobs').deleteOne({ resourceId: missing._id });
    await db.collection('feedbackCases').updateOne({ _id: missing._id }, { $set: { emailState: 'failed' } });
    await assert.rejects(retryFeedbackNotification(db, manager, 'pilot.v2', lost.reference, randomUUID(), later(1443)), { status: 409 });

    const legacy = await submit(token, randomUUID(), payload, later(1442));
    const row = await db.collection('feedbackCases').findOne({ reference: legacy.reference });
    await db.collection('jobs').deleteOne({ resourceId: row._id });
    await db.collection('feedbackCases').updateOne({ _id: row._id }, { $set: { emailState: 'not_queued' } });
    await retryFeedbackNotification(db, manager, 'pilot.v2', legacy.reference, randomUUID(), later(1443));
    assert.equal(await db.collection('jobs').countDocuments({ resourceId: row._id }), 1);
  } finally {
    await db.dropDatabase();
    await client.close();
  }
});

test('attention view finds older unresolved failures, pages ties, and stays venue-scoped', {
  skip: !process.env.STAFF_TEST_MONGO_URI,
}, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`feedback_attention_${new ObjectId().toHexString()}`);
  const venueId = new ObjectId(), otherId = new ObjectId(), staffId = new ObjectId(), runnerId = new ObjectId();
  const manager = { issuer:'test', subject:'manager' }, runner = { issuer:'test', subject:'runner' };
  const reference = n => `FB-${n.toString(16).padStart(24,'0').toUpperCase()}`;
  const receivedAt = new Date('2026-12-12T00:00:00Z');
  const row = (n, fields = {}) => ({
    venueId, reference:reference(n), receivedAt, category:'suggestion', state:'new', emailState:'failed',
    sensitive:{message:'Synthetic fixture',contactEmail:'private@example.test'}, ...fields,
  });
  try {
    await ensureFeedbackIndexes(db);
    await db.collection('venues').insertMany([{_id:venueId,publicId:'pilot',name:'Pilot'},{_id:otherId,publicId:'other',name:'Other'}]);
    await db.collection('staffIdentities').insertMany([
      {_id:staffId,identityIssuer:'test',identitySubject:'manager'},
      {_id:runnerId,identityIssuer:'test',identitySubject:'runner'},
    ]);
    await db.collection('memberships').insertMany([
      {venueId,staffId,active:true,role:'manager'},
      {venueId,staffId:runnerId,active:true,role:'runner'},
    ]);
    await db.collection('feedbackCases').insertMany([
      ...Array.from({length:51}, (_,i) => row(i+1, {emailState:i===0 ? 'needs_review' : 'failed'})),
      ...Array.from({length:51}, (_,i) => row(200+i, {emailState:'sent',receivedAt:new Date(receivedAt.getTime()+1)})),
      row(301,{state:'resolved'}), row(302,{venueId:otherId}),
    ]);
    const latest = await readFeedbackInbox(db,manager,'pilot');
    assert.equal(latest.cases.length,50);
    assert.ok(latest.cases.every(item => item.emailState==='sent'));
    const page2 = await readFeedbackInbox(db,manager,'pilot','',{cursor:latest.nextCursor});
    const page3 = await readFeedbackInbox(db,manager,'pilot','',{cursor:page2.nextCursor});
    assert.equal(new Set([...latest.cases,...page2.cases,...page3.cases].map(item=>item.reference)).size,103);
    assert.equal(page3.nextCursor,null);
    await db.collection('feedbackCases').insertMany(Array.from({length:51},(_,i)=>row(400+i,{state:'closing'})));
    const closing = await readFeedbackInbox(db,manager,'pilot','',{state:'closing'});
    assert.equal(closing.cases.length,50);
    const tail = await readFeedbackInbox(db,manager,'pilot','',{state:'closing',cursor:closing.nextCursor});
    assert.deepEqual(tail.cases.map(item=>item.reference),[reference(400)]);
    await assert.rejects(readFeedbackInbox(db,manager,'pilot',reference(1),{cursor:latest.nextCursor}),{status:400});
    const first = await readFeedbackInbox(db,manager,'pilot','',{view:'attention'});
    assert.equal(first.cases.length,50);
    assert.ok(first.cases.every(item => !Object.hasOwn(item, 'message') && !Object.hasOwn(item, 'tableLabel') &&
      !Object.hasOwn(item, 'orderReference')));
    assert.equal(first.cases[0].reference,reference(51));
    assert.equal(first.cases.at(-1).reference,reference(2));
    assert.doesNotMatch(JSON.stringify(first),/private@example.test/);
    const older = await readFeedbackInbox(db,manager,'pilot','',{view:'attention',cursor:first.nextCursor});
    assert.deepEqual(older.cases.map(({reference,emailState})=>[reference,emailState]),[[reference(1),'needs_review']]);
    assert.equal(older.nextCursor,null);
    assert.equal((await readFeedbackInbox(db,manager,'pilot',reference(1))).cases[0].emailState,'needs_review');
    await assert.rejects(readFeedbackInbox(db,runner,'pilot','',{view:'attention'}),{status:403});
    await assert.rejects(readFeedbackInbox(db,manager,'other','',{view:'attention'}),{status:403});
    await assert.rejects(readFeedbackInbox(db,manager,'pilot','',{view:'attention',cursor:'bad'}),{status:400});
    await assert.rejects(readFeedbackInbox(db,manager,'pilot',reference(1),{view:'attention'}),{status:400});
  } finally {
    await db.dropDatabase();
    await client.close();
  }
});


test('manual mail requires an explicitly opted-in Vercel Preview and a test recipient', () => {
  const enabled = { VERCEL_ENV: 'preview', FEEDBACK_PREVIEW_SEND_ENABLED: 'true',
    FEEDBACK_PREVIEW_RECIPIENT: ' test@example.test ' };
  assert.equal(previewFeedbackRecipient(enabled), 'test@example.test');
  for (const env of [{}, { ...enabled, VERCEL_ENV: 'production' },
    { ...enabled, VERCEL_ENV: 'development' }, { ...enabled, FEEDBACK_PREVIEW_SEND_ENABLED: 'false' },
    { ...enabled, FEEDBACK_PREVIEW_RECIPIENT: 'not-an-address' }]) {
    assert.equal(previewFeedbackRecipient(env), null);
  }
});

test('manual Preview sends only the selected case once, for its Super Admin and allowlisted address', {
  skip: !process.env.STAFF_TEST_MONGO_URI,
}, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`feedback_preview_${new ObjectId().toHexString()}`);
  const venueId = new ObjectId(), otherId = new ObjectId(), now = new Date();
  const reference = 'FB-000000000000000000000001';
  const sameVenueOtherReference = 'FB-000000000000000000000002';
  const allowedRecipient = 'qa@example.test';
  const calls = [];
  const delivery = { from: 'sender@example.test', origin: 'https://preview.example.test', allowedRecipient,
    send: async (payload, key) => {
      calls.push({ payload, key });
      return { ok: true };
    } };
  async function membership(subject, role, venue) {
    const result = await db.collection('staffIdentities').insertOne({ identityIssuer: 'test', identitySubject: subject });
    await db.collection('memberships').insertOne({ venueId: venue, staffId: result.insertedId, role, active: true });
    return { issuer: 'test', subject };
  }
  async function addCase(venue, ref, due = now) {
    const _id = new ObjectId();
    await db.collection('feedbackCases').insertOne({ _id, venueId: venue, reference: ref,
      state: 'new', emailState: 'queued', sensitive: { message: 'Never send this text.' }, receivedAt: now });
    await db.collection('jobs').insertOne(newFeedbackJob(venue, _id, due));
    return _id;
  }
  try {
    await ensureFeedbackIndexes(db);
    await db.collection('venues').insertMany([
      { _id: venueId, publicId: 'preview.test', name: 'Preview', feedbackRecipient: allowedRecipient },
      { _id: otherId, publicId: 'other', name: 'Other', feedbackRecipient: 'other@example.test' },
    ]);
    const admin = await membership('admin', 'super_admin', venueId);
    const manager = await membership('manager', 'manager', venueId);
    const outsider = await membership('outside', 'super_admin', otherId);
    const otherCase = await addCase(otherId, reference, new Date(now.getTime() - 3000));
    const untouched = await addCase(venueId, sameVenueOtherReference, new Date(now.getTime() - 2000));
    const selected = await addCase(venueId, reference);
    assert.equal((await readFeedbackInbox(db, admin, 'preview.test', reference, { previewSend: true })).previewSend, true);
    assert.equal((await readFeedbackInbox(db, manager, 'preview.test', reference, { previewSend: true })).previewSend, undefined);
    for (const identity of [manager, outsider]) {
      await assert.rejects(sendPreviewFeedbackNotification(db, identity, 'preview.test', reference, delivery, now), { status: 403 });
    }
    await assert.rejects(sendPreviewFeedbackNotification(db, admin, 'preview.test', '', delivery, now), { status: 400 });
    await assert.rejects(sendPreviewFeedbackNotification(db, admin, 'preview.test', 'FB-000000000000000000000099', delivery, now), { status: 404 });
    await assert.rejects(sendPreviewFeedbackNotification(db, admin, 'preview.test', reference,
      { ...delivery, allowedRecipient: 'different@example.test' }, now), { status: 409 });
    assert.equal(calls.length, 0);
    const race = await Promise.allSettled([
      sendPreviewFeedbackNotification(db, admin, 'preview.test', reference, delivery, now),
      sendPreviewFeedbackNotification(db, admin, 'preview.test', reference, delivery, now),
    ]);
    assert.equal(race.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(race.find(r => r.status === 'rejected').reason.status, 409);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].payload.to, [allowedRecipient]);
    assert.ok(calls[0].payload.text.includes(`https://preview.example.test/staff/venues/preview.test/management/feedback?reference=${reference}`));
    assert.ok(!calls[0].payload.text.includes('Never send this text.'));
    assert.equal((await db.collection('feedbackCases').findOne({ _id: selected })).emailState, 'sent');
    for (const _id of [untouched, otherCase]) {
      assert.equal((await db.collection('feedbackCases').findOne({ _id })).emailState, 'queued');
      assert.equal((await db.collection('jobs').findOne({ resourceId: _id })).attempts, 0);
    }
  } finally {
    await db.dropDatabase();
    await client.close();
  }
});
