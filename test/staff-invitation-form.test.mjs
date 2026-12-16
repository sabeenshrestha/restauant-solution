import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';
import { register } from 'tsx/cjs/api';
import { act, createElement } from 'react';
import { Provider } from 'react-redux';

test('a delayed invitation decision stays with the submitted address and role', async t => {
  const dom = new JSDOM('<main></main>', { url: 'https://venue.test' });
  const { window } = dom;
  const NativeRequest = globalThis.Request;
  const globals = {
    window,
    document: window.document,
    FormData: window.FormData,
    IS_REACT_ACT_ENVIRONMENT: true,
    Request: class extends NativeRequest {
      constructor(input, init) {
        super(typeof input === 'string' ? new URL(input, window.location.href) : input, init);
      }
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : Reflect.deleteProperty(globalThis, key));
  }

  const unregister = register();
  const require = createRequire(import.meta.url);
  const Directory = require('../src/app/staff/venues/[venue]/management/staff/directory.tsx').default;
  const { makeStaffStore } = require('../src/state/store.ts');
  const { staffApi } = require('../src/state/staff-api.ts');
  const { createRoot } = require('react-dom/client');
  const store = makeStaffStore('test-scope');
  store.dispatch(staffApi.util.upsertQueryEntries([{ endpointName: 'directory', arg: 'pilot', value: [] }]));
  const address = 'first@example.test';
  const second = 'second@example.test';
  const posted = [];
  const submitted = Promise.withResolvers();
  const reply = Promise.withResolvers();
  t.mock.method(globalThis, 'fetch', async request => {
    if (request.method === 'GET') return Response.json([]);
    posted.push(await request.json());
    submitted.resolve();
    return posted.length === 1 ? reply.promise : Response.json({}, { status: 201 });
  });
  const root = createRoot(window.document.querySelector('main'));
  try {
    await act(async () => root.render(createElement(Provider, { store },
      createElement(Directory, { venue: 'pilot', roles: ['cook', 'runner'] }))));
    const button = text => [...window.document.querySelectorAll('button')].find(node => (node.getAttribute('aria-label') ?? node.textContent) === text);
    await act(async () => button('Invite staff').click());
    const email = window.document.querySelector('[name=email]');
    const role = window.document.querySelector('[name=role]');
    email.value = address;
    await act(async () => button('Create invitation').click());
    await submitted.promise;
    assert.deepEqual(posted, [{ email: address, role: 'cook' }]);
    assert.ok(email.matches(':disabled') && role.matches(':disabled'));
    await act(async () => {
      reply.resolve(Response.json({
        code: 'return_or_replacement', returningMembers: [], message: 'Choose how to proceed.',
      }, { status: 409 }));
      await Promise.all(store.dispatch(staffApi.util.getRunningMutationsThunk()));
    });
    assert.equal(window.document.querySelector('legend').textContent, `Access for ${address}`);
    assert.ok(!email.disabled && !role.disabled);
    // Dispatch the same edit events React receives when a manager changes the form.
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(email, second);
      email.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
    assert.equal(window.document.querySelector('legend'), null);
    role.value = 'runner';
    await act(async () => button('Create invitation').click());
    await act(async () => { await Promise.all(store.dispatch(staffApi.util.getRunningMutationsThunk())); });
    assert.deepEqual(posted[1], { email: second, role: 'runner' });
  } finally {
    await act(async () => root.unmount());
    store.dispatch(staffApi.util.resetApiState());
    unregister();
    window.close();
  }
});
