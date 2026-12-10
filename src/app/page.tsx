import Link from 'next/link';

export default function Home() {
  return (
    <main>
      <h1>Restaurant Solution</h1>
      <p>Dine-in service and feedback</p>
      <Link href="/staff">Staff sign-in</Link>
    </main>
  );
}
