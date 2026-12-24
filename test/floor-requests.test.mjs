import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import { advanceFloorRequest, parseTableHelpRequest, readFloorRequests, requestTableHelp } from '../src/server/floor-requests.mjs';

test('table help accepts only the three supported request types and a UUID v4 retry key', () => {
  const key = randomUUID();
  assert.deepEqual(parseTableHelpRequest({ kind: 'water' }, key.toUpperCase()), { kind: 'water', key });
  assert.deepEqual(parseTableHelpRequest({ kind: 'clearing' }, key), { kind: 'clearing', key });
  assert.deepEqual(parseTableHelpRequest({ kind: 'other_help' }, key), { kind: 'other_help', key });
  for (const body of [null, {}, { kind: 'custom' }, { kind: 'other_help', message: 'guest text' }])
    assert.throws(() => parseTableHelpRequest(body, key), { status: 400 });
  for (const bad of [null, '', 'not-a-key'])
    assert.throws(() => parseTableHelpRequest({ kind: 'water' }, bad), { status: 400 });
});

test('water, clearing and other help coexist, deduplicate by kind and are completed independently', {
  skip: !process.env.STAFF_TEST_MONGO_URI,
}, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`floor_requests_${new ObjectId()}`);
  const t = randomBytes(32).toString('base64url');
  const hash = s => createHash('sha256').update(s).digest('hex');
  const venue = new ObjectId(), outside = new ObjectId(), table = new ObjectId();
  const now = new Date('2026-12-15T01:00Z');
  const requests = db.collection('serviceRequests');
  async function member(subject, role, venueId = venue, extra = {}) {
    const { insertedId: staffId } = await db.collection('staffIdentities').insertOne({ identityIssuer: 'qa', identitySubject: subject });
    const { insertedId: memberId } = await db.collection('memberships').insertOne({ staffId, venueId, active: true, role, ...extra });
    return { identity: { issuer: 'qa', subject }, staffId, memberId };
  }
  try {
    // Pre-create the collection just as the documented index step does.
    await db.createCollection('serviceRequests');
    const floors = [{ id: 'up', name: 'Upstairs' }];
    await db.collection('venues').insertMany([{ _id: venue, publicId: 'bistro', name: 'Bistro', floors, orderingPaused: true },
      { _id: outside, publicId: 'other', name: 'Elsewhere', floors }]);
    const runner = await member('runner', 'runner');
    const cook = await member('cook', 'cook');
    const manager = await member('manager', 'manager');
    const assigned = await member('assigned', 'runner');
    const foreign = await member('foreign', 'manager', outside);
    const pending = await member('pending', 'runner', venue, { pending: true });
    await db.collection('diningTables').insertOne({ _id: table, venueId: venue, floorId: 'up',
      label: 'Ama Dablam', orderingTokenDigest: hash(t), assignedRunnerId: assigned.staffId, assignedRunnerMembershipId: assigned.memberId });
    const key = randomUUID();
    const send = (requestKey = key, token = t, time = now) => requestTableHelp(db, token, { kind: 'water' }, requestKey, time);
    const read = actor => readFloorRequests(db, actor.identity, 'bistro');
    const write = (actor, id, action, time = now) => advanceFloorRequest(db, actor.identity, 'bistro', id, { action }, time);

    const sends = await Promise.all([send(), send()]);
    assert.deepEqual(sends, [{ received: true }, { received: true }]);
    assert.equal(await requests.countDocuments(), 1);
    await assert.rejects(send(randomUUID()), { code: 'already_requested' });
    const queue = await read(manager);
    assert.deepEqual([queue.open, queue.claimed, queue.canManage], [1, 0, true]);
    const row = queue.rows[0];
    assert.deepEqual({ ...row, id: '' }, { id: '', kind: 'water', tableLabel: 'Ama Dablam', floorName: 'Upstairs',
      createdAt: now.toISOString(), state: 'open', mine: false });
    await assert.rejects(read(foreign), { status: 403 });
    await assert.rejects(read(pending), { status: 403 });
    await assert.rejects(advanceFloorRequest(db, foreign.identity, 'other', row.id, { action: 'claim' }), { status: 404 });
    await assert.rejects(write(runner, row.id, 'complete'), { status: 409 });

    const clear = (requestKey, time = now) => requestTableHelp(db, t, { kind: 'clearing' }, requestKey, time);
    await assert.rejects(clear(key), { code: 'request_key_conflict' });
    const clearKey = randomUUID();
    const clearRace = await Promise.allSettled([clear(clearKey), clear(randomUUID())]);
    assert.equal(clearRace.filter(x => x.status === 'fulfilled').length, 1);
    assert.equal(clearRace.find(x => x.status === 'rejected').reason.code, 'already_requested');
    const clearing = (await read(manager)).rows.find(item => item.kind === 'clearing');
    assert.equal((await read(manager)).open, 2);
    assert.notEqual(clearing.id, row.id);
    const paged = query => readFloorRequests(db, manager.identity, 'bistro', new URLSearchParams(query));
    const first = await paged('sort=-createdAt&limit=1&state=open');
    const second = await paged('sort=-createdAt&limit=1&state=open&offset=' + first.nextOffset);
    assert.equal(second.nextOffset, null);
    assert.notEqual(first.rows[0].id, second.rows[0].id);
    assert.deepEqual((await paged('kind=water')).rows, [row]);
    await assert.rejects(paged('limit=-1'), { status: 400 });

    const help = requestKey => requestTableHelp(db, t, { kind: 'other_help' }, requestKey, now);
    const helpKey = randomUUID();
    await assert.rejects(help(key), { code: 'request_key_conflict' });
    assert.deepEqual(await Promise.all([help(helpKey), help(helpKey)]), [{ received: true }, { received: true }]);
    await assert.rejects(help(randomUUID()), { code: 'already_requested' });
    const allOpen = await read(manager);
    assert.equal(allOpen.open, 3);
    const other = allOpen.rows.find(item => item.kind === 'other_help');
    assert.equal(other.state, 'open');
    await assert.rejects(advanceFloorRequest(db, foreign.identity, 'other', other.id, { action: 'claim' }), { status: 404 });

    const actors = [runner, cook];
    const claims = await Promise.allSettled(actors.map(actor => write(actor, row.id, 'claim')));
    const winner = claims.findIndex(result => result.status === 'fulfilled');
    assert.notEqual(winner, -1);
    const loser = 1 - winner;
    assert.equal(claims[loser].status, 'rejected');
    assert.equal(claims[loser].reason.status, 409);
    assert.deepEqual(await write(actors[winner], row.id, 'claim'), { state: 'claimed' });
    assert.equal((await read(actors[winner])).rows.find(item => item.id === row.id).mine, true);
    assert.equal((await read(actors[loser])).rows.find(item => item.id === row.id).mine, false);
    await assert.rejects(write(actors[loser], row.id, 'complete'), { status: 409 });
    assert.deepEqual(await write(actors[winner], row.id, 'complete'), { state: 'completed' });
    assert.deepEqual(await write(actors[winner], row.id, 'complete'), { state: 'completed' });
    assert.deepEqual((await read(manager)).rows.map(item => item.kind).sort(), ['clearing', 'other_help']);
    assert.deepEqual(await write(runner, clearing.id, 'claim'), { state: 'claimed' });
    assert.deepEqual(await write(runner, clearing.id, 'complete'), { state: 'completed' });
    assert.deepEqual((await read(manager)).rows, [other]);
    const helpClaims = await Promise.allSettled(actors.map(actor => write(actor, other.id, 'claim')));
    assert.equal(helpClaims.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(helpClaims.find(result => result.status === 'rejected').reason.status, 409);
    assert.deepEqual(await write(manager, other.id, 'complete'), { state: 'completed' });
    assert.deepEqual(await help(helpKey), { received: true });
    await assert.rejects(help(randomUUID()), { status: 429 });
    assert.equal((await read(manager)).rows.length, 0);
    assert.deepEqual(await send(), { received: true });
    assert.equal(await requests.countDocuments(), 3);
    await assert.rejects(clear(randomUUID()), { status: 429 });
    await assert.rejects(send(randomUUID()), { status: 429 });

    const later = new Date(now.getTime() + 31_000);
    // A recent completion of one kind does not throttle the other kind.
    await clear(randomUUID(), later);
    const nextClear = (await read(manager)).rows[0].id;
    await write(cook, nextClear, 'claim', later);
    await write(cook, nextClear, 'complete', later);
    await send(randomUUID(), t, later);
    const next = (await read(manager)).rows[0].id;
    await write(runner, next, 'claim', later);
    await db.collection('memberships').updateOne({ _id: runner.memberId }, { $set: { active: false } });
    await assert.rejects(write(runner, next, 'complete'), { status: 403 });
    assert.deepEqual(await write(manager, next, 'complete', later), { state: 'completed' });
    const newToken = randomBytes(32).toString('base64url');
    await db.collection('diningTables').updateOne({ _id: table }, { $set: { orderingTokenDigest: hash(newToken) } });
    await assert.rejects(send(), { status: 404 });
    await db.collection('venues').updateOne({ _id: venue }, { $set: { active: false } });
    await assert.rejects(send(randomUUID(), newToken), { status: 404 });
    await assert.rejects(read(manager), { status: 403 });
    assert.equal(await requests.countDocuments(), 5);
  } finally {
    await db.dropDatabase();
    await client.close();
  }
});
