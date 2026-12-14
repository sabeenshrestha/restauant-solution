import Link from 'next/link';
import { notFound } from 'next/navigation';
import { feedbackEnabled } from '../../../../../server/feedback.mjs';
import { readWorkspaceDestinations } from '../../../../../server/venue-settings.mjs';
import { staffDatabase } from '../../../../../server/staff-db.mjs';
import { requireIdentity, workspaceLabels } from '../../../access';
import { signOut } from '../../../actions';
import { RunnerAssignmentPanel } from '../runner-assignment-panel';

export default async function Workspace({
  params,
}: {
  params: Promise<{ venue: string; workspace: string }>;
}) {
  const identity = await requireIdentity();
  const { venue, workspace } = await params;
  const authorised = await readWorkspaceDestinations(
    await staffDatabase(),
    identity,
    venue,
    workspace,
  );
  if (!authorised) notFound();
  return (
    <div className="staff-workspace">
      <h1>{workspaceLabels[workspace]}</h1>
      <p>{authorised.name}</p>
      {workspace === 'management' && <nav className="staff-workspace-nav" aria-label="Venue management">
        <div><Link href={`/staff/venues/${encodeURIComponent(venue)}/management/staff`}>Staff directory</Link></div>
        <div><Link href={`/staff/venues/${encodeURIComponent(venue)}/management/settings`}>Venue settings</Link></div>
        <div><Link href={`/staff/venues/${encodeURIComponent(venue)}/management/table-assignments`}>Table assignments</Link></div>
        <div><Link href={`/staff/venues/${encodeURIComponent(venue)}/management/ordering`}>Ordering controls</Link></div>
        <div><Link href={`/staff/venues/${encodeURIComponent(venue)}/management/menu`}>Publish menu</Link></div>
        {authorised.role === 'super_admin' && <div><Link href={`/staff/venues/${encodeURIComponent(venue)}/management/table-qr`}>Table ordering QR codes</Link></div>}
        {authorised.role === 'super_admin' && feedbackEnabled() && <div><Link
          href={`/staff/venues/${encodeURIComponent(venue)}/management/feedback-qr`}>Feedback QR code</Link></div>}
        <div><Link href={`/staff/venues/${encodeURIComponent(venue)}/management/feedback`}>Feedback inbox</Link></div>
        <div><Link href={`/staff/venues/${encodeURIComponent(venue)}/management/audit`}>Audit history</Link></div>
      </nav>}
      {workspace !== 'runner' && (
        <section aria-label="Preparation stations">
          <h2>Preparation stations</h2>
          {authorised.stations.length ? <ul>{authorised.stations.map(row =>
            <li key={row.id}>{row.name} ({row.type})</li>)}</ul> : <p>No stations configured.</p>}
        </section>
      )}
      {workspace === 'runner' && <RunnerAssignmentPanel venue={venue} manage={false} />}
      {workspace !== 'kitchen' && (
        <Link href={`/staff/venues/${encodeURIComponent(venue)}/menu`}>Browse published menu</Link>
      )}
      {workspace === 'management' && (
        <section aria-label="Table destinations">
          <h2>Table destinations</h2>
          {authorised.floors.length ? <ul>{authorised.floors.map(floor =>
            <li key={floor.id}><strong>{floor.name}</strong>: {authorised.tables
              .filter(row => row.floorId === floor.id).map(row => row.label).join(', ') || 'No tables'}</li>)}</ul>
            : <p>No tables configured.</p>}
        </section>
      )}
      <Link href="/staff/venues">Venue access</Link>
      <form action={signOut}>
        <button type="submit">Sign out</button>
      </form>
    </div>
  );
}
