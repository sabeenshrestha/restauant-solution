import { acceptInvitations } from '../../../server/staff-directory.mjs';
import Link from 'next/link';
import { VenueLabel } from './[venue]/management/venue-icon';
import { redirect } from 'next/navigation';
import { availableVenues } from '../../../server/staff-access.mjs';
import { staffDatabase } from '../../../server/staff-db.mjs';
import { requireIdentity, workspaceLabels } from '../access';
import { signIn, signOut } from '../actions';
import { feedbackReturn } from '../../../server/staff-return';

type StaffVenue = { id: string; name: string; workspace: string };

export default async function Venues({ searchParams }: {
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const target = feedbackReturn((await searchParams).returnTo);
  const identity = await requireIdentity();
  const db = await staffDatabase();
  await acceptInvitations(db, identity);
  const venues: StaffVenue[] = await availableVenues(db, identity);
  const url = (v: StaffVenue) =>
    `/staff/venues/${encodeURIComponent(v.id)}/${v.workspace}`;
  if (target && venues.some(venue => venue.id === target.venue && venue.workspace === 'management'))
    redirect(target.path);
  if (!target && venues.length === 1) redirect(url(venues[0]));
  return (
    <section className="s02-entry" aria-labelledby="venue-entry-title">
      <p className="rs-eyebrow">Staff access</p>
      <h1 id="venue-entry-title"><VenueLabel icon="access">{venues.length ? 'Choose your venue' : 'No active venue access'}</VenueLabel></h1>
      {target && <p role="alert">This staff account can’t open that feedback case.</p>}
      {venues.length ? (
        <>
        <p>Choose a venue to continue to your assigned workspace.</p>
        <ul className="s02-venue-list">
          {venues.map(v => (
            <li key={v.id}>
              <Link href={url(v)} aria-label={`${v.name} · ${workspaceLabels[v.workspace]}`}>
                <span><strong>{v.name}</strong><small>{workspaceLabels[v.workspace]}</small></span>
                <span className="s02-open" aria-hidden="true">Open workspace →</span>
              </Link>
            </li>
          ))}
        </ul>
        </>
      ) : (
        <p className="s01-notice">
          Ask your venue manager to check your access, or switch to another
          staff account.
        </p>
      )}
      <form action={target ? signIn : signOut}>
        {target && <input type="hidden" name="returnTo" value={target.path} />}
        <button type="submit">Switch account</button>
      </form>
    </section>
  );
}
