import { staffRevisionCookie } from '../state/staff-session-revision.ts';
import { feedbackReturn } from './staff-return.ts';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { EncryptJWT, jwtDecrypt, jwtVerify, createRemoteJWKSet } from 'jose';

const sessionAudience = 'restaurant-staff';
const transactionAudience = 'restaurant-sign-in';
export const sessionCookie = 'restaurant_staff';
export const flowCookie = 'restaurant_login';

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
  } = env;
  if (!issuer || !clientId || !clientSecret || !appUrl || !encoded)
    throw new Error('Staff access is not configured');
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

export async function finishLogin(config, query, jar) {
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
  const seconds = Math.min(
    8 * 3600,
    payload.exp - Math.floor(Date.now() / 1000),
  );
  if (seconds < 1) throw new Error('Expired identity');
  const session = await seal(
    config,
    sessionAudience,
    {
      subject: payload.sub,
      provider: config.issuer,
      ...(payload.email_verified === true && typeof payload.email === 'string' ? { verifiedEmail: payload.email.trim().toLowerCase() } : {}),
    },
    seconds,
  );
  jar.set(sessionCookie, session, {
    httpOnly: true,
    secure: config.secure,
    sameSite: 'lax',
    path: '/',
    maxAge: seconds,
  });
  rotateStaffRevision(jar, config.secure, seconds);
  return feedbackReturn(flow.returnTo)?.path ?? '';
}

export async function readIdentity(config, cookie) {
  if (!cookie) return null;
  try {
    const p = await open(config, sessionAudience, cookie);
    return p.provider === config.issuer &&
      typeof p.subject === 'string' &&
      p.subject
      ? { issuer: p.provider, subject: p.subject, ...(p.verifiedEmail ? { verifiedEmail: p.verifiedEmail } : {}) }
      : null;
  } catch {
    return null;
  }
}
