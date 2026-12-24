import { createHash, randomBytes } from 'node:crypto';
import { createServer, request } from 'node:http';

const asset = /^\/_next\/static\/[A-Za-z0-9_./\-%\[\]]+$/;
const rolePaths = new Set(['super_admin', 'manager', 'cook', 'runner', 'outside']);

export function qaPath(raw) {
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.startsWith('//')) return '';
  const path = raw.split('?')[0];
  const normalized = path.replace(/%5B/ig, '[').replace(/%5D/ig, ']');
  if (normalized.includes('%') || normalized.includes('\\') || normalized.split('/').some(x => x === '..' || x === '.'))
    return '';
  return normalized;
}

export function guestPolicy({ method, url, origin, publicOrigin, paths }) {
  const path = qaPath(url);
  const read = method === 'GET' || method === 'HEAD';
  if (read) return paths.has(path) || asset.test(path);
  if (method !== 'POST' || origin !== publicOrigin) return false;
  const tableWrite = /^\/api\/v1\/tables\/([A-Za-z0-9_-]+)\/(?:cart-review|requests)$/.exec(path);
  if (tableWrite) return paths.has(`/t/${tableWrite[1]}`);
  return path.startsWith('/api/v1/feedback/') && path.endsWith('/cases') &&
    paths.has(path.slice('/api/v1'.length, -'/cases'.length));
}

const previewVenuePaths = ['/staff/venues/qa-bistro', '/staff/venues/qa-other', '/staff/profile'];
const revisions = (value, maxAge) => previewVenuePaths.map(path =>
  `restaurant_staff_revision=${value}; SameSite=Strict; Max-Age=${maxAge}; Path=${path}`);

const guestHeaders = ['accept', 'accept-language', 'content-type', 'content-length', 'origin', 'user-agent', 'idempotency-key'];
const staffHeaders = [...guestHeaders, 'if-match', 'x-staff-scope', 'x-staff-revision', 'next-router-state-tree', 'rsc', 'next-url'];

function send(req, res, port, origin, { cookies, cookieName, endSession, guest = false } = {}) {
  const target = new URL(origin);
  const headers = { host: target.host, 'x-forwarded-host': target.host,
    'x-forwarded-proto': target.protocol.slice(0, -1) };
  for (const name of guest ? guestHeaders : staffHeaders) {
    if (req.headers[name] !== undefined) headers[name] = req.headers[name];
  }
  // Next.js dispatches sign-out by action ID on the current staff page.
  if (!guest && req.method === 'POST' && /^\/staff(?:[/?]|$)/.test(req.url) && req.headers['next-action']) {
    headers['next-action'] = req.headers['next-action'];
  }
  if (cookies) headers.cookie = cookies;
  const upstream = request({ host: '127.0.0.1', port, path: guest ? req.url.split('?')[0] : req.url, method: req.method, headers }, response => {
    const outbound = { ...response.headers };
    const changed = outbound['set-cookie'] ?? [];
    delete outbound['set-cookie'];
    if (cookieName && changed.some(value => /^restaurant_staff=(?:;|$)/.test(value))) {
      endSession?.();
      // Never modify real application cookies, even when the preview uses the same loopback host.
      outbound['set-cookie'] = [`${cookieName}=; HttpOnly; SameSite=Strict; Max-Age=0; Path=/`, ...revisions('', 0)];
    }
    res.writeHead(response.statusCode, outbound);
    response.pipe(res);
  });
  upstream.on('error', () => {
    if (!res.headersSent) res.writeHead(502);
    res.end();
  });
  req.pipe(upstream);
}

export function guestServer({ port, publicOrigin, paths }) {
  return createServer((req, res) => {
    if (!guestPolicy({ method: req.method, url: req.url, origin: req.headers.origin, publicOrigin, paths })) {
      res.writeHead(404, { 'Cache-Control': 'no-store' }).end();
      return;
    }
    send(req, res, port, publicOrigin, { guest: true });
  });
}

export function staffServer({ port, localOrigin, secret, sessions, issueSession, destinations, maxAge = 1800 }) {
  // Each launch uses an independent cookie namespace and opaque browser grants.
  // Keep the bootstrap link and role entirely server-side, and store only grant digests.
  const cookieName = `restaurant_qa_${randomBytes(6).toString('hex')}`;
  const grants = new Map();
  const digest = (value) => createHash('sha256').update(value).digest('hex');
  const issueGrant = async (role) => {
    const now = Date.now();
    for (const [id, grant] of grants) if (grant.expiresAt <= now) grants.delete(id);
    // Bound local QA state; reject excessive new grants instead of evicting live staff.
    if (grants.size >= 128) return null;
    const value = randomBytes(24).toString('base64url');
    const id = digest(value);
    const grant = { role, expiresAt: now + maxAge * 1000 };
    grants.set(id, grant);
    try { grant.session = issueSession ? await issueSession(role) : sessions[role]; }
    catch { grants.delete(id); return null; }
    return value;
  };
  return createServer(async (req, res) => {
    const path = qaPath(req.url);
    if (!path) { res.writeHead(404).end(); return; }
    const prefix = `/qa/${secret}/`;
    if (path.startsWith(prefix)) {
      const role = path.slice(prefix.length);
      if (req.method !== 'GET' || !rolePaths.has(role) || (!issueSession && !sessions[role])) { res.writeHead(404).end(); return; }
      const grant = await issueGrant(role);
      if (!grant) { res.writeHead(429, { 'Cache-Control': 'no-store' }).end(); return; }
      // Scope the browser-readable revision to fixture venue paths, not the real app’s /staff cookie.
      res.writeHead(303, { 'Set-Cookie': [`${cookieName}=${grant}; HttpOnly; SameSite=Strict; Max-Age=${maxAge}; Path=/`, ...revisions(role, maxAge)],
        Location: destinations[role], 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).end();
      return;
    }
    if (path === '/qa' || path.startsWith('/qa/')) { res.writeHead(404).end(); return; }
    const cookie = req.headers.cookie?.split(';').map(x => x.trim()).find(x => x.startsWith(`${cookieName}=`));
    const value = cookie?.slice(cookieName.length + 1) ?? '';
    const id = /^[A-Za-z0-9_-]{32}$/.test(value) ? digest(value) : null;
    const grant = id ? grants.get(id) : undefined;
    if (grant && grant.expiresAt <= Date.now()) grants.delete(id);
    const role = grant && grant.expiresAt > Date.now() ? grant.role : '';
    const session = rolePaths.has(role) && (path === '/staff' || path.startsWith('/staff/') || path.startsWith('/api/v1/venues/') || path === '/api/v1/staff/profile' || path === '/api/v1/staff/profile/photo')
      ? grant.session : undefined;
    send(req, res, port, localOrigin, { cookies: session ? `restaurant_staff=${session}; restaurant_staff_revision=${role}` : undefined, cookieName,
      endSession: id ? () => grants.delete(id) : undefined });
  });
}
