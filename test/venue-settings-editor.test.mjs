import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';
import { register } from 'tsx/cjs/api';
import { act, createElement } from 'react';
import { Provider } from 'react-redux';

test('Manager refetches when its tab returns and preserves unsaved Super Admin edits', async t => {
  const { window } = new JSDOM('<main></main>', { url: 'https://venue.test' });
  const NativeRequest = globalThis.Request;
  let visibility = 'visible';
  Object.defineProperty(window.document, 'visibilityState', { get: () => visibility });
  for (const [key, value] of Object.entries({
    window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true,
    Request: class extends NativeRequest {
      constructor(input, init) {
        super(typeof input === 'string' ? new URL(input, window.location.href) : input, init);
      }
    },
  })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : Reflect.deleteProperty(globalThis, key));
  }
  const unregister = register();
  const require = createRequire(import.meta.url);
  const Editor = require('../src/app/staff/venues/[venue]/management/settings/venue-settings-editor.tsx').default;
  const { AppRouterContext } = require('next/dist/shared/lib/app-router-context.shared-runtime');
  const { createRoot } = require('react-dom/client');
  const { configureStore } = require('@reduxjs/toolkit');
  const { staffApi } = require('../src/state/staff-api.ts');
  const store = configureStore({
    reducer: { [staffApi.reducerPath]: staffApi.reducer },
    middleware: defaults => defaults().concat(staffApi.middleware),
    enhancers: defaults => defaults({ autoBatch: false }),
  });
  const initial = {
    name: 'Original venue', timeZone: 'Australia/Sydney', feedbackRecipient: 'old@example.test', version: 1,
    serviceHours: [{ day: 0, opensAt: '11:00', closesAt: '22:00' }],
    floors: [{ id: 'floor', name: 'Ground floor' }],
    tables: [{ id: 'table', floorId: 'floor', label: 'Table 1' }],
    stations: [{ id: 'station', name: 'Grill', type: 'kitchen' }],
  };
  const updated = {
    ...initial, name: 'Updated venue', timeZone: 'Australia/Perth', feedbackRecipient: 'new@example.test', version: 2,
    serviceHours: [{ day: 0, opensAt: '12:00', closesAt: '23:00' }],
    floors: [{ id: 'floor', name: 'Upstairs' }],
    tables: [{ id: 'table', floorId: 'floor', label: 'Table 2' }],
    stations: [{ id: 'station', name: 'Bar', type: 'bar' }],
  };
  const cache = settings => ({
    endpointName: 'venueSettings', arg: 'test-venue', value: settings,
  });
  store.dispatch(staffApi.util.upsertQueryEntries([cache(initial)]));
  let timer;
  let cleared = false;
  t.mock.method(window, 'setInterval', (callback, delay) => {
    assert.equal(delay, 10_000);
    timer = callback;
    return 123;
  });
  t.mock.method(window, 'clearInterval', id => {
    assert.equal(id, 123);
    cleared = true;
  });
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async request => {
    assert.equal(request.method, 'GET');
    assert.equal(new URL(request.url).pathname, '/api/v1/venues/test-venue/settings');
    requests++;
    return Response.json(updated);
  });
  const root = createRoot(window.document.querySelector('main'));
  const render = (showManager = true) => root.render(createElement(Provider, { store },
    createElement(AppRouterContext.Provider, { value: { refresh() {} } },
      showManager && createElement('section', { id: 'manager' }, createElement(Editor, { venue: 'test-venue', editable: false })),
      createElement('section', { id: 'admin' }, createElement(Editor, { venue: 'test-venue', editable: true })),
    )));
  try {
    await act(async () => render());
    const manager = window.document.querySelector('#manager');
    const field = window.document.querySelector('#admin input');
    assert.match(manager.textContent, /Original venue/);
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(field, 'Unsaved admin draft');
      field.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
    const emit = async (target, event) => {
      await act(async () => {
        target.dispatchEvent(new window.Event(event));
        await Promise.all(store.dispatch(staffApi.util.getRunningQueriesThunk()));
      });
    };
    const tick = async () => act(async () => {
      timer();
      await Promise.all(store.dispatch(staffApi.util.getRunningQueriesThunk()));
    });
    visibility = 'hidden';
    await emit(window.document, 'visibilitychange');
    await emit(window, 'focus');
    await tick();
    assert.equal(requests, 0, 'Hidden Manager tabs do not refetch');
    visibility = 'visible';
    await emit(window.document, 'visibilitychange');
    assert.equal(requests, 1, 'Returning to Manager starts a real settings GET');
    assert.equal(staffApi.endpoints.venueSettings.select('test-venue')(store.getState()).data?.name, 'Updated venue');
    for (const text of ['Updated venue', 'Australia/Perth', 'new@example.test', '12:00 to 23:00', 'Upstairs: Table 2', 'Bar (bar)']) {
      assert.ok(manager.textContent.includes(text), `Manager should show ${text}`);
    }
    assert.doesNotMatch(manager.textContent, /Original venue|old@example\.test|Unsaved admin draft/);
    assert.equal(field.value, 'Unsaved admin draft');
    assert.equal(manager.querySelector('button[type=submit]'), null);

    await emit(window, 'focus');
    assert.equal(requests, 2, 'Refocusing the browser window also fetches fresh settings');
    await tick();
    assert.equal(requests, 3, 'Visible Manager refetches even without a browser event');
    await act(async () => render(false));
    assert.equal(cleared, true, 'The fallback timer is removed on unmount');
    await emit(window.document, 'visibilitychange');
    assert.equal(requests, 3, 'The Manager listener is removed on unmount');
  } finally {
    await act(async () => root.unmount());
    store.dispatch(staffApi.util.resetApiState());
    unregister();
    window.close();
  }
});
