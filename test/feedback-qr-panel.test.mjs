import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { Provider } from 'react-redux';
import { register } from 'tsx/cjs/api';

test('feedback QR replacement hides the old PNG immediately and requires a reload after an uncertain result', async t => {
  const dom = new JSDOM('<main></main>', { url: 'https://venue.test' });
  const { window } = dom;
  const NativeRequest = globalThis.Request;
  for (const [key, value] of Object.entries({
    window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true,
    Request: class extends NativeRequest {
      constructor(input, init) {
        super(typeof input === 'string' ? new URL(input, window.location.href) : input, init);
      }
    },
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
    t.after(() => previous ? Object.defineProperty(globalThis, key, previous) : Reflect.deleteProperty(globalThis, key));
  }
  const unregister = register();
  const require = createRequire(import.meta.url);
  const { FeedbackQrPanel } = require('../src/app/staff/venues/[venue]/management/feedback-qr/feedback-qr-panel.tsx');
  const { makeStaffStore } = require('../src/state/store.ts');
  const { staffApi } = require('../src/state/staff-api.ts');
  const { createRoot } = require('react-dom/client');
  const store = makeStaffStore('test-scope');
  const root = createRoot(window.document.querySelector('main'));
  const pending = Promise.withResolvers();
  const requested = Promise.withResolvers();
  const versions = [];
  const originalImage = 'data:image/png;base64,b2xk';
  const currentImage = 'data:image/png;base64,bmV3';
  t.mock.method(globalThis, 'fetch', request => {
    versions.push(request.headers.get('if-match'));
    if (versions.length === 1) return Promise.resolve(Response.json({ version: 1, image: originalImage }, { status: 201 }));
    if (versions.length === 2) {
      requested.resolve();
      return pending.promise;
    }
    return Promise.resolve(Response.json({ version: 3, image: currentImage }, { status: 201 }));
  });
  const button = text => [...window.document.querySelectorAll('button')].find(el => el.textContent === text);
  const download = () => window.document.querySelector('a[download]');
  const confirm = () => window.document.querySelector('input[type=checkbox]');
  const settle = async () => { await Promise.all(store.dispatch(staffApi.util.getRunningMutationsThunk())); };
  const view = (initialVersion, key) => createElement(Provider, { store },
    createElement(FeedbackQrPanel, { key, initialVersion, venue: 'test' }));
  try {
    await act(async () => root.render(view(0, 'before-reload')));
    await act(async () => { button('Generate feedback QR code').click(); await settle(); });
    assert.equal(download()?.getAttribute('href'), originalImage);

    await act(async () => confirm().click());
    await act(async () => { button('Replace feedback QR code').click(); await requested.promise; });
    assert.ok(download() === null, 'the previous PNG disappears even while the replacement request is pending');
    assert.equal(button('Generating…').disabled, true);
    await act(async () => {
      pending.reject(new TypeError('Connection lost after commit'));
      await settle();
    });
    assert.ok(download() === null);
    assert.match(window.document.querySelector('[role=alert]').textContent, /reload/i);
    assert.equal(button('Replace feedback QR code').disabled, true);
    assert.equal(confirm().disabled, true);
    assert.ok(button('Reload feedback QR page'));
    assert.deepEqual(versions, ['"0"', '"1"']);

    // Simulate a full reload whose server data confirms version 2 committed.
    await act(async () => root.render(view(2, 'after-reload')));
    assert.ok(download() === null);
    assert.equal(button('Replace feedback QR code').disabled, true);
    await act(async () => confirm().click());
    await act(async () => { button('Replace feedback QR code').click(); await settle(); });
    assert.deepEqual(versions, ['"0"', '"1"', '"2"']);
    assert.equal(download()?.getAttribute('href'), currentImage);
  } finally {
    await act(async () => {
      pending.resolve(Response.json({}, { status: 503 }));
      await settle();
      root.unmount();
    });
    store.dispatch(staffApi.util.resetApiState());
    unregister();
    window.close();
  }
});
