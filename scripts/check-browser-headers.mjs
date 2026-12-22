import assert from 'node:assert/strict';

const origin = process.argv[2] ?? 'http://127.0.0.1:3000';
async function document(path) {
  const response = await fetch(new URL(path, origin), { redirect: 'manual', headers: {
    'x-nonce': 'untrusted', 'content-security-policy': 'script-src *',
  } });
  assert.ok([200, 404].includes(response.status), path);
  assert.equal(response.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(response.headers.get('Referrer-Policy'), 'no-referrer');
  assert.ok(response.headers.get('Permissions-Policy')?.includes('camera=()'));
  assert.match(response.headers.get('Cache-Control') ?? '', /no-store/);
  const csp = response.headers.get('Content-Security-Policy') ?? '';
  const [, nonce] = /script-src[^;]*'nonce-([A-Za-z0-9+/=]+)'/.exec(csp) ?? [];
  assert.ok(nonce, 'missing script nonce: ' + path);
  assert.ok(csp.includes("frame-ancestors 'none'"));
  assert.ok(!csp.includes('unsafe-inline') && !csp.includes('unsafe-eval'));
  assert.ok(!response.headers.has('x-powered-by'));
  const html = await response.text();
  if (path === '/missing-browser-policy-route') {
    assert.ok(html.includes('Page not found'));
    assert.ok(!/<style\b/i.test(html), 'error page must not emit inline styles');
  }
  const scripts = [...html.matchAll(/<script\b[^>]*>/gi)].map(match => match[0]);
  assert.ok(scripts.length > 0, 'no script tags: ' + path);
  for (const script of scripts) assert.ok(script.includes(`nonce="${nonce}"`), 'script lacks matching nonce: ' + path);
  return nonce;
}

const nonces = await Promise.all(['/', '/', '/staff', '/missing-browser-policy-route', '/t/not-a-table-code', '/feedback/not-a-feedback-code'].map(document));
assert.equal(new Set(nonces).size, nonces.length, 'document nonces must not be cached or repeated');
console.log('Security headers and unique matching document nonces verified for home, staff, missing page and invalid guest QR routes');
