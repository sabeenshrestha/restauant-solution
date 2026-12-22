import { beforeEach, expect, jest, test } from '@jest/globals';
import { cookies } from 'next/headers';
import { staffSessionStatus } from '../../../src/server/staff-session.mjs';
import { GET, POST } from '../../../src/app/staff/session/route';
import { staffRevisionCookie } from '../../../src/state/staff-session-revision';

jest.mock('next/headers', () => ({ cookies: jest.fn() }));
jest.mock('../../../src/server/staff-session.mjs', () => ({
  staffSessionStatus: jest.fn(), settings: () => ({ origin: 'https://bistro.example.test' }), sessionCookie: 'session',
}));
const origin = 'https://bistro.example.test';
const req = (method, revision = 'revision', source = origin) =>
  new Request(`${origin}/staff/session`, { method, headers: { 'X-Staff-Revision': revision, origin: source } });
beforeEach(() => {
  jest.resetAllMocks();
  cookies.mockResolvedValue({ get: name => ({ value: name === staffRevisionCookie ? 'revision' : 'cookie' }) });
  staffSessionStatus.mockResolvedValue({ identity: { subject: 'private-account' }, expiresAt: 123 });
});
test('status is read only, no-store and does not reveal identity', async () => {
  const response = await GET(req('GET'));
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toEqual({ expiresAt: 123 });
  expect(staffSessionStatus).toHaveBeenCalledWith({ origin }, 'cookie', { activity: false });
});
test('activity is same-origin and stale tabs cannot extend a different browser account', async () => {
  expect((await POST(req('POST', 'revision', 'https://different.example.test'))).status).toBe(403);
  expect((await POST(req('POST', 'old-account'))).status).toBe(401);
  expect(staffSessionStatus).not.toHaveBeenCalled();
  expect((await POST(req('POST'))).status).toBe(200);
  expect(staffSessionStatus).toHaveBeenCalledWith({ origin }, 'cookie', { activity: true });
});
test('expired sessions and DB outages never report an authenticated session', async () => {
  staffSessionStatus.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('private DB diagnostic'));
  expect((await GET(req('GET'))).status).toBe(401);
  const unavailable = await GET(req('GET'));
  expect(unavailable.status).toBe(503);
  expect(await unavailable.json()).toEqual({ error: 'unavailable' });
});
