import { currentStaffRevision, staffRevisionCookie } from '../src/state/staff-session-revision.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import {
  beginLogin,
  flowCookie,
  sessionCookie,
  finishLogin,
  readIdentity,
  settings,
} from '../src/server/staff-session.mjs';
import {
  availableVenues,
  workspaceVenue,
} from '../src/server/staff-access.mjs';

async function loginFixture(t, claims = {}) {
  const issuer = 'https://identity.example.test';
  const config = settings({
    STAFF_ISSUER: issuer,
    STAFF_CLIENT_ID: 'restaurant',
    STAFF_CLIENT_SECRET: 'secret',
    STAFF_APP_URL: 'https://app.example.test',
    STAFF_SESSION_KEY: randomBytes(32).toString('base64'),
  });
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'test', alg: 'RS256' };
  let nonce, challenge;
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const path = new URL(input).pathname;
    if (path === '/.well-known/openid-configuration')
      return Response.json({
        issuer,
        authorization_endpoint: `${issuer}/login`,
        token_endpoint: `${issuer}/token`,
        jwks_uri: `${issuer}/keys`,
      });
    if (path === '/keys') return Response.json({ keys: [jwk] });
    assert.equal(path, '/token');
    assert.equal(
      createHash('sha256')
        .update(init.body.get('code_verifier'))
        .digest('base64url'),
      challenge,
    );
    const token = await new SignJWT({ ...claims, nonce })
      .setProtectedHeader({ alg: 'RS256', kid: 'test' })
      .setIssuer(issuer)
      .setSubject('staff1')
      .setAudience('restaurant')
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(privateKey);
    return Response.json({ id_token: token });
  });
  const values = new Map();
  const jar = {
    get: (name) => (values.has(name) ? { value: values.get(name) } : undefined),
    set(name, value, options) {
      if (options.maxAge === 0) values.delete(name);
      else values.set(name, value);
    },
  };
  async function start(returnTo) {
    const login = await beginLogin(config, returnTo);
    const fields = new URL(login.location).searchParams;
    nonce = fields.get('nonce');
    challenge = fields.get('code_challenge');
    assert.equal(fields.get('prompt'), 'login');
    assert.equal(fields.has('returnTo'), false);
    jar.set(flowCookie, login.transaction, { maxAge: 600 });
    return new URLSearchParams({ state: fields.get('state'), code: 'code' });
  }
  return {
    config,
    jar,
    start,
    changeProviderNonce() {
      nonce = 'different transaction';
    },
  };
}

test('hosted sign-in binds state, PKCE, nonce, issuer, and account to the browser session', async (t) => {
  const { config, jar, start, changeProviderNonce } = await loginFixture(t);
  const callback = await start();
  const transaction = jar.get(flowCookie).value;
  await assert.rejects(
    finishLogin(
      config,
      new URLSearchParams({ state: 'wrong', code: 'code' }),
      jar,
    ),
  );
  await finishLogin(config, callback, jar);
  const session = jar.get(sessionCookie).value;
  assert.deepEqual(await readIdentity(config, session), {
    issuer: config.issuer,
    subject: 'staff1',
  });
  assert.equal(await readIdentity(config, transaction), null);
  assert.equal(await readIdentity(config, session.slice(1)), null);
  const nextCallback = await start();
  changeProviderNonce();
  await assert.rejects(finishLogin(config, nextCallback, jar));
  assert.equal(jar.get(flowCookie), undefined);
  assert.equal(jar.get(sessionCookie).value, session);
});

test('verified sign-in keeps a feedback case destination out of the provider URL', async t => {
  const { config, jar, start } = await loginFixture(t);
  const destination = '/staff/venues/bistro.v2/management/feedback?reference=FB-0123456789ABCDEF01234567';
  const callback = await start(destination);
  // A callback query is not trusted as a source of the destination.
  callback.set('returnTo', '/staff/venues/different/management/feedback?reference=FB-FEDCBA9876543210FEDCBA98');
  assert.equal(await finishLogin(config, callback, jar), destination);
});

