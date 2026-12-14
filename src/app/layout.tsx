import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './service-ledger.css';

export const metadata: Metadata = { title: 'Restaurant Solution' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-AU">
      <body>{children}</body>
    </html>
  );
}
