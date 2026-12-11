import Link from 'next/link';
import { notFound } from 'next/navigation';
import { workspaceVenue } from '../../../../../server/staff-access.mjs';
import { staffDatabase } from '../../../../../server/staff-db.mjs';
import { requireIdentity, workspaceLabels } from '../../../access';
import { signOut } from '../../../actions';

export default async function Workspace({
  params,
}: {
  params: Promise<{ venue: string; workspace: string }>;
}) {
  const identity = await requireIdentity();
  const { venue, workspace } = await params;
  const authorised = await workspaceVenue(
    await staffDatabase(),
    identity,
    venue,
    workspace,
  );
  if (!authorised) notFound();
  return (
    <>
      <h1>{workspaceLabels[workspace]}</h1>
      <p>{authorised.name}</p>
      {workspace === "management" && <div><Link href={`/staff/venues/${encodeURIComponent(venue)}/management/staff`}>Staff directory</Link></div>}
      <Link href="/staff/venues">Venue access</Link>
      <form action={signOut}>
        <button type="submit">Sign out</button>
      </form>
    </>
  );
}
