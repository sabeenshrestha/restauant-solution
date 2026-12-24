import { recordSecurityEvent } from './security-monitor.mjs';
import { staffRevisionCookie } from '../state/staff-session-revision.ts';
import { feedbackReturn } from './staff-return.ts';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { staffDatabase } from './staff-db.mjs';
import { EncryptJWT, jwtDecrypt, jwtVerify, createRemoteJWKSet } from 'jose';

const sessionAudience = 'restaurant-staff';
const transactionAudience = 'restaurant-sign-in';
export const sessionCookie = 'restaurant_staff';
export const flowCookie = 'restaurant_login';
export const staffSessionIdleMs = 30 * 60 * 1000;
export const staffSessionMaxSeconds = 8 * 3600;
const sessionCollection = 'staffSessions';
export const staffMfaClaim = 'https://restaurant.sabeenshrestha.info/claims/mfa';
const sessionDigest = id => createHash('sha256').update(id).digest('hex');

export async function issueStaffSession(config, payload, seconds, db = undefined) {
  const lifetime = Math.min(staffSessionMaxSeconds, seconds);
  if (!Number.isSafeInteger(lifetime) || lifetime < 1) throw new Error('Expired identity');
  const now = new Date();
  const id = randomBytes(32).toString('base64url');
  const cookie = await seal(config, sessionAudience, { ...payload, sessionId: id }, lifetime);
  await (db ?? await staffDatabase()).collection(sessionCollection).insertOne({
    _id: sessionDigest(id), issuer: payload.provider, subject: payload.subject,
    createdAt: now, lastActivityAt: now,
    expiresAt: new Date(now.getTime() + lifetime * 1000),
  });
  return cookie;
}

async function sessionClaims(config, cookie, enforceMfa = true) {
  if (!cookie) return null;
  try {
    const payload = await open(config, sessionAudience, cookie);
    if (payload.provider !== config.issuer || typeof payload.subject !== 'string' || !payload.subject ||
        typeof payload.sessionId !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(payload.sessionId) ||
        (enforceMfa && config.requireMfa && payload.mfa !== true)) return null;
    return payload;
  } catch { return null; }
}

function sessionKey(payload) {
  return { _id: sessionDigest(payload.sessionId), issuer: payload.provider, subject: payload.subject };
}

function usableSession(payload, now) {
  return { ...sessionKey(payload), expiresAt: { $gt: now },
    lastActivityAt: { $gt: new Date(now.getTime() - staffSessionIdleMs) } };
}

// Ordinary reads do not extend idle time: background board polling is not staff activity.
export async function staffSessionStatus(config, cookie, { activity = false, db } = {}) {
  const payload = await sessionClaims(config, cookie);
  if (!payload) return null;
  const now = new Date();
  const collection = (db ?? await staffDatabase()).collection(sessionCollection);
  const filter = usableSession(payload, now);
  const row = activity
    ? await collection.findOneAndUpdate(filter, { $max: { lastActivityAt: now } }, { returnDocument: 'after' })
    : await collection.findOne(filter);
  if (!row) return null;
  return {
    identity: { issuer: payload.provider, subject: payload.subject,
      ...(payload.verifiedEmail ? { verifiedEmail: payload.verifiedEmail } : {}) },
    expiresAt: Math.min(row.expiresAt.getTime(), row.lastActivityAt.getTime() + staffSessionIdleMs),
  };
}

export async function revokeStaffSession(config, cookie, db = undefined) {
  const payload = await sessionClaims(config, cookie, false);
  if (!payload) return;
  // Delete, never upsert; a simultaneous activity ping cannot recreate a session.
  await (db ?? await staffDatabase()).collection(sessionCollection).deleteOne(sessionKey(payload));
}

function httpsUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password)
    throw new Error('Invalid provider URL');
  return url;
}

export function settings(env = process.env) {
  const {
    STAFF_ISSUER: issuer,
    STAFF_CLIENT_ID: clientId,
    STAFF_CLIENT_SECRET: clientSecret,
    STAFF_APP_URL: appUrl,
    STAFF_SESSION_KEY: encoded,
    STAFF_MFA_REQUIRED: requireMfa,
  } = env;
  if (!issuer || !clientId || !clientSecret || !appUrl || !encoded)
    throw new Error('Staff access is not configured');
  if (requireMfa !== undefined && !['true', 'false'].includes(requireMfa))
    throw new Error('Invalid staff MFA policy');
  httpsUrl(issuer);
  const app = new URL(appUrl);
  if (
    app.protocol !== 'https:' &&
    !(
      env.NODE_ENV !== 'production' &&
      app.protocol === 'http:' &&
      ['localhost', '127.0.0.1'].includes(app.hostname)
    )
  )
    throw new Error('Invalid application URL');
  const key = Buffer.from(encoded, 'base64');
  if (key.length !== 32) throw new Error('Invalid session key');
  return {
    issuer,
    clientId,
    clientSecret,
    key,
    requireMfa: requireMfa === 'true',
    origin: app.origin,
    secure: app.protocol === 'https:',
    callback: new URL('/staff/auth/callback', app.origin).href,
  };
}

