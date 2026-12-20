'use client';

import Link from 'next/link';
import { useSelectedLayoutSegment } from 'next/navigation';
import { type ReactNode, useSyncExternalStore } from 'react';
import { VenueLabel, type VenueIconName } from './venue-icon';

type NavigationProps = {
  venue: string;
  venueName: string;
  roleLabel: string;
  feedbackQr: boolean;
  current: string;
  beforeNavigate?: (event: { preventDefault(): void }) => void;
};

function subscribeToHash(onChange: () => void) {
  window.addEventListener('hashchange', onChange);
  window.addEventListener('popstate', onChange);
  return () => {
    window.removeEventListener('hashchange', onChange);
    window.removeEventListener('popstate', onChange);
  };
}

const settingsSections = ['#service-hours', '#floors-tables', '#stations', '#feedback-settings'];
const readHash = () => window.location.hash;
const serverHash = () => '';

export function VenueRailIdentity({ venueName, roleLabel }: { venueName: string; roleLabel: string }) {
  const initials = venueName.trim().split(/\s+/u).slice(0, 2).map(word => [...word][0]?.toLocaleUpperCase()).join('') || 'V';
  return <div className="s08-role" title={`${venueName} · ${roleLabel}`}>
    <span className="s08-role-badge" aria-hidden="true">{initials}</span>
    <div className="s08-role-text"><strong>{venueName}</strong><span>{roleLabel}</span></div>
  </div>;
}

// Reveal the active link inside its own scroll container without moving the page.
function revealActiveLink(item: HTMLElement | null) {
  const nav = item?.parentElement;
  const aside = nav?.parentElement;
  if (!item || !nav || !aside) return;
  const rect = item.getBoundingClientRect();
  const vertical = aside.getBoundingClientRect();
  const horizontal = nav.getBoundingClientRect();
  if (rect.bottom > vertical.bottom || rect.top < vertical.top)
    aside.scrollTop += rect.top - vertical.top - (aside.clientHeight - rect.height) / 2;
  if (rect.right > horizontal.right || rect.left < horizontal.left)
    nav.scrollLeft += rect.left - horizontal.left - (nav.clientWidth - rect.width) / 2;
}

export function VenueNavigation({ venue, venueName, roleLabel, feedbackQr, current, beforeNavigate }: NavigationProps) {
  const base = `/staff/venues/${encodeURIComponent(venue)}/management`;
  const admin = roleLabel === 'Super Admin';
  const hash = useSyncExternalStore(subscribeToHash, readHash, serverHash);
  const activeSection = settingsSections.includes(hash) ? `settings${hash}` : 'settings';
  const links: (readonly [string, string, VenueIconName])[] = [
    ['Venue configuration', 'settings', 'venue'],
    ['Service hours', 'settings#service-hours', 'hours'],
    ['Floors & tables', 'settings#floors-tables', 'tables'],
    ['Stations', 'settings#stations', 'stations'],
    ['Feedback & alerts', 'settings#feedback-settings', 'mail'],
    ['Overview', '', 'overview'],
    ['Setup checklist', 'setup-checklist', 'checklist'],
    ['Whole-order expediter', 'expediter', 'expediter'],
    ['Refund decision & history', 'refund-decisions', 'refund'],
    ['Order & payment lookup', 'order-lookup', 'orderLookup'],
    ['Transfer one order', 'transfer-order', 'transfer'],
    ...(admin ? [['Add venue', 'add-venue', 'addVenue'] as const] : []),
    ['Staff directory', 'staff', 'staff'],
    ['Floor requests', 'floor-requests', 'water'],
    ['Table assignments', 'table-assignments', 'assignments'],
    ['Ordering controls', 'ordering', 'ordering'],
    ['Publish menu', 'menu', 'menu'],
    ['Browse published menu', 'browse', 'choices'],
    ...(admin ? [['QR card library', 'qr-library', 'cardLibrary'] as const] : []),
    ...(admin ? [['Table ordering QR codes', 'table-qr', 'qr'] as const] : []),
    ...(admin && feedbackQr ? [['Feedback QR code', 'feedback-qr', 'feedbackQr'] as const] : []),
    ['Feedback inbox', 'feedback', 'feedback'],
    ['Offline conflict review', 'conflict-review', 'conflict'],
    ['Audit history', 'audit', 'audit'],
  ];
  return <aside className="s08-sidebar">
    <VenueRailIdentity venueName={venueName} roleLabel={roleLabel} />
    <nav aria-label="Venue navigation">
      {links.map(([label, path, icon]) => {
        if (current === 'settings' && (path === 'settings' || path.startsWith('settings#'))) {
          const selected = path === activeSection;
          // Native fragment links scroll and update browser history without remounting the editor.
          return <a key={path} ref={selected ? revealActiveLink : undefined} href={`${base}/${path === 'settings' ? 'settings#venue-identity' : path}`}
            className={selected ? 's08-current' : undefined} aria-current={selected ? 'location' : undefined}>
            <VenueLabel icon={icon}>{label}</VenueLabel>
          </a>;
        }
        return current === path
          ? <span key={path} ref={revealActiveLink} className={path ? 's08-current' : 's08-current rs-workspace-more'} aria-current="page"><VenueLabel icon={icon}>{label}</VenueLabel></span>
          : <Link key={path} href={path === 'browse' ? `/staff/venues/${encodeURIComponent(venue)}/menu` : path ? `${base}/${path}` : base} className={path ? undefined : 'rs-workspace-more'} prefetch={false} onNavigate={beforeNavigate}><VenueLabel icon={icon}>{label}</VenueLabel></Link>;
      })}
      <Link href="/staff/venues" prefetch={false} onNavigate={beforeNavigate}><VenueLabel icon="access">Venue access</VenueLabel></Link>
    </nav>
  </aside>;
}

export function StaffWorkspaceFrame({ navigation, children, mode = 'sidebar' }: {
  navigation: ReactNode;
  children: ReactNode;
  mode?: 'sidebar' | 'bottom';
}) {
  return <div className={mode === 'bottom' ? 's08-layout rs-workspace-bottom' : 's08-layout rs-workspace-sidebar'}>
    {navigation}
    <div className="management-content">{children}</div>
  </div>;
}

export function ManagementFrame({ children, ...props }: Omit<NavigationProps, 'current'> & { children: ReactNode }) {
  const page = useSelectedLayoutSegment();
  // The menu editor supplies the same frame with its unsaved-draft guard.
  if (page === 'menu' || page === 'cancel-quantity' || page === 'conflict-review') return children;
  return <StaffWorkspaceFrame navigation={<VenueNavigation {...props} current={page ?? ''} />}>
    {children}
  </StaffWorkspaceFrame>;
}
