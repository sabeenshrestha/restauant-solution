import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { Provider } from 'react-redux';
import { register } from 'tsx/cjs/api';

test('table QR replacement hides the old download and guest link until a new code is confirmed', { timeout: 5000 }, async t => {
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
  const TableQrPanel = require('../src/app/staff/venues/[venue]/management/table-qr/table-qr-panel.tsx').default;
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
  const originalUrl = 'https://venue.test/t/original';
  const currentUrl = 'https://venue.test/t/current';
  t.mock.method(globalThis, 'fetch', request => {
    if (request.method === 'GET') return Promise.resolve(Response.json({
      version: 2, code: { url: currentUrl, image: currentImage, version: 2 },
    }));
    versions.push(request.headers.get('if-match'));
    if (versions.length === 1) return Promise.resolve(Response.json({ version: 1, image: originalImage, url: originalUrl }, { status: 201 }));
    if (versions.length === 2) {
      requested.resolve();
      return pending.promise;
    }
    return Promise.resolve(Response.json({ version: 3, image: currentImage, url: currentUrl }, { status: 201 }));
  });
  const button = text => [...window.document.querySelectorAll('button')].find(el => el.textContent === text);
  const download = () => window.document.querySelector('a[download]');
  const guestLink = () => window.document.querySelector('a[target=_blank]');
  const confirm = () => window.document.querySelector('input[type=checkbox]');
  const settle = async () => {
    await Promise.all([...store.dispatch(staffApi.util.getRunningMutationsThunk()),
      ...store.dispatch(staffApi.util.getRunningQueriesThunk())]);
  };
  const view = (initialVersion, key) => createElement(Provider, { store },
    createElement(TableQrPanel, { key, venue: 'test',
      tables: [{ id: 'table12', label: 'Table 12', floor: 'Upstairs', revision: initialVersion }],
    }));
  try {
    await act(async () => root.render(view(0, 'before-reload')));
    await act(async () => { button('Issue code').click(); await settle(); });
    assert.equal(download()?.getAttribute('href'), originalImage);
    assert.equal(guestLink()?.getAttribute('href'), originalUrl);

    await act(async () => confirm().click());
    await act(async () => { button('Replace code').click(); await requested.promise; });
    assert.ok(download() === null, 'the previous PNG disappears as soon as replacement starts');
    assert.ok(guestLink() === null, 'the previous guest link is also unavailable while the response is pending');
    assert.equal(button('Replace code').disabled, true);
    await act(async () => {
      pending.reject(new TypeError('Connection lost after commit'));
      await settle();
    });
    assert.ok(download() === null);
    assert.ok(guestLink() === null);
    assert.match(window.document.querySelector('[role=alert]').textContent, /reload/i);
    assert.equal(button('Replace code').disabled, true);
    assert.equal(confirm().disabled, true);
    assert.ok(button('Reload'));
    assert.deepEqual(versions, ['"0"', '"1"']);

    // A full reload reprints the server's current code without a mutation.
    await act(async () => root.render(view(2, 'after-reload')));
    for (let i = 0; i < 15 && !download(); i++) {
      await act(async () => { await settle(); await new Promise(resolve => setTimeout(resolve, 20)); });
    }
    assert.equal(download()?.getAttribute('href'), currentImage, window.document.querySelector('main').textContent);
    assert.equal(guestLink()?.getAttribute('href'), currentUrl);
    assert.deepEqual(versions, ['"0"', '"1"']);
    assert.equal(button('Replace code').disabled, true);
    await act(async () => confirm().click());
    await act(async () => { button('Replace code').click(); await settle(); });
    assert.deepEqual(versions, ['"0"', '"1"', '"2"']);
    assert.equal(download()?.getAttribute('href'), currentImage);
    assert.equal(guestLink()?.getAttribute('href'), currentUrl);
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
