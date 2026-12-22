import Link from 'next/link';

export default function NotFound() {
  return (
    <main>
      <h1>Page not found</h1>
      <p>This page is unavailable or may have moved.</p>
      <Link href="/">Return home</Link>
    </main>
  );
}
