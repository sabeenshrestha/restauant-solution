'use client';
import { useFormStatus } from 'react-dom';
export default function SignInButton() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} aria-live="polite">
      {pending ? 'Signing in…' : 'Sign in'}
    </button>
  );
}
