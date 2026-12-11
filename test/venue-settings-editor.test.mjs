import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';
import { register } from 'tsx/cjs/api';
import { act, createElement } from 'react';
import { Provider } from 'react-redux';

test('Manager renders refetched venue settings while Super Admin keeps unsaved edits', async t => {
  const { window } = new JSDOM('<main></main>', { url: 'https://venue.test' });
  for (const [key, value] of Object.entries({
    window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true,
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
  const root = createRoot(window.document.querySelector('main'));
  const render = () => root.render(createElement(Provider, { store },
    createElement(AppRouterContext.Provider, { value: { refresh() {} } },
      createElement('section', { id: 'manager' }, createElement(Editor, { venue: 'test-venue', editable: false })),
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
    // Equivalent to the query cache receiving a newer response on focus/reconnect.
    await act(async () => { store.dispatch(staffApi.util.updateQueryData('venueSettings', 'test-venue', () => updated)); });
    assert.equal(staffApi.endpoints.venueSettings.select('test-venue')(store.getState()).data?.name, 'Updated venue');
    for (const text of ['Updated venue', 'Australia/Perth', 'new@example.test', '12:00 to 23:00', 'Upstairs: Table 2', 'Bar (bar)']) {
      assert.ok(manager.textContent.includes(text), `Manager should show ${text}`);
    }
    assert.doesNotMatch(manager.textContent, /Original venue|old@example\.test|Unsaved admin draft/);
    assert.equal(field.value, 'Unsaved admin draft');
    assert.equal(manager.querySelector('button[type=submit]'), null);
  } finally {
    await act(async () => root.unmount());
    store.dispatch(staffApi.util.resetApiState());
    unregister();
    window.close();
  }
});
