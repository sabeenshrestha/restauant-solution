import { VenueLabel } from '../venue-icon';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireIdentity } from '../../../../access';
import { workspaceVenue } from '../../../../../../server/staff-access.mjs';
import { staffDatabase } from '../../../../../../server/staff-db.mjs';
import VenueSettingsEditor from './venue-settings-editor';

export default async function SettingsPage({ params }: { params: Promise<{ venue: string }> }) {
  const { venue } = await params;
  const identity = await requireIdentity();
  const grant = await workspaceVenue(await staffDatabase(), identity, venue, 'management');
  if (!grant) notFound();
  return (
    <>
      <Link href={`/staff/venues/${encodeURIComponent(venue)}/management`}>Back to management</Link>
      <h1><VenueLabel icon="venue">Venue settings</VenueLabel></h1>
      <VenueSettingsEditor venue={venue} editable={grant.role === 'super_admin'} />
    </>
  );
}
