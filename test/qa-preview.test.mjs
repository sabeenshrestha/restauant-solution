import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { appEnvironment, includePreviewPath, parsePreviewArgs } from '../scripts/qa/config.mjs';
import { guestPolicy, guestServer, qaPath, staffServer } from '../scripts/qa/proxy.mjs';

const feedback = `/feedback/${'a'.repeat(43)}`;
const ordering = `/t/${'b'.repeat(43)}`;
const publicOrigin = 'https://phone-test.example.test';
const paths = new Set([feedback, ordering]);

test('QA preview defaults to isolated loopback ports and refuses unsafe or ambiguous configuration', () => {
  const base = parsePreviewArgs([]);
  assert.equal(base.ref, 'develop');
  assert.equal(base.staffPort, 34910);
  assert.equal(base.guestPort, 34911);
  assert.equal(base.publicOrigin, '');
  assert.equal(base.minutes, 30);
  assert.equal(parsePreviewArgs(['--public-origin', publicOrigin, '--ref', 'feature/test']).publicOrigin, publicOrigin);
  for (const args of [['--host','0.0.0.0'],['--database','real-db'],['--minutes','91'],
    ['--staff-port','34911'],['--mongo-port','80'],['--ref'],['--ref','main','--ref','develop'],
    ['--public-origin','http://phone.example.test'],['--public-origin','https://a.example.test/a'],
    ['--public-origin','https://a:b@a.example.test'],['--public-origin','https://a.example.test/?x=1']])
    assert.throws(() => parsePreviewArgs(args));
  for (const path of ['.env','.env.local','src/.env.production','scripts/secrets.txt','src/credential.pem','src/foo/.next/a',
    'DOC/openapi.yaml','src/node_modules/package.json','src/app/cached.tsbuildinfo','private/credentials.json'])
    assert.equal(includePreviewPath(path), false, path);
  for (const path of ['package.json','package-lock.json','src/app/page.tsx','scripts/feedback-index.mjs','public/logo.svg'])
    assert.equal(includePreviewPath(path), true, path);
  const env = appEnvironment({ mode:'production',origin:publicOrigin,uri:'mongodb://127.0.0.1:34914',database:'restaurant_qa',
    issuer:'https://test-issuer.example',key:'fixture-key' });
  assert.equal(env.FEEDBACK_QR_ENABLED,'true');
  assert.equal(env.FEEDBACK_EMAIL_ENABLED,'false');
  assert.equal(env.RESEND_API_KEY,undefined);
  assert.equal(env.STRIPE_SECRET_KEY,undefined);
});

test('the local phone command reads the tunnel origin, never replacing the ordinary app configuration', () => {
  const env = { QA_GUEST_PUBLIC_ORIGIN: publicOrigin, STAFF_APP_URL: 'https://staff.example.test' };
  assert.equal(parsePreviewArgs([], env).publicOrigin, '');
  assert.equal(parsePreviewArgs(['--phone', '--ref', 'feature/test'], env).publicOrigin, publicOrigin);
  assert.equal(parsePreviewArgs(['--phone', '--public-origin', 'https://explicit.example.test'], env).publicOrigin,
    'https://explicit.example.test');
  assert.throws(() => parsePreviewArgs(['--phone'], {}), /QA_GUEST_PUBLIC_ORIGIN/);
  assert.throws(() => parsePreviewArgs(['--phone'], { QA_GUEST_PUBLIC_ORIGIN: 'not a URL' }), /bare HTTPS/);
  assert.throws(() => parsePreviewArgs(['--phone'], { QA_GUEST_PUBLIC_ORIGIN: 'http://tunnel.example.test' }), /bare HTTPS/);
  assert.throws(() => parsePreviewArgs(['--phone'], { ...env, VERCEL: '1', VERCEL_ENV: 'preview' }), /local computer/);
  assert.throws(() => parsePreviewArgs(['--phone'], { ...env, VERCEL: '1', VERCEL_ENV: 'production' }), /local computer/);
  assert.equal(parsePreviewArgs([], { ...env, VERCEL: '1', VERCEL_ENV: 'production' }).publicOrigin, '');
});

