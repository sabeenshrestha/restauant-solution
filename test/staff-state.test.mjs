import test from 'node:test';
import assert from 'node:assert/strict';
import { staffScope } from '../src/server/staff-scope.mjs';
import { staffApi } from '../src/state/staff-api.ts';
import { makeStaffStore } from '../src/state/store.ts';

test('staff directory shares reads, refreshes the changed venue, and isolates staff stores', async t => {
  const identity = { issuer: 'pilot-provider', subject: 'manager' };
  const scope = staffScope(identity, 'pilot');
  const otherScope = staffScope({ ...identity, subject: 'other-manager' }, 'pilot');
  assert.notEqual(scope, otherScope);
  assert.notEqual(scope, staffScope(identity, 'other'));
  const store = makeStaffStore(scope);
  const requests = [];
  // Browser requests resolve the route handler path against the current origin.
  const NativeRequest = globalThis.Request;
  globalThis.Request = class extends NativeRequest {
    constructor(input, init) {
      super(typeof input === 'string' ? new URL(input, 'https://venue.test') : input, init);
    }
  };
  t.after(() => {
    globalThis.Request = NativeRequest;
    store.dispatch(staffApi.util.resetApiState());
  });
  t.mock.method(globalThis, 'fetch', async request => {
    requests.push(request);
    if (request.method === 'PATCH') return Response.json({ message: 'Version changed' }, { status: 409 });
    return Response.json(request.method === 'GET' ? [{ name: 'Cook' }] : {});
  });
  const { directory, inviteMember, changeMember } = staffApi.endpoints;
  const subscribe = venue => store.dispatch(directory.initiate(venue)).unwrap();
  await Promise.all([subscribe('pilot'), subscribe('pilot'), subscribe('other')]);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].headers.get('X-Staff-Scope'), scope);
  assert.equal(directory.select('pilot')(makeStaffStore(otherScope).getState()).isUninitialized, true);
  const reads = venue => requests.filter(req => req.method === 'GET' && new URL(req.url).pathname.endsWith(`/${venue}/members`)).length;
  const settle = () => Promise.all(store.dispatch(staffApi.util.getRunningQueriesThunk()));
  await store.dispatch(inviteMember.initiate({ venue: 'pilot', key: 'retry-key', payload: '{}' })).unwrap();
  await settle();
  assert.equal(requests.find(req => req.method === 'POST').headers.get('Idempotency-Key'), 'retry-key');
  assert.equal(reads('pilot'), 2);
  const change = store.dispatch(changeMember.initiate({ venue: 'pilot', staffId: 'cook', version: 4, payload: '{}' }));
  await assert.rejects(change.unwrap(), { status: 409 });
  await settle();
  assert.equal(requests.find(req => req.method === 'PATCH').headers.get('If-Match'), '"4"');
  assert.equal(reads('pilot'), 3);
  assert.equal(reads('other'), 1);
});


test('venue settings send the current version, isolate the venue cache, and do not refresh over an unaccepted draft', async t => {
  const identity = { issuer: 'test', subject: 'super-admin' };
  const scope = staffScope(identity, 'pilot');
  const store = makeStaffStore(scope);
  const { venueSettings, saveVenueSettings } = staffApi.endpoints;
  const requests = [];
  let rejectSave = false;
  const NativeRequest = globalThis.Request;
  globalThis.Request = class extends NativeRequest {
    constructor(input, init) {
      super(typeof input === 'string' ? new URL(input, 'https://venue.test') : input, init);
    }
  };
  t.after(() => {
    globalThis.Request = NativeRequest;
    store.dispatch(staffApi.util.resetApiState());
  });
  t.mock.method(globalThis, 'fetch', async request => {
    requests.push(request);
    if (request.method === 'PUT' && rejectSave)
      return Response.json({ message: 'Version changed.' }, { status: 409 });
    return Response.json({ version: 4 });
  });
  await Promise.all(['pilot', 'pilot', 'other'].map(venue => store.dispatch(venueSettings.initiate(venue)).unwrap()));
  const reads = venue => requests.filter(req => req.method === 'GET' &&
    new URL(req.url).pathname.endsWith(`/${venue}/settings`)).length;
  const settle = () => Promise.all(store.dispatch(staffApi.util.getRunningQueriesThunk()));
  assert.equal(reads('pilot'), 1);
  const otherStore = makeStaffStore(staffScope({ ...identity, subject: 'different' }, 'pilot'));
  assert.equal(venueSettings.select('pilot')(otherStore.getState()).isUninitialized, true);
  const body = { name: 'Pilot', timeZone: 'Australia/Sydney' };
  await store.dispatch(saveVenueSettings.initiate({ venue: 'pilot', version: 3, body })).unwrap();
  await settle();
  const request = requests.find(req => req.method === 'PUT');
  assert.equal(request.headers.get('X-Staff-Scope'), scope);
  assert.equal(request.headers.get('If-Match'), '"3"');
  assert.equal(request.headers.get('Content-Type'), 'application/json');
  assert.equal(reads('pilot'), 2);
  assert.equal(reads('other'), 1);
  rejectSave = true;
  await assert.rejects(store.dispatch(saveVenueSettings.initiate({ venue: 'pilot', version: 3, body })).unwrap(),
    { status: 409 });
  await settle();
  assert.equal(reads('pilot'), 2);
});

test('service polling assembles complete scoped pages and never replaces the queue with a partial refresh', async t => {
  const store = makeStaffStore('queue-scope');
  const NativeRequest = globalThis.Request;
  globalThis.Request = class extends NativeRequest {
    constructor(input, init) {
      super(typeof input === 'string' ? new URL(input, 'https://venue.test') : input, init);
    }
  };
  t.after(() => {
    globalThis.Request = NativeRequest;
    store.dispatch(staffApi.util.resetApiState());
  });
  const requests = [];
  let failure = '';
  t.mock.method(globalThis, 'fetch', async req => {
    const cursor = new URL(req.url).searchParams.get('cursor');
    requests.push([cursor, req.headers.get('X-Staff-Scope')]);
    const base = { role: 'cook', asOf: new Date().toISOString(), stations: [] };
    if (!cursor) return Response.json({ ...base, rows: [{ ticketId: 'first', version: 1 }],
      truncated: true, nextCursor: '1:123:abc' });
    if (failure === 'network') return Response.json({}, { status: 503 });
    return Response.json({ ...base, role: failure === 'role' ? 'runner' : 'cook',
      rows: [{ ticketId: 'first', version: 2 }, { ticketId: 'ready', version: 1 }],
      truncated: failure === 'repeat', nextCursor: '1:123:abc' });
  });
  const endpoint = staffApi.endpoints.serviceQueue;
  const load = () => store.dispatch(endpoint.initiate('bistro', { forceRefetch: true })).unwrap();
  const complete = await load();
  assert.deepEqual(requests, [[null, 'queue-scope'], ['1:123:abc', 'queue-scope']]);
  assert.deepEqual(complete.rows, [{ ticketId: 'first', version: 2 }, { ticketId: 'ready', version: 1 }]);
  assert.equal(complete.truncated, false);
  assert.ok(Number.isFinite(complete.startedAt));
  for (const [reason, status] of [['network', 503], ['repeat', 'CUSTOM_ERROR'], ['role', 409]]) {
    failure = reason;
    await assert.rejects(load(), { status });
    assert.deepEqual(endpoint.select('bistro')(store.getState()).data, complete);
  }
});
