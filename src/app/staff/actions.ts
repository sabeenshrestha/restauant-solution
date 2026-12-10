'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import {
  beginLogin,
  flowCookie,
  sessionCookie,
  settings,
} from '../../server/staff-session.mjs';

export async function signIn() {
  const jar = await cookies();
  jar.delete(sessionCookie);
  jar.set(flowCookie, '', { path: '/staff/auth/callback', maxAge: 0 });
  let destination: string;
  try {
    const config = settings();
    const login = await beginLogin(config);
    jar.set(flowCookie, login.transaction, {
      httpOnly: true,
      secure: config.secure,
      sameSite: 'lax',
      path: '/staff/auth/callback',
      maxAge: 600,
    });
    destination = login.location;
  } catch {
    destination = '/staff?state=unavailable';
  }
  redirect(destination);
}

export async function signOut() {
  const jar = await cookies();
  jar.delete(sessionCookie);
  jar.set(flowCookie, '', { path: '/staff/auth/callback', maxAge: 0 });
  redirect('/staff');
}