test('phone proxy allows only issued guest routes, same-origin feedback and static assets', () => {
  const allow = (method,url,origin=publicOrigin) => guestPolicy({ method,url,origin,publicOrigin,paths });
  assert.ok(allow('GET',`${feedback}?_rsc=1`));
  assert.ok(allow('HEAD',ordering));
  assert.ok(allow('GET','/_next/static/chunks/app/feedback/%5BfeedbackToken%5D/page.js'));
  assert.ok(allow('POST',`/api/v1${feedback}/cases`));
  assert.ok(!allow('POST',`/api/v1${feedback}/cases`,'https://other.example.test'));
  assert.ok(!allow('POST',`/api/v1${ordering}/cases`));
  const review = `/api/v1/tables/${ordering.split('/').at(-1)}/cart-review`;
  assert.ok(allow('POST',review));
  assert.ok(!allow('POST',review,'https://other.example.test'));
  assert.ok(!allow('POST','/api/v1/tables/unissued/cart-review'));
  assert.ok(!allow('POST',review.replace('cart-review', 'orders')));
  const water = review.replace('cart-review', 'requests');
  assert.ok(allow('POST', water));
  assert.ok(!allow('POST', water, 'https://not-the-preview.example'));
  assert.ok(!allow('POST', '/api/v1/tables/unissued/requests'));
  assert.ok(!allow('GET', water));
  assert.ok(!allow('PATCH', '/api/v1/venues/qa-bistro/requests/123'));


  for (const path of ['/','/staff','/qa/anything','/api/v1/venues/test/settings','/_next/data/private.json',
    '/_next/static/../staff','/_next/static/%2e%2e/staff','/_next/static/%252e%252e/staff','/_next/static/a%2f..%2fstaff',
    '/_next/static/\\staff','//outside.example.test/staff',feedback.replace(/a$/, 'c')])
    assert.equal(allow('GET',path),false,path);
  assert.equal(qaPath('/staff?source=test'),'/staff');
});

