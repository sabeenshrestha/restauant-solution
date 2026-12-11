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
