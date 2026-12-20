import type { ReactNode } from 'react';

// Local outline artwork: no icon font, image requests or third-party package.
const outline = {
  orderLookup: 'M4 3h12v8M4 3v18h5m-2-13h6m-6 4h3m8 6 3 3m-1-6a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  refund: 'M5 8a8 8 0 1 1-1 8M4 4v5h5m6 1h-4a2 2 0 0 0 0 4h2a2 2 0 0 1 0 4H9m3-10v12',
  transfer: 'M3 8h17m-4-4 4 4-4 4M21 16H4m4-4-4 4 4 4',
  expediter: 'M3 16h18M5 14a7 7 0 0 1 14 0M12 7V5m-8 14h16',
  checklist: 'M7 4H5v17h14V4h-2M8 3h8v4H8zM8 12l1 1 2-2m2 2h3m-8 4 1 1 2-2m2 2h3',
  overview: 'M3 4h7v7H3zM14 4h7v4h-7zM14 12h7v8h-7zM3 15h7v5H3z',
  addVenue: 'M4 21V4h10v17M2 21h14M7 8h4m-4 4h4m-4 4h4m8-8v8m-4-4h8',
  venue: 'M4 10v11h16V10M3 7l2-4h14l2 4v2a3 3 0 0 1-5 2 3 3 0 0 1-4 0 3 3 0 0 1-4 0 3 3 0 0 1-5-2V7Zm5 0h8m-6 14v-6h4v6',
  hours: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 6v6l4 2',
  tables: 'M4 6h16l2 7H2l2-7Zm1 7v6m14-6v6M8 13l-1 3m9-3 1 3',
  stations: 'M5 3h14v18H5zM5 9h14m-10 4h6m-6 4h6M8 6h.01M12 6h.01m4 0h.01',
  staff: 'M15 19v-2a3 3 0 0 0-3-3H6a3 3 0 0 0-3 3v2m7-7a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm6 2a4 4 0 0 1 5 4v1M17 5a3 3 0 0 1 0 6',
  assignments: 'M8 4H5v17h14V4h-3M8 3h8v4H8zm0 12 2 2 6-6',
  ordering: 'M8 4h8l1 2h3v15H4V6h3zm2 6v7m4-7v7',
  menu: 'M5 3h14v18H5zM9 7h6m-6 5h6m-6 5h6',
  qr: 'M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0v3h3v4m4-7v3h-3m3 4h.01M6 6h1m10 0h1M6 17h1',
  cardLibrary: 'M4 3h12v14H4zM8 21h12V7M7 6h2v2H7zm4 0h2v2h-2zm-4 4h2v2H7zm4 0v3h2',
  feedbackQr: 'M3 4h18v12H10l-5 4v-4H3zM8 8h.01M12 8h.01M16 8h.01m-8 4h8',
  water: 'M12 2c-2.5 4-6 7.7-6 12a6 6 0 0 0 12 0c0-4.3-3.5-8-6-12zM9 15a3 3 0 0 0 3 3',
  feedback: 'M18 8a6 6 0 1 0-12 0v5l-2 3h16l-2-3zm-8 11a2 2 0 0 0 4 0',
  conflict: 'M10.7 4.8a1.5 1.5 0 0 1 2.6 0l7.5 13.1A1.5 1.5 0 0 1 19.5 20h-15a1.5 1.5 0 0 1-1.3-2.1zM12 9v4m0 3h.01',
  audit: 'M5 3v18h14V7l-4-4zM14 3v5h5M8 12h8m-8 3h8m-8 3h5',
  access: 'M4 3h9v18H4zM9 12h.01m5 0h8m-3-3 3 3-3 3',
  mail: 'M3 5h18v14H3zm0 0 9 8 9-8',
  choices: 'M4 7h16M4 17h16M8 4v6m8 4v6',
  person: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m12-12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
} as const;

export type VenueIconName = keyof typeof outline;

export function VenueIcon({ name }: { name: VenueIconName }) {
  return <svg data-venue-icon={name} className="venue-icon" aria-hidden="true" focusable="false"
    viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.7"
    strokeLinecap="round" strokeLinejoin="round"><path d={outline[name]} /></svg>;
}

export function VenueLabel({ icon, children }: { icon: VenueIconName; children: ReactNode }) {
  return <span className="venue-label" title={typeof children === 'string' ? children : undefined}><VenueIcon name={icon} /><span>{children}</span></span>;
}
