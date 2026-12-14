import type { ReactNode } from 'react';
import { RestaurantBrand } from '../restaurant-brand';
import './staff.css';

export default function StaffLayout({ children }: { children: ReactNode }) {
  return (
    <main className="staff-shell">
      <div className="staff-card"><RestaurantBrand context="Staff workspace" />{children}</div>
    </main>
  );
}
