import { randomBytes } from 'node:crypto';
import { type NextRequest, NextResponse } from 'next/server';
import { apiAdmission } from './server/api-admission.mjs';
import { feedbackReturn, staffReturnHeader } from './server/staff-return';

function issuerOrigin(value: string | undefined) {
  if (!value) return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && /^[a-z0-9.-]+$/i.test(url.hostname) ? url.origin : '';
  } catch {
    return '';
  }
}

export function securityPolicy(nonce: string, development: boolean, issuer?: string) {
  // Staff sign-in is a same-origin server action followed by an Auth0 redirect.
  // Some browsers also check the final redirected origin against form-action.
  const identity = issuerOrigin(issuer);
  return [
    "default-src 'none'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ''}`,
    development ? "style-src 'self' 'unsafe-inline'" : `style-src 'self' 'nonce-${nonce}'`,
    "style-src-attr 'none'",
    // Published menu photos explicitly accept arbitrary public HTTPS URLs.
    "img-src 'self' https: data: blob:",
    "font-src 'self'",
    development ? "connect-src 'self' ws: wss:" : "connect-src 'self'",
    "object-src 'none'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    `form-action 'self'${identity ? ` ${identity}` : ''}`,
  ].join('; ');
}

export function proxy(request: NextRequest) {
  // Never trust a client-supplied return target or CSP nonce.
  const headers = new Headers(request.headers);
  headers.delete(staffReturnHeader);
  const { pathname, search } = request.nextUrl;
  const target = feedbackReturn(pathname + search);
  if (target) headers.set(staffReturnHeader, target.path);
  const nonce = randomBytes(24).toString('base64');
  const policy = securityPolicy(nonce, process.env.NODE_ENV === 'development', process.env.STAFF_ISSUER);
  headers.set('Content-Security-Policy', policy);
  headers.set('x-nonce', nonce);
  // Pass CSP to Next's renderer as well as the browser, so framework scripts
  // receive the nonce for this document. Root layout opts out of static HTML.
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('Content-Security-Policy', policy);
  response.headers.set('Cache-Control', 'private, no-store');
  if (pathname.startsWith('/api/') || pathname === '/staff/session') {
    return apiAdmission(request, pathname, async () => (await import('./server/staff-db.mjs')).staffDatabase())
      .then(rejected => rejected ?? response);
  }
  return response;
}

export const config = { matcher: ['/((?!_next/static/|_next/image/).*)'] };
