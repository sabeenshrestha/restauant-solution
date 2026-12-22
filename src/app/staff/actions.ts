'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { feedbackReturn, staffSignInPath } from '../../server/staff-return';
import {
  beginLogin,
  flowCookie,
  sessionCookie,
  rotateStaffRevision,
  revokeStaffSession,
  settings,
} from '../../server/staff-session.mjs';

export async function signIn(form?: FormData) {
  const returnTo = feedbackReturn(form?.get('returnTo'))?.path ?? '';
  const jar = await cookies();
  const cookie = jar.get(sessionCookie)?.value;
  if (cookie) await revokeStaffSession(settings(), cookie);
  jar.delete(sessionCookie);
  rotateStaffRevision(jar, process.env.NODE_ENV === 'production', 8 * 3600);
  jar.set(flowCookie, '', { path: '/staff/auth/callback', maxAge: 0 });
  let destination: string;
  try {
    const config = settings();
    const login = await beginLogin(config, returnTo);
    jar.set(flowCookie, login.transaction, {
      httpOnly: true,
      secure: config.secure,
      sameSite: 'lax',
      path: '/staff/auth/callback',
      maxAge: 600,
    });
    destination = login.location;
  } catch {
    destination = staffSignInPath('unavailable', returnTo);
  }
  redirect(destination);
}

export async function signOut() {
  const jar = await cookies();
  const cookie = jar.get(sessionCookie)?.value;
  if (cookie) await revokeStaffSession(settings(), cookie);
  jar.delete(sessionCookie);
  rotateStaffRevision(jar, process.env.NODE_ENV === 'production', 8 * 3600);
  jar.set(flowCookie, '', { path: '/staff/auth/callback', maxAge: 0 });
  redirect('/staff');
}
