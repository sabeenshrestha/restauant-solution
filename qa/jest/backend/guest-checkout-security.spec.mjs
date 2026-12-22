import { beforeEach, expect, jest, test } from '@jest/globals';
import { POST } from '../../../src/app/api/v1/tables/[tableToken]/checkout/route';
import { POST as staffPost } from '../../../src/app/api/v1/venues/[venueId]/assisted-order/route';
import { staffScope } from '../../../src/server/staff-scope.mjs';
import { readIdentity } from '../../../src/server/staff-session.mjs';
import { admitCheckout, authorizedCheckout, admitAssistedCheckoutClaim } from '../../../src/server/guest-checkout-security.mjs';
import { checkAssistedSandboxBill, cancelAssistedSandboxBill, submitAssistedSandboxBill, guestCheckoutSummary, prepareGuestCheckout, recoverGuestCheckout, startGuestCheckout, retryGuestCheckout } from '../../../src/server/guest-checkout.mjs';
import { readSandboxFoodProgress } from '../../../src/server/guest-food-progress.mjs';
import { resolveTableQr } from '../../../src/server/table-qr.mjs';
import { receiptCookieName } from '../../../src/server/guest-sandbox-receipt.mjs';

jest.mock('../../../src/server/guest-checkout-security.mjs', () => ({
  admitCheckout: jest.fn(), authorizedCheckout: jest.fn(), admitAssistedCheckoutClaim: jest.fn(), checkoutSource: () => 'shared',
}));
jest.mock('../../../src/server/guest-checkout.mjs', () => ({
  assistedCheckoutChannel: 'staff-assisted', isCheckoutChannel: () => true, validCheckoutKey: () => true,
  previewCheckoutConfig: () => ({ origin: 'https://preview.example', dispatchVenue: 'test' }),
  prepareGuestCheckout: jest.fn(), guestCheckoutSummary: jest.fn(), startGuestCheckout: jest.fn(),
  retryGuestCheckout: jest.fn(), recoverGuestCheckout: jest.fn(), stripeTestCheckout: jest.fn(), linkStripeSession: jest.fn(),
  checkAssistedSandboxBill: jest.fn(), cancelAssistedSandboxBill: jest.fn(), renderAssistedPayQr: jest.fn(), submitAssistedSandboxBill: jest.fn(),
}));
jest.mock('../../../src/server/guest-food-progress.mjs', () => ({ readSandboxFoodProgress: jest.fn() }));
jest.mock('../../../src/server/table-qr.mjs', () => ({ resolveTableQr: jest.fn() }));
jest.mock('../../../src/server/staff-db.mjs', () => ({ staffDatabase: async () => ({ collection: () => ({ findOne: async () => null }) }) }));
jest.mock('../../../src/server/cart-review.mjs', () => ({ parseGuestCheckoutCart: value => value, parseCartReview: value => value }));
jest.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: 'test-session' }) }) }));
jest.mock('../../../src/server/staff-session.mjs', () => ({ readIdentity: jest.fn(), sessionCookie: 'staff-test', settings: () => ({}) }));

const key = 'a'.repeat(64), token = 'T'.repeat(43), device = 'b'.repeat(64);
const table = { venueId: 'test', tableId: 't1' };
const post = (action, { channel = token, cookie = false, fields = {} } = {}) => POST(new Request('https://preview.example', {
  method: 'POST', headers: { origin: 'https://preview.example', 'content-type': 'application/json',
    ...(cookie && { cookie: `${receiptCookieName(channel, key, true)}=${device}` }) },
  body: JSON.stringify({ key, action, ...fields }),
}), { params: Promise.resolve({ tableToken: channel }) });
beforeEach(() => {
  authorizedCheckout.mockResolvedValue(null);
  admitCheckout.mockResolvedValue(true);
  resolveTableQr.mockResolvedValue(table);
  prepareGuestCheckout.mockResolvedValue({ kind: 'prepared', receiptGranted: true });
});

test('a copied QR payment link grants no API access to status, progress, opening or retry', async () => {
  for (const action of ['open', 'status', 'retry', 'progress'])
    expect((await post(action, { cookie: true })).status).toBe(404);
  expect(guestCheckoutSummary).not.toHaveBeenCalled();
  expect(startGuestCheckout).not.toHaveBeenCalled();
  expect(retryGuestCheckout).not.toHaveBeenCalled();
  expect(recoverGuestCheckout).not.toHaveBeenCalled();
  expect(readSandboxFoodProgress).not.toHaveBeenCalled();
});

