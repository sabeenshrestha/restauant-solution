import { VenueLabel } from '../management/venue-icon';
import { VenueNavigation } from '../management/venue-navigation';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { feedbackEnabled } from '../../../../../server/feedback.mjs';
import { readWorkspaceDestinations } from '../../../../../server/venue-settings.mjs';
import { staffDatabase } from '../../../../../server/staff-db.mjs';
import { requireIdentity, workspaceLabels } from '../../../access';
import { signOut } from '../../../actions';
import { ServiceBoard } from '../service-board';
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
  const content = (
    <div className="staff-workspace">
      <h1>{workspace === 'management' ? <VenueLabel icon="overview">{workspaceLabels[workspace]}</VenueLabel> : workspaceLabels[workspace]}</h1>
      <p>{authorised.name}</p>
      {workspace !== 'runner' && (
        <section aria-label="Preparation stations">
          <h2><VenueLabel icon="stations">Preparation stations</VenueLabel></h2>
          {authorised.stations.length ? <ul>{authorised.stations.map(row =>
            <li key={row.id}>{row.name} ({row.type})</li>)}</ul> : <p>No stations configured.</p>}
        </section>
      )}
      {(workspace === 'kitchen' || workspace === 'runner' || workspace === 'management') &&
        <ServiceBoard venue={venue} mode={workspace} />}
      {workspace === 'runner' && <RunnerAssignmentPanel venue={venue} manage={false} />}
      {workspace !== 'kitchen' && (
        <Link href={`/staff/venues/${encodeURIComponent(venue)}/menu`}>Browse published menu</Link>
      )}
      {workspace === 'management' && (
        <section aria-label="Table destinations">
          <h2><VenueLabel icon="tables">Table destinations</VenueLabel></h2>
          {authorised.floors.length ? <ul>{authorised.floors.map(floor =>
            <li key={floor.id}><strong>{floor.name}</strong>: {authorised.tables
              .filter(row => row.floorId === floor.id).map(row => row.label).join(', ') || 'No tables'}</li>)}</ul>
            : <p>No tables configured.</p>}
        </section>
      )}
      {workspace !== 'management' && <Link href="/staff/venues">Venue access</Link>}
      <form action={signOut}>
        <button type="submit">Sign out</button>
      </form>
    </div>
  );
  if (workspace !== 'management') return content;
  return <div className="s08-layout">
    <VenueNavigation venue={venue} venueName={authorised.name} current="" feedbackQr={feedbackEnabled()}
      roleLabel={authorised.role === 'super_admin' ? 'Super Admin' : 'Manager'} />
    <div className="management-content">{content}</div>
  </div>;
}
