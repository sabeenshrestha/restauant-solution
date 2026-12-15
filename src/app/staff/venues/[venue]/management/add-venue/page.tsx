import { VenueLabel } from '../venue-icon';
import { notFound } from 'next/navigation';
import { requireIdentity } from '../../../../access';
import { workspaceVenue } from '../../../../../../server/staff-access.mjs';
import { staffDatabase } from '../../../../../../server/staff-db.mjs';
import { NewVenueEditor } from '../settings/venue-settings-editor';

export default async function AddVenuePage({ params }: { params: Promise<{ venue: string }> }) {
  const { venue } = await params;
  const grant = await workspaceVenue(await staffDatabase(), await requireIdentity(), venue, 'management');
  if (grant?.role !== 'super_admin') notFound();
  return <>
    <h1><VenueLabel icon="addVenue">Add venue</VenueLabel></h1>
    <p>You’ll be the first Super Admin. Review the starting hours, floor, table and station below. Ordering starts paused.</p>
    <NewVenueEditor venue={venue} />
  </>;
}
