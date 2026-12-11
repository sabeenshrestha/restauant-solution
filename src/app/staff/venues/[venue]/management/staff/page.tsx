import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireIdentity } from '../../../../access';
import { staffDatabase } from '../../../../../../server/staff-db.mjs';
import { workspaceVenue } from '../../../../../../server/staff-access.mjs';
import {
  assignableRoles,
  directoryDisplayMembers,
  listDirectory,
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
  const members = await listDirectory(db, identity, venue);
  return (
    <>
      <Link href={`/staff/venues/${encodeURIComponent(venue)}/management`}>
        Back to venue queue
      </Link>
      <h1>Staff directory</h1>
      <p>{grant.name}</p>
      <Directory
        venue={venue}
        members={directoryDisplayMembers(members)}
        roles={assignableRoles(grant.role)}
      />
    </>
  );
}
