import { feedbackReturn } from '../../server/staff-return';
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
  const target = feedbackReturn(returnTo);
  const message =
    state && Object.hasOwn(messages, state) ? messages[state] : undefined;
  return (
    <>
      <h1>Staff sign-in</h1>
      <p>Use your staff account to open your venue workspace.</p>
      {message && <p role="alert">{message}</p>}
      <form action={signIn}>
        {target && <input type="hidden" name="returnTo" value={target.path} />}
        <SignInButton />
      </form>
    </>
  );
}
