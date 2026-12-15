'use client';

import Link from 'next/link';
import { useSelectedLayoutSegment } from 'next/navigation';
import type { ReactNode } from 'react';

type NavigationProps = {
  venue: string;
  venueName: string;
  roleLabel: string;
  feedbackQr: boolean;
  current: string;
  beforeNavigate?: (event: { preventDefault(): void }) => void;
};

export function VenueNavigation({ venue, venueName, roleLabel, feedbackQr, current, beforeNavigate }: NavigationProps) {
  const base = `/staff/venues/${encodeURIComponent(venue)}/management`;
  const admin = roleLabel === 'Super Admin';
  const links = [
    ['Overview', ''],
    ...(admin ? [['Add venue', 'add-venue']] : []),
    ['Venue configuration', 'settings'],
    ['Service hours', 'settings#service-hours'],
    ['Floors & tables', 'settings#floors-tables'],
    ['Stations', 'settings#stations'],
    ['Staff directory', 'staff'],
    ['Table assignments', 'table-assignments'],
    ['Ordering controls', 'ordering'],
    ['Publish menu', 'menu'],
    ...(admin ? [['Table ordering QR codes', 'table-qr']] : []),
    ...(admin && feedbackQr ? [['Feedback QR code', 'feedback-qr']] : []),
    ['Feedback inbox', 'feedback'],
    ['Audit history', 'audit'],
  ];
  return <aside className="s08-sidebar">
    <div className="s08-role"><strong>{venueName}</strong><span>{roleLabel}</span></div>
    <nav aria-label="Venue navigation">
      {links.map(([label, path]) => current === path
        ? <span key={path} className="s08-current" aria-current="page">{label}</span>
        : <Link key={path} href={path ? `${base}/${path}` : base} prefetch={false} onNavigate={beforeNavigate}>{label}</Link>)}
      <Link href="/staff/venues" prefetch={false} onNavigate={beforeNavigate}>Venue access</Link>
    </nav>
  </aside>;
}

export function ManagementFrame({ children, ...props }: Omit<NavigationProps, 'current'> & { children: ReactNode }) {
  const page = useSelectedLayoutSegment();
  // The menu editor supplies the same navigation with its unsaved-draft guard.
  if (page === 'menu') return children;
  return <div className="s08-layout">
    <VenueNavigation {...props} current={page ?? ''} />
    <div className="management-content">{children}</div>
  </div>;
}
