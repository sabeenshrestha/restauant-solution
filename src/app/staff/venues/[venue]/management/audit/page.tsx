import { VenueLabel } from '../venue-icon';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireIdentity } from '../../../../access';
import { staffDatabase } from '../../../../../../server/staff-db.mjs';
import { assertVenueAuditAccess, VenueAuditError } from '../../../../../../server/venue-audit.mjs';
import { VenueAuditPanel } from './venue-audit-panel';

export default async function VenueAuditPage({ params }: { params: Promise<{ venue: string }> }) {
  const { venue } = await params;
  const identity = await requireIdentity();
  const name = await assertVenueAuditAccess(await staffDatabase(), identity, venue).catch((error: unknown) => {
    if (error instanceof VenueAuditError && error.status === 403) notFound();
    throw error;
  });
  return <>
    <Link href={`/staff/venues/${encodeURIComponent(venue)}/management`}>Back to management</Link>
    <h1><VenueLabel icon="audit">Audit history</VenueLabel></h1>
    {name && <p>{name}</p>}
    <VenueAuditPanel venue={venue} />
  </>;
}
