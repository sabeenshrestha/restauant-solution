import Link from 'next/link';
import { VenueLabel } from './management/venue-icon';
import { QueueViewButton } from './service-filters';

export function RunnerNavigation({ venue, browsing = false }: { venue: string; browsing?: boolean }) {
  const root = `/staff/venues/${encodeURIComponent(venue)}`;
  return <nav className="rs-runner-nav" aria-label="Runner navigation">
    {browsing
      ? <Link href={`${root}/runner#work-queue`}><VenueLabel icon="overview">All queues</VenueLabel></Link>
      : <QueueViewButton view="deliveries"><VenueLabel icon="overview">All queues</VenueLabel></QueueViewButton>}
    <a href={`${browsing ? `${root}/runner` : ''}#runner-floor-filter`}><VenueLabel icon="choices">Floor</VenueLabel></a>
    <a href={`${browsing ? `${root}/runner` : ''}#runner-tables`}><VenueLabel icon="tables">Tables</VenueLabel></a>
    <a href={`${browsing ? `${root}/runner` : ''}#floor-requests`}><VenueLabel icon="feedback">Floor requests</VenueLabel></a>
    <Link href={`${root}/menu`} aria-current={browsing ? 'page' : undefined}><VenueLabel icon="menu">Browse menu</VenueLabel></Link>
    <Link href="/staff/venues"><VenueLabel icon="access">Venue access</VenueLabel></Link>
  </nav>;
}