test('staff sessions stay in the private proxy and are never forwarded by the phone proxy', async (t) => {
  async function listen(server) {
    await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
    return server.address().port;
  }
  const upstream = createServer((req,res) => {
    req.resume();
    const headers = { 'Content-Type': 'application/json' };
    if (req.method === 'POST' && req.url === '/staff/venues/qa-bistro/management' &&
        req.headers['next-action'] === 'qa-signout' && req.headers.cookie?.includes('restaurant_staff=synthetic'))
      headers['Set-Cookie'] = ['restaurant_staff=; Max-Age=0; Path=/','restaurant_staff_revision=foo; Path=/'];
    res.writeHead(200,headers).end(JSON.stringify({cookie:req.headers.cookie ?? null,
      authorization:req.headers.authorization ?? null, host:req.headers.host, origin:req.headers.origin ?? null,
      url:req.url, nextAction:req.headers['next-action'], rsc:req.headers.rsc ?? null, idempotencyKey:req.headers['idempotency-key'] ?? null}));
  });
  const port = await listen(upstream);
  const secret = randomBytes(7).toString('hex');
  const staff = staffServer({port,localOrigin:'http://127.0.0.1:34910',secret,sessions:{manager:'synthetic'},
    destinations:{manager:'/staff/venues/qa-bistro/management'}});
  const guest = guestServer({port,publicOrigin,paths});
  const privateUrl = `http://127.0.0.1:${await listen(staff)}`;
  const phoneUrl = `http://127.0.0.1:${await listen(guest)}`;
  try {
    assert.equal((await fetch(`${privateUrl}/qa/wrong/manager`,{redirect:'manual'})).status,404);
    const boot = await fetch(`${privateUrl}/qa/${secret}/manager`,{redirect:'manual'});
    assert.equal(boot.status,303);
    const issued = boot.headers.getSetCookie();
    const cookie = issued[0].split(';')[0];
    const cookieName = cookie.split('=')[0];
    assert.match(cookie, /^restaurant_qa_[a-f0-9]{12}=[A-Za-z0-9_-]{32}$/);
    assert.ok(!cookie.includes(secret));
    assert.ok(!cookie.includes('manager'));
    const forged = await fetch(`${privateUrl}/staff`, { headers: { cookie: `${cookieName}=${secret}.manager` } });
    assert.equal((await forged.json()).cookie, null);
    assert.deepEqual(issued.slice(1), [
      'restaurant_staff_revision=manager; SameSite=Strict; Max-Age=1800; Path=/staff/venues/qa-bistro',
      'restaurant_staff_revision=manager; SameSite=Strict; Max-Age=1800; Path=/staff/venues/qa-other',
      'restaurant_staff_revision=manager; SameSite=Strict; Max-Age=1800; Path=/staff/profile',
    ]);
    const inbound = { cookie:`${cookie}; restaurant_staff=real-browser-session`, authorization:'Bearer not-for-preview' };
    const privateResponse = await fetch(`${privateUrl}/staff/venues/qa-bistro/management`,{headers:inbound});
    const privateReply = await privateResponse.json();
    assert.equal(privateReply.cookie,'restaurant_staff=synthetic; restaurant_staff_revision=manager');
    assert.equal(privateReply.authorization,null);
    assert.deepEqual(privateResponse.headers.getSetCookie(), []);
    assert.equal((await fetch(`${phoneUrl}/staff/venues/qa-bistro/management`,{headers:inbound})).status,404);
    for (const path of ['/api/v1/staff/profile','/api/v1/staff/profile/photo']) {
      const reply = await fetch(`${privateUrl}${path}`, { headers:inbound });
      assert.equal((await reply.json()).cookie,'restaurant_staff=synthetic; restaurant_staff_revision=manager');
      assert.equal((await fetch(`${phoneUrl}${path}`,{headers:inbound})).status,404);
    }
    const publicResponse = await fetch(phoneUrl + feedback + '?source=test',{
      headers:{...inbound, rsc:'1'},
    });
    assert.deepEqual(publicResponse.headers.getSetCookie(),[]);
    const publicReply = await publicResponse.json();
    assert.deepEqual(publicReply,{cookie:null,authorization:null,host:'phone-test.example.test',origin:null,
      url:feedback,rsc:null,idempotencyKey:null});
    const submitted = await fetch(phoneUrl + '/api/v1' + feedback + '/cases', {
      method:'POST', headers:{...inbound, origin:publicOrigin, 'idempotency-key':'qa-submission', 'Next-Action':'qa-signout'}, body:'{}',
    });
    assert.equal(submitted.status,200);
    const submission = await submitted.json();
    assert.equal(submission.idempotencyKey, 'qa-submission');
    assert.equal(submission.nextAction, undefined);

    // QA-01: Next.js posts the sign-out action to the current workspace page.
    const action = { method: 'POST', headers: { ...inbound, 'Next-Action': 'qa-signout' }, body: '[]' };
    const api = await fetch(`${privateUrl}/api/v1/staff/profile`, action);
    assert.equal((await api.json()).nextAction, undefined);
    const workspace = `${privateUrl}/staff/venues/qa-bistro/management`;
    const logout = await fetch(workspace, action);
    assert.equal((await logout.json()).nextAction, 'qa-signout');
    assert.deepEqual(logout.headers.getSetCookie(),[
      `${cookieName}=; HttpOnly; SameSite=Strict; Max-Age=0; Path=/`,
      'restaurant_staff_revision=; SameSite=Strict; Max-Age=0; Path=/staff/venues/qa-bistro',
      'restaurant_staff_revision=; SameSite=Strict; Max-Age=0; Path=/staff/venues/qa-other',
      'restaurant_staff_revision=; SameSite=Strict; Max-Age=0; Path=/staff/profile',
    ]);
    const replay = await fetch(`${privateUrl}/staff`, { headers: inbound });
    assert.equal((await replay.json()).cookie, null);
    const staleSave = await fetch(`${privateUrl}/api/v1/staff/profile`, action);
    assert.equal((await staleSave.json()).cookie, null);
    const secondBoot = await fetch(`${privateUrl}/qa/${secret}/manager`, { redirect: 'manual' });
    const secondCookie = secondBoot.headers.getSetCookie()[0].split(';')[0];
    assert.notEqual(secondCookie, cookie);
    const expiry = Date.now() + 1800 * 1000 + 1;
    t.mock.method(Date, 'now', () => expiry);
    const expired = await fetch(`${privateUrl}/staff`, { headers: { cookie: secondCookie } });
    assert.equal((await expired.json()).cookie, null);
    t.mock.restoreAll();
  } finally {
    await Promise.all([upstream,staff,guest].map(server=>new Promise(resolve=>server.close(resolve))));
  }
});
