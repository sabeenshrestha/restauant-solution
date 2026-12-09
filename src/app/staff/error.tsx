'use client';
export default function StaffError({ reset }: { reset: () => void }) {
  return (
    <>
      <h1>Staff access unavailable</h1>
      <p>We couldn’t check venue access. Try again in a moment.</p>
      <button type="button" onClick={reset}>
        Try again
      </button>
    </>
  );
}
