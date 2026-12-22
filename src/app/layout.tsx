import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './service-ledger.css';

// Per-response CSP nonces cannot be used with statically cached HTML.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Restaurant Solution' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-AU">
      <body>{children}</body>
    </html>
  );
}
