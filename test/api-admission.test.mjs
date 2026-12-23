import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import { apiAdmission, apiBudget } from '../src/server/api-admission.mjs';

test('shared quota survives concurrency, expires and isolates provider, staff and guest traffic',
  { skip: !process.env.STAFF_TEST_MONGO_URI }, async () => {
    const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
    const db = client.db('quota_' + new ObjectId());
    const now = new Date('2026-12-23T02:00:20Z');
    const call = (path, ip = '192.0.2.1', at = now) => apiAdmission(new Request('https://example.test'+path,
      { method: 'POST', headers: { 'x-vercel-forwarded-for': ip } }), path, async () => db, { VERCEL: '1' }, at);
    try {
      const path = '/api/v1/venues/example/feedback/FB-test/contact';
      const replies = await Promise.all(Array.from({ length: 61 }, () => call(path)));
      assert.equal(replies.filter(x => x === null).length, 60);
      const denied = replies.find(Boolean);
      assert.equal(denied.status, 429);
      assert.equal(denied.headers.get('Retry-After'), '40');
      assert.equal((await call(path.replace('FB-test','FB-other'))).status, 429);
      assert.equal(await call(path,'192.0.2.2'), null);
      assert.equal(await call('/api/v1/webhooks/stripe'), null);
      assert.equal(await call('/api/v1/tables/private/checkout'), null);
      assert.equal(await call(path, undefined, new Date(+now+40000)), null);
      const records = await db.collection('apiRateLimits').find().toArray();
      assert.doesNotMatch(JSON.stringify(records), /192\.0|private|FB-test/);
      assert.ok(records.every(x => x.expiresAt instanceof Date));
    } finally { await db.dropDatabase(); await client.close(); }
  });

test('quota errors fail closed and clients cannot choose the budget using identifiers', async () => {
  const req = new Request('https://example.test/api/v1/venues');
  const unavailable = await apiAdmission(req, '/api/v1/venues', async () => { throw Error('private'); }, { VERCEL: '1' });
  assert.equal(unavailable.status, 503);
  assert.doesNotMatch(await unavailable.text(), /private/);
  assert.deepEqual(apiBudget('/api/v1/venues/a/menu','GET'), apiBudget('/api/v1/venues/b/menu','HEAD'));
  assert.notDeepEqual(apiBudget('/api/v1/venues/a/menu','GET'), apiBudget('/api/v1/venues/a/menu','PUT'));
});
