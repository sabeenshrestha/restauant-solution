import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { feedbackReturn, staffVenueLanding } from '../../server/staff-return';
import { readIdentity, sessionCookie, settings } from '../../server/staff-session.mjs';
import { signIn } from './actions';
import SignInButton from './sign-in-button';

const messages: Record<string, string> = {
  unavailable:
    'Staff sign-in is unavailable. Try again or contact your venue manager.',
  failed: 'Sign-in could not be completed. Please try again.',
  expired: 'Your session has expired. Sign in again to continue.',
};

export default async function StaffSignIn({
  searchParams,
}: {
  searchParams: Promise<{ state?: string; returnTo?: string | string[] }>;
}) {
  const { state, returnTo } = await searchParams;
  const cookie = (await cookies()).get(sessionCookie)?.value;
  if (cookie && await readIdentity(settings(), cookie)) {
    redirect(staffVenueLanding(returnTo));
  }

  const target = feedbackReturn(returnTo);
  const message =
    state && Object.hasOwn(messages, state) ? messages[state] : undefined;
  return (
    <section className="s01-access" aria-labelledby="staff-sign-in-title">
      <div className="s01-access-mark" aria-hidden="true">
        <svg aria-hidden="true" viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3" />
        </svg>
      </div>
      <p className="rs-eyebrow">Staff access</p>
      <h1 id="staff-sign-in-title">Staff sign-in</h1>
      <p>Use your staff account to open your venue workspace.</p>
      {message && <div className="s01-notice" role="alert">
        <strong>{state === 'expired' ? 'Session expired' : 'Sign-in problem'}</strong>
        <p>{message}</p>
      </div>}
      <form action={signIn}>
        {target && <input type="hidden" name="returnTo" value={target.path} />}
        <SignInButton />
      </form>
      <p className="s01-access-note">On a shared device, sign out when you finish your shift.</p>
    </section>
  );
}
