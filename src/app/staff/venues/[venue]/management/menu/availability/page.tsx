import Link from 'next/link';
import { notFound } from 'next/navigation';
import { feedbackEnabled } from '../../../../../../../server/feedback.mjs';
import { MenuError, readMenuEditor } from '../../../../../../../server/menu.mjs';
import { workspaceVenue } from '../../../../../../../server/staff-access.mjs';
import { staffDatabase } from '../../../../../../../server/staff-db.mjs';
import { staffScope } from '../../../../../../../server/staff-scope.mjs';
import { requireIdentity } from '../../../../../access';
import { StaffWorkspaceFrame, VenueNavigation } from '../../venue-navigation';
import { MenuAvailability } from './menu-availability';

export const dynamic = 'force-dynamic';

export default async function MenuAvailabilityPage({ params }: { params: Promise<{ venue: string }> }) {
  const { venue } = await params;
  const identity = await requireIdentity();
  const db = await staffDatabase();
  const grant = await workspaceVenue(db, identity, venue, 'management');
  if (!grant) notFound();
  const initial = await readMenuEditor(db, identity, venue).catch((error: unknown) => {
    if (error instanceof MenuError && error.status === 403) notFound();
    throw error;
  });
  return <StaffWorkspaceFrame navigation={<VenueNavigation venue={venue} venueName={grant.name}
    roleLabel={grant.role === 'super_admin' ? 'Super Admin' : 'Manager'} feedbackQr={feedbackEnabled()} current="menu" />}>
    <p className="rs-eyebrow">Menu &amp; deals · {grant.name}</p>
    <h1>Live availability</h1>
    <p>Mark a published dish or option sold out, or restore it, without publishing draft edits.</p>
    <p><Link prefetch={false} href={`/staff/venues/${encodeURIComponent(venue)}/management/menu`}>Back to menu editor</Link></p>
    <MenuAvailability initial={initial} venue={venue} scope={staffScope(identity, venue)} />
  </StaffWorkspaceFrame>;
}
