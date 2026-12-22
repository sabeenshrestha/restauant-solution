'use client';

import './service-ledger.css';

// The built-in Next error boundary uses inline styles; keep the fallback
// compatible with enforced CSP and avoid exposing internal diagnostics.
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en-AU">
      <body>
        <main>
          <h1>Something went wrong</h1>
          <p>Try again or return home.</p>
          <button type="button" onClick={reset}>Try again</button>
          <a href="/">Return home</a>
        </main>
      </body>
    </html>
  );
}
