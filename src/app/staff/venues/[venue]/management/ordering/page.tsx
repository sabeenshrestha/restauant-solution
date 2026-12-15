import { VenueLabel } from '../venue-icon';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireIdentity } from '../../../../access';
import { staffDatabase } from '../../../../../../server/staff-db.mjs';
import { OrderingControlError, readOrderingControl } from '../../../../../../server/ordering-control.mjs';
import { OrderingPanel } from './ordering-panel';

export default async function OrderingPage({ params }: { params: Promise<{ venue: string }> }) {
  const { venue } = await params;
  const identity = await requireIdentity();
  const status = await readOrderingControl(await staffDatabase(), identity, venue).catch((error: unknown) => {
    if (error instanceof OrderingControlError && error.status === 403) notFound();
    throw error;
  });
  return <>
    <Link href={`/staff/venues/${encodeURIComponent(venue)}/management`}>Back to management</Link>
    <h1><VenueLabel icon="ordering">Ordering controls</VenueLabel></h1>
    <OrderingPanel venue={venue} initial={status} />
  </>;
}