async function metadata(config) {
  const response = await fetch(
    `${config.issuer.replace(/\/$/, '')}/.well-known/openid-configuration`,
    { redirect: 'error', signal: AbortSignal.timeout(8000) },
  );
  if (!response.ok) throw new Error('Discovery failed');
  const value = await response.json();
  if (value.issuer !== config.issuer) throw new Error('Issuer mismatch');
  for (const k of ['authorization_endpoint', 'token_endpoint', 'jwks_uri'])
    httpsUrl(value[k]);
  return value;
}

function seal(config, audience, payload, seconds) {
  return new EncryptJWT(payload)
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
    .setIssuer(config.origin)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + seconds)
    .encrypt(config.key);
}

async function open(config, audience, value) {
  const result = await jwtDecrypt(value, config.key, {
    issuer: config.origin,
    audience,
    keyManagementAlgorithms: ['dir'],
    contentEncryptionAlgorithms: ['A256GCM'],
    requiredClaims: ['exp', 'iat'],
  });
  return result.payload;
}

export async function beginLogin(config, returnTo = '') {
  const target = feedbackReturn(returnTo);
  const provider = await metadata(config);
  const random = () => randomBytes(32).toString('base64url');
  const state = random(),
    nonce = random(),
    verifier = random();
  const url = new URL(provider.authorization_endpoint);
  const fields = {
    client_id: config.clientId,
    redirect_uri: config.callback,
    response_type: 'code',
    scope: 'openid email',
    prompt: 'login',
    state,
    nonce,
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  };
  for (const [k, v] of Object.entries(fields)) url.searchParams.set(k, v);
  return {
    location: url.href,
    transaction: await seal(
      config,
      transactionAudience,
      { state, nonce, verifier, ...(target && { returnTo: target.path }) },
      600,
    ),
  };
}

export function rotateStaffRevision(jar, secure, maxAge) {
  jar.set(staffRevisionCookie, randomUUID(), { path: '/staff', sameSite: 'lax', secure, maxAge });
}

export async function finishLogin(config, query, jar, db = undefined) {
  const transaction = jar.get(flowCookie)?.value;
  if (!transaction) throw new Error('No pending sign-in');
  const flow = await open(config, transactionAudience, transaction);
  if (flow.state !== query.get('state'))
    throw new Error('Unrelated sign-in response');
  jar.set(flowCookie, '', { path: '/staff/auth/callback', maxAge: 0 });
  const code = query.get('code');
  if (!code || query.has('error')) throw new Error('Invalid sign-in response');
  const provider = await metadata(config);
  const encode = (value) =>
    new URLSearchParams({ v: value }).toString().slice(2);
  const credentials = Buffer.from(
    `${encode(config.clientId)}:${encode(config.clientSecret)}`,
  ).toString('base64');
  const res = await fetch(provider.token_endpoint, {
    method: 'POST',
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
    headers: { authorization: `Basic ${credentials}` },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: config.callback,
      code_verifier: flow.verifier,
    }),
  });
  if (!res.ok) throw new Error('Sign-in failed');
  const { id_token: token } = await res.json();
  const { payload } = await jwtVerify(
    token,
    createRemoteJWKSet(new URL(provider.jwks_uri)),
    {
      issuer: config.issuer,
      audience: config.clientId,
      algorithms: ['RS256'],
      requiredClaims: ['exp', 'iat', 'sub', 'nonce'],
      maxTokenAge: '10m',
    },
  );
  if (
    payload.nonce !== flow.nonce ||
    typeof payload.sub !== 'string' ||
    !payload.sub ||
    (((Array.isArray(payload.aud) && payload.aud.length > 1) ||
      payload.azp !== undefined) &&
      payload.azp !== config.clientId)
  )
    throw new Error('Invalid ID token');
  const mfa = payload[staffMfaClaim] === true;
  if (config.requireMfa && !mfa) throw new Error('MFA required');
  const seconds = Math.min(
    staffSessionMaxSeconds,
    payload.exp - Math.floor(Date.now() / 1000),
  );
  if (seconds < 1) throw new Error('Expired identity');
  // A successful replacement login invalidates the browser's previous session.
  await revokeStaffSession(config, jar.get(sessionCookie)?.value, db);
  const session = await issueStaffSession(
    config,
    {
      subject: payload.sub,
      provider: config.issuer,
      ...(mfa && { mfa: true }),
      ...(payload.email_verified === true && typeof payload.email === 'string' ? { verifiedEmail: payload.email.trim().toLowerCase() } : {}),
    },
    seconds,
    db,
  );
  jar.set(sessionCookie, session, {
    httpOnly: true,
    secure: config.secure,
    sameSite: 'lax',
    path: '/',
    maxAge: seconds,
  });
  rotateStaffRevision(jar, config.secure, seconds);
  recordSecurityEvent(mfa ? 'staff_auth_mfa_succeeded' : 'staff_auth_succeeded', 'staff_callback');
  return feedbackReturn(flow.returnTo)?.path ?? '';
}

export async function readIdentity(config, cookie, db = undefined) {
  return (await staffSessionStatus(config, cookie, { db }))?.identity ?? null;
}
