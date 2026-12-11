import { acceptInvitations } from '../../../server/staff-directory.mjs';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { availableVenues } from '../../../server/staff-access.mjs';
import { staffDatabase } from '../../../server/staff-db.mjs';
import { requireIdentity, workspaceLabels } from '../access';
import { signOut } from '../actions';

export default async function Venues() {
  const identity = await requireIdentity();
  const db = await staffDatabase();
  await acceptInvitations(db, identity);
  const venues = await availableVenues(db, identity);
  const url = (v: { id: string; workspace: string }) =>
    `/staff/venues/${encodeURIComponent(v.id)}/${v.workspace}`;
  if (venues.length === 1) redirect(url(venues[0]));
  return (
    <>
      <h1>{venues.length ? 'Choose your venue' : 'No active venue access'}</h1>
      {venues.length ? (
        <ul>
          {venues.map((v: { id: string; name: string; workspace: string }) => (
            <li key={v.id}>
              <Link href={url(v)}>
                {v.name} · {workspaceLabels[v.workspace]}
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p>
          Ask your venue manager to check your access, or switch to another
          staff account.
        </p>
      )}
      <form action={signOut}>
        <button type="submit">Switch account</button>
      </form>
    </>
  );
}