test('preflight sets a secure browser cookie before allowing prepare or assisted claim to write', async () => {
  for (const [action, channel] of [['prepare', token], ['claim', 'staff-assisted']]) {
    const response = await post(action, { channel, fields: { cart: {} } });
    expect(response.status).toBe(428);
    expect(response.headers.get('set-cookie')).toMatch(/^__Host-s15-.*; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000; Secure$/);
  }
  expect(prepareGuestCheckout).not.toHaveBeenCalled();
  expect(admitAssistedCheckoutClaim).not.toHaveBeenCalled();
  admitAssistedCheckoutClaim.mockResolvedValueOnce('claimed').mockResolvedValueOnce('unavailable').mockResolvedValueOnce('rate_limited');
  expect((await post('claim', { channel: 'staff-assisted', cookie: true })).status).toBe(200);
  expect((await post('claim', { channel: 'staff-assisted', cookie: true })).status).toBe(404);
  const throttled = await post('claim', { channel: 'staff-assisted', cookie: true });
  expect(throttled.status).toBe(429);
  expect(throttled.headers.get('retry-after')).toBe('300');
  expect(await throttled.json()).toEqual({ kind: 'rate_limited' });
  expect(admitAssistedCheckoutClaim).toHaveBeenCalledTimes(3);
  expect(admitAssistedCheckoutClaim).toHaveBeenCalledWith(expect.anything(), 'staff-assisted', key, device, 'test', 'shared');
  expect(startGuestCheckout).not.toHaveBeenCalled();
  expect(recoverGuestCheckout).not.toHaveBeenCalled();
  expect((await post('prepare', { cookie: true, fields: { cart: {} } })).status).toBe(200);
});

test('costly actions fail closed, paid status and progress remain available without a provider quota', async () => {
  authorizedCheckout.mockResolvedValue({ _id: 'bill', table });
  admitCheckout.mockResolvedValueOnce(false).mockRejectedValueOnce(Error('limiter down'));
  const limited = await post('open', { cookie: true });
  expect(limited.status).toBe(429);
  expect(limited.headers.get('retry-after')).toBe('300');
  expect((await post('retry', { cookie: true })).status).toBe(503);
  expect(startGuestCheckout).not.toHaveBeenCalled();
  expect(retryGuestCheckout).not.toHaveBeenCalled();
  authorizedCheckout.mockResolvedValue({ _id: 'bill', table, paidConfirmedAt: new Date() });
  recoverGuestCheckout.mockResolvedValue({ kind: 'paid' });
  guestCheckoutSummary.mockResolvedValue({ table, totalCents: 500, lines: [] });
  readSandboxFoodProgress.mockResolvedValue('ready');
  expect((await post('status', { cookie: true })).status).toBe(200);
  expect((await post('progress', { cookie: true })).status).toBe(200);
  expect(admitCheckout).toHaveBeenCalledTimes(2);
});


test('staff status uses its authenticated venue route, not the guest grant or claim', async () => {
  const scope = staffScope({ issuer: 'test', subject: 'runner' }, 'test');
  const request = (origin = 'https://preview.example', venueId = 'test', requestScope = scope) => staffPost(new Request(origin, {
    method: 'POST', headers: { origin, 'content-type': 'application/json', ...(requestScope && { 'X-Staff-Scope': requestScope }) },
    body: JSON.stringify({ key, action: 'status' }),
  }), { params: Promise.resolve({ venueId }) });
  readIdentity.mockResolvedValue(null);
  expect((await request()).status).toBe(401);
  expect(checkAssistedSandboxBill).not.toHaveBeenCalled();
  readIdentity.mockResolvedValue({ issuer: 'test', subject: 'runner' });
  expect((await request('https://untrusted.example')).status).toBe(403);
  expect((await request('https://preview.example', 'other')).status).toBe(404);
  for (const requestScope of ['', staffScope({ issuer: 'test', subject: 'different-staff' }, 'test'), staffScope({ issuer: 'test', subject: 'runner' }, 'other')]) {
    const denied = await request('https://preview.example', 'test', requestScope);
    expect(denied.status).toBe(409);
    expect(denied.headers.get('x-staff-scope-changed')).toBe('1');
  }
  expect(checkAssistedSandboxBill).not.toHaveBeenCalled();
  checkAssistedSandboxBill.mockResolvedValueOnce({ kind: 'forbidden' })
    .mockResolvedValueOnce({ kind: 'rate_limited' })
    .mockResolvedValueOnce({ kind: 'paid', dispatch: 'sent', bill: { totalCents: 800 } });
  expect((await request()).status).toBe(403);
  const limited = await request();
  expect(limited.status).toBe(429);
  expect(limited.headers.get('retry-after')).toBe('300');
  const paid = await request();
  expect(paid.status).toBe(200);
  expect(await paid.json()).toEqual({ kind: 'paid', dispatch: 'sent', bill: { totalCents: 800 } });
  expect(admitAssistedCheckoutClaim).not.toHaveBeenCalled();
  expect(authorizedCheckout).not.toHaveBeenCalled();
});

test.each(['submit', 'cancel'])('assisted %s rejects a switched staff workspace before any bill operation', async action => {
  readIdentity.mockResolvedValue({ issuer: 'test', subject: 'new-staff' });
  const prior = staffScope({ issuer: 'test', subject: 'original-staff' }, 'test');
  const denied = await staffPost(new Request('https://preview.example', {
    method: 'POST', headers: { origin: 'https://preview.example', 'content-type': 'application/json', 'X-Staff-Scope': prior },
    body: JSON.stringify({ key, action, table: 't1', cart: {} }),
  }), { params: Promise.resolve({ venueId: 'test' }) });
  expect(denied.status).toBe(409);
  expect(await denied.json()).toEqual({ kind: 'scope_changed' });
  expect(cancelAssistedSandboxBill).not.toHaveBeenCalled();
  expect(submitAssistedSandboxBill).not.toHaveBeenCalled();
});
