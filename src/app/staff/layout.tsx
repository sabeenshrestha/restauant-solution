import type { ReactNode } from 'react';
import './staff.css';

export default function StaffLayout({ children }: { children: ReactNode }) {
  return (
    <main className="staff-shell">
      <div className="staff-card">{children}</div>
    </main>
  );
}
