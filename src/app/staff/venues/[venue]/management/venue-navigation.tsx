'use client';

import Link from 'next/link';
import { useSelectedLayoutSegment } from 'next/navigation';
import type { ReactNode } from 'react';
import { VenueLabel, type VenueIconName } from './venue-icon';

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
  const links: (readonly [string, string, VenueIconName])[] = [
    ['Overview', '', 'overview'],
    ...(admin ? [['Add venue', 'add-venue', 'addVenue'] as const] : []),
    ['Venue configuration', 'settings', 'venue'],
    ['Service hours', 'settings#service-hours', 'hours'],
    ['Floors & tables', 'settings#floors-tables', 'tables'],
    ['Stations', 'settings#stations', 'stations'],
    ...(current === 'settings' ? [['Feedback email', 'settings#feedback-settings', 'mail'] as const] : []),
    ['Staff directory', 'staff', 'staff'],
    ['Table assignments', 'table-assignments', 'assignments'],
    ['Ordering controls', 'ordering', 'ordering'],
    ['Publish menu', 'menu', 'menu'],
    ...(admin ? [['QR card library', 'qr-library', 'cardLibrary'] as const] : []),
    ...(admin ? [['Table ordering QR codes', 'table-qr', 'qr'] as const] : []),
    ...(admin && feedbackQr ? [['Feedback QR code', 'feedback-qr', 'feedbackQr'] as const] : []),
    ['Feedback inbox', 'feedback', 'feedback'],
    ['Audit history', 'audit', 'audit'],
  ];
  return <aside className="s08-sidebar">
    <div className="s08-role"><strong>{venueName}</strong><span>{roleLabel}</span></div>
    <nav aria-label="Venue navigation">
      {links.map(([label, path, icon]) => current === path
        ? <span key={path} className="s08-current" aria-current="page"><VenueLabel icon={icon}>{label}</VenueLabel></span>
        : <Link key={path} href={path ? `${base}/${path}` : base} prefetch={false} onNavigate={beforeNavigate}><VenueLabel icon={icon}>{label}</VenueLabel></Link>)}
      <Link href="/staff/venues" prefetch={false} onNavigate={beforeNavigate}><VenueLabel icon="access">Venue access</VenueLabel></Link>
    </nav>
  </aside>;
}

export function ManagementFrame({ children, ...props }: Omit<NavigationProps, 'current'> & { children: ReactNode }) {
  const page = useSelectedLayoutSegment();
  // The menu editor supplies the same navigation with its unsaved-draft guard.
  if (page === 'menu') return children;
  return <div className={page === 'settings' ? 's08-layout s04-workspace' : 's08-layout'}>
    <VenueNavigation {...props} current={page ?? ''} />
    <div className="management-content">{children}</div>
  </div>;
}
