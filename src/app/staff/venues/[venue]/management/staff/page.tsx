import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/plus-jakarta-sans/wght.css';
import './directory.css';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireIdentity } from '../../../../access';
import { staffDatabase } from '../../../../../../server/staff-db.mjs';
import { workspaceVenue } from '../../../../../../server/staff-access.mjs';
import {
  assignableRoles,
} from '../../../../../../server/staff-directory.mjs';
import Directory from './directory';

export default async function StaffDirectory({
  params,
}: {
  params: Promise<{ venue: string }>;
}) {
  const { venue } = await params;
  const identity = await requireIdentity();
  const db = await staffDatabase();
  const grant = await workspaceVenue(db, identity, venue, 'management');
  if (!grant) notFound();
  return (
    <>
      <Link href={`/staff/venues/${encodeURIComponent(venue)}/management`}>
        Back to venue queue
      </Link>
      <Directory
        key={venue}
        venueName={grant.name}
        timeZone={grant.timeZone}
        venue={venue}
        roles={assignableRoles(grant.role)}
      />
    </>
  );
}