test('revisiting a completed callback preserves the signed-in session', async (t) => {
  const { config, jar, start } = await loginFixture(t);
  const callback = await start();
  await finishLogin(config, callback, jar);
  const session = jar.get(sessionCookie).value;
  const revision = jar.get(staffRevisionCookie).value;
  assert.ok(revision);
  assert.equal(currentStaffRevision(`theme=light; ${staffRevisionCookie}=${revision}`), revision);
  assert.equal(currentStaffRevision('theme=light'), null);
  await assert.rejects(
    finishLogin(config, callback, jar),
    /No pending sign-in/,
  );
  assert.equal(jar.get(sessionCookie).value, session);
  assert.equal(jar.get(staffRevisionCookie).value, revision);
  await finishLogin(config, await start(), jar);
  assert.notEqual(jar.get(staffRevisionCookie).value, revision);
  assert.equal((await readIdentity(config, session)).subject, 'staff1');
});

test('an older tab returning first leaves the newer sign-in able to finish', async (t) => {
  const { config, jar, start } = await loginFixture(t);
  const older = await start();
  const newer = await start();
  const pending = jar.get(flowCookie).value;
  await assert.rejects(finishLogin(config, older, jar), /Unrelated sign-in/);
  assert.equal(jar.get(flowCookie).value, pending);
  await finishLogin(config, newer, jar);
  assert.equal(jar.get(flowCookie), undefined);
  assert.equal(
    (await readIdentity(config, jar.get(sessionCookie).value)).subject,
    'staff1',
  );
});

test('only a verified provider email is carried into the staff session', async t => {
  for (const verified of [true, false, 'true']) {
    await t.test(`${String(verified)} (${typeof verified})`, async subtest => {
      const {config, jar, start} = await loginFixture(subtest, {email: 'New@Example.Test', email_verified: verified});
      await finishLogin(config, await start(), jar);
      const identity = await readIdentity(config, jar.get(sessionCookie).value);
      assert.equal(identity.verifiedEmail, verified === true ? 'new@example.test' : undefined);
    });
  }
});

test('venue selection and protected workspace reads reflect membership changes', async () => {
  const id = { _bsontype: 'ObjectId', toString: () => '01' };
  const identity = { issuer: 'managed', subject: 'user' };
  const venue = { _id: id, publicId: 'harbour', name: 'Harbour' };
  const member = { staffId: 'staff', venueId: id, active: true, role: 'cook' };
  const rows = {
    venues: [venue],
    staffIdentities: [
      { _id: 'staff', identityIssuer: 'managed', identitySubject: 'user' },
    ],
    memberships: [member],
  };
  const db = {
    collection(name) {
      const match = (q) =>
        rows[name].filter((row) =>
          Object.entries(q).every(([k, v]) =>
            v?.$in ? v.$in.includes(row[k]) : v?.$ne === false ? row[k] !== false : row[k] === v,
          ),
        );
      return {
        findOne: (q) => match(q)[0],
        find: (q) => ({
          toArray: () => match(q),
          sort: () => ({ toArray: () => match(q) }),
        }),
      };
    },
  };
  assert.deepEqual(await availableVenues(db, identity), [
    { id: 'harbour', name: 'Harbour', workspace: 'kitchen' },
  ]);
  assert.equal(
    (await workspaceVenue(db, identity, 'harbour', 'kitchen')).role,
    'cook',
  );
  assert.equal(
    await workspaceVenue(db, identity, 'harbour', 'management'),
    null,
  );
  assert.equal(
    await workspaceVenue(db, identity, 'another-venue', 'kitchen'),
    null,
  );
  const second = { _bsontype: 'ObjectId', toString: () => '02' };
  rows.venues.push({ _id: second, publicId: 'market', name: 'Market' });
  const secondMembership = { ...member, venueId: second, role: 'runner' };
  rows.memberships.push(secondMembership);
  assert.deepEqual(await availableVenues(db, identity), [
    { id: 'harbour', name: 'Harbour', workspace: 'kitchen' },
    { id: 'market', name: 'Market', workspace: 'runner' },
  ]);
  venue.active = false;
  assert.deepEqual(await availableVenues(db, identity), [
    { id: 'market', name: 'Market', workspace: 'runner' },
  ]);
  assert.equal(await workspaceVenue(db, identity, 'harbour', 'kitchen'), null);
  venue.active = true;
  assert.equal((await workspaceVenue(db, identity, 'harbour', 'kitchen')).role, 'cook');
  secondMembership.active = false;
  member.active = false;
  assert.deepEqual(await availableVenues(db, identity), []);
  assert.equal(await workspaceVenue(db, identity, 'harbour', 'kitchen'), null);
});
