import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import {
  finishLogin,
  flowCookie,
  sessionCookie,
  settings,
} from '../../../../server/staff-session.mjs';

export async function GET(request: Request) {
  const jar = await cookies();
  const transaction = jar.get(flowCookie)?.value;
  jar.set(flowCookie, '', { path: '/staff/auth/callback', maxAge: 0 });
  let success = false;
  try {
    const config = settings();
    const { session, seconds } = await finishLogin(
      config,
      new URL(request.url).searchParams,
      transaction,
    );
    jar.set(sessionCookie, session, {
      httpOnly: true,
      secure: config.secure,
      sameSite: 'lax',
      path: '/',
      maxAge: seconds,
    });
    success = true;
  } catch {
    jar.delete(sessionCookie);
  }
  redirect(success ? '/staff/venues' : '/staff?state=failed');
}
