import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasReceiptDevice, readSandboxReceipt, receiptCookieName, receiptDeviceHash, requestReceiptDevice,
  sandboxBillId } from '../src/server/guest-sandbox-receipt.mjs';

const key = 'b'.repeat(64), device = 'c'.repeat(64), wrongDevice = 'd'.repeat(64), token = 'A'.repeat(43);
const row = { _id: sandboxBillId(token, key), receiptDeviceHash: receiptDeviceHash(device), receiptTimeZone: 'Australia/Sydney',
  paidConfirmedAt: new Date('2026-12-18T00:20:30Z'), reference: 'ORD-TEST', totalCents: 2500, stripeSessionId: 'private',
  table: { venueName: 'Test Venue', floorName: 'Upstairs', tableLabel: 'Table 12', venueId: 'private' },
  lines: [{ id: 'momo-large', name: 'Momo', choices: ['Large'], quantity: 2, unitCents: 1250, stationId: 'private' }] };
const mockDb = bill => ({ collection(name) {
  assert.equal(name, 'guestCheckoutTests');
  return { async findOne(query) {
    return query._id === bill._id && query.receiptDeviceHash === bill.receiptDeviceHash ? bill : null;
  } };
} });

test('receipt is bound to both the bill and the checkout browser, and never available unpaid', async () => {
  assert.equal(await readSandboxReceipt(mockDb(row), token, key, undefined), null);
  assert.equal(await readSandboxReceipt(mockDb(row), token, key, wrongDevice), null);
  assert.equal(await readSandboxReceipt(mockDb(row), 'B'.repeat(43), key, device), null);
  assert.equal(await readSandboxReceipt(mockDb(row), token, 'e'.repeat(64), device), null);
  assert.equal(await readSandboxReceipt(mockDb({ ...row, paidConfirmedAt: null }), token, key, device), null);
  assert.equal(await readSandboxReceipt(mockDb({ ...row, receiptDeviceHash: undefined }), token, key, device), null);
  assert.deepEqual(await readSandboxReceipt(mockDb(row), token, key, device), {
    table: { venueName: 'Test Venue', floorName: 'Upstairs', tableLabel: 'Table 12' },
    lines: [{ id: 'momo-large', name: 'Momo', choices: ['Large'], quantity: 2, unitCents: 1250 }], totalCents: 2500,
    reference: 'ORD-TEST', timeZone: 'Australia/Sydney', paidAt: '2026-12-18T00:20:30.000Z',
  });
});

test('independent bills have separate host-only receipt cookie names', () => {
  const name = receiptCookieName(token, key, true);
  assert.match(name, /^__Host-s15-[a-f0-9]{24}$/);
  assert.notEqual(name, receiptCookieName(token, 'e'.repeat(64), true));
  assert.equal(hasReceiptDevice(row, wrongDevice), false);
  assert.equal(hasReceiptDevice(row, device), true);
  assert.equal(requestReceiptDevice(new Request('https://preview.example', {
    headers: { cookie: `other=example; ${name}=${device}` },
  }), name), device);
  assert.equal(requestReceiptDevice(new Request('https://preview.example', { headers: { cookie: `${name}=bad` } }), name), undefined);
});
