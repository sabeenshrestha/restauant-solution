import { isIP } from 'node:net';
import { consumeQuota } from './api-quota.mjs';
import { recordSecurityEvent } from './security-monitor.mjs';

const minute = 60000;
const local = new Map();

// Never use raw path parameters, cookies, or user-supplied identifiers as bucket keys.
// Separate polling and provider traffic from writes on shared restaurant Wi-Fi.
export function apiBudget(path, method) {
  if (path.startsWith('/api/internal/')) return ['scheduler', 120];
  if (path.startsWith('/api/v1/webhooks/')) return ['webhook', 1200];
  if (path === '/staff/session') return ['session', 600];
  const read = method === 'GET' || method === 'HEAD';
  if (path.startsWith('/api/v1/tables/')) {
    if (path.endsWith('/checkout')) return ['checkout', 2400];
    return read ? ['menu', 2400] : ['guest-write', 600];
  }
  if (path.startsWith('/api/v1/feedback/')) return ['feedback', 120];
  if (path.endsWith('/contact')) return ['contact', 60];
  return read ? ['staff-read', 1800] : ['staff-write', 600];
}

export async function apiAdmission(request, path, database, env = process.env, now = new Date()) {
  const [group, limit] = apiBudget(path, request.method);
  const ip = env.VERCEL === '1' && request.headers.get('x-vercel-forwarded-for');
  const source = ip && isIP(ip) ? ip : 'shared';
  const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' };
  let allowed;
  if (!env.VERCEL && !env.MONGODB_URI) {
    // Database-free local smoke runs can still check authentication and malformed input.
    const start = Math.floor(now.getTime() / minute);
    const bucket = local.get(group);
    const count = bucket?.start === start ? bucket.count + 1 : 1;
    local.set(group, { start, count });
    allowed = count <= limit;
  } else {
    try {
      allowed = await consumeQuota(await database(), 'apiRateLimits', group, source, limit, now, minute);
    } catch {
      return Response.json({ code: 'unavailable', message: 'Please retry shortly.' },
        { status: 503, headers: { ...headers, 'Retry-After': '5' } });
    }
  }
  if (allowed) return null;
  recordSecurityEvent('request_rate_limited', 'api');
  const wait = Math.ceil((minute - now.getTime() % minute) / 1000);
  return Response.json({ code: 'rate_limited', kind: 'rate_limited', message: 'Too many requests. Please retry shortly.' },
    { status: 429, headers: { ...headers, 'Retry-After': String(wait) } });
}
